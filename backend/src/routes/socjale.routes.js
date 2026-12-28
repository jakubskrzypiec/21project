'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const socjale = require('../services/socjale');

const router = express.Router();

const ROZSZERZENIA = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'video/mp4': '.mp4', 'video/quicktime': '.mov' };

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(socjale.KATALOG, { recursive: true });
      cb(null, socjale.KATALOG);
    },
    // Losowa nazwa: plik jest publiczny (Meta pobiera go z naszego adresu), więc nie da się go zgadnąć.
    filename: (_req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + ROZSZERZENIA[file.mimetype]),
  }),
  fileFilter: (_req, file, cb) => {
    if (ROZSZERZENIA[file.mimetype]) return cb(null, true);
    cb(Object.assign(new Error('Obsługiwane pliki: JPG, PNG, WEBP, MP4, MOV.'), { status: 400 }));
  },
  limits: { fileSize: 300 * 1024 * 1024, files: 1 },
});

const nazwaPliku = (n) => { try { return Buffer.from(n, 'latin1').toString('utf8'); } catch { return n; } };
const usunPlik = (p) => { if (p) fs.unlink(p, () => {}); };

/* ------------------------------ połączenia ------------------------------ */

router.get('/status', (_req, res) => res.json(socjale.status()));

router.get('/meta/connect', (_req, res) => {
  try { res.json({ url: socjale.metaAuthUrl() }); } catch (err) { res.status(409).json({ error: err.message }); }
});
router.post('/meta/strona', (req, res) => {
  try { socjale.metaWybierz(req.body?.pageId); res.json(socjale.status()); } catch (err) { res.status(400).json({ error: err.message }); }
});
router.post('/meta/odlacz', (_req, res) => { socjale.metaOdlacz(); res.json(socjale.status()); });

router.get('/tiktok/connect', (_req, res) => {
  try { res.json({ url: socjale.tiktokAuthUrl() }); } catch (err) { res.status(409).json({ error: err.message }); }
});
router.post('/tiktok/tryb', (req, res) => {
  try { socjale.tiktokTryb(req.body?.tryb); res.json(socjale.status()); } catch (err) { res.status(400).json({ error: err.message }); }
});
router.post('/tiktok/odlacz', (_req, res) => { socjale.tiktokOdlacz(); res.json(socjale.status()); });

/* ------------------------- podpowiedź opisu (AI) ------------------------- */

router.post('/opis', async (req, res) => {
  try {
    res.json(await require('../services/socjaleOpis').zaproponuj(req.body || {}));
  } catch (err) {
    if (!err.status) console.error('[socjale opis]', err.message);
    res.status(err.status || 502).json({ error: err.status ? err.message : 'Nie udało się przygotować opisu. Spróbuj jeszcze raz albo wpisz go ręcznie.' });
  }
});

/* --------------------------------- posty --------------------------------- */

router.get('/posty', (_req, res) => {
  const { db } = require('../db');
  const posty = db.prepare('SELECT * FROM social_posts ORDER BY zaplanowano DESC, id DESC LIMIT 100').all().map(socjale.wierszNaPost);
  res.json({ posty });
});

router.post('/posty', (req, res, next) => {
  upload.single('plik')(req, res, (err) => {
    if (err) {
      const komunikat = err.code === 'LIMIT_FILE_SIZE' ? 'Plik może mieć najwyżej 300 MB.' : err.message;
      return res.status(400).json({ error: komunikat });
    }
    next();
  });
}, (req, res) => {
  const b = req.body || {};
  const plik = req.file || null;
  const kanaly = [].concat(b.kanaly || []).map(String).filter(Boolean);
  const naglowek = String(b.naglowek || '').trim().slice(0, 300);
  const opis = String(b.opis || '').trim().slice(0, 5000);
  const hashtagi = String(b.hashtagi || '').trim().slice(0, 1000);

  const problemy = socjale.sprawdzPost({ kanaly, mime: plik?.mimetype, naglowek, opis, hashtagi });
  // Kanał musi być połączony — inaczej post zawisłby z błędem zamiast od razu powiedzieć, czego brakuje.
  const st = socjale.status();
  if (kanaly.some((k) => k === 'facebook' || k === 'instagram') && !st.meta.polaczone) problemy.push('Połącz najpierw Facebooka (przycisk u góry zakładki Socjale).');
  if (kanaly.includes('instagram') && st.meta.polaczone && !st.meta.maInstagram) problemy.push('Do wybranej strony nie jest podpięty Instagram firmowy.');
  if (kanaly.includes('tiktok') && !st.tiktok.polaczone) problemy.push('Połącz najpierw TikToka (przycisk u góry zakładki Socjale).');

  let kiedy = new Date();
  if (b.kiedy && b.kiedy !== 'teraz') {
    kiedy = new Date(String(b.kiedy));
    if (Number.isNaN(kiedy.getTime())) problemy.push('Nieprawidłowa data publikacji.');
    else if (kiedy.getTime() > Date.now() + 180 * 86400000) problemy.push('Najdalej można zaplanować 180 dni do przodu.');
  }
  if (problemy.length) {
    usunPlik(plik?.path);
    return res.status(400).json({ error: problemy.join(' '), problemy });
  }

  const { db } = require('../db');
  const teraz = new Date().toISOString();
  const r = db.prepare(`INSERT INTO social_posts
    (created_at, updated_at, naglowek, opis, hashtagi, plik, plik_nazwa, mime, rozmiar, kanaly, zaplanowano, status, wyniki)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'zaplanowany', '{}')`)
    .run(teraz, teraz, naglowek, opis, hashtagi, plik ? path.basename(plik.path) : null, plik ? nazwaPliku(plik.originalname).slice(0, 200) : null,
      plik?.mimetype || null, plik?.size || null, JSON.stringify(kanaly), kiedy.toISOString());
  const id = Number(r.lastInsertRowid);
  // „Teraz” nie czeka na tik zegara. Publikacja idzie w tle, widok odświeża się sam.
  if (kiedy.getTime() <= Date.now() + 1000) socjale.tik().catch((err) => console.error('[socjale]', err.message));
  res.status(201).json({ post: socjale.wierszNaPost(db.prepare('SELECT * FROM social_posts WHERE id = ?').get(id)) });
});

/** Ponowna próba — tylko kanały, które nie przeszły. */
router.post('/posty/:id/ponow', (req, res) => {
  const { db } = require('../db');
  const id = Number(req.params.id);
  const p = socjale.wierszNaPost(db.prepare('SELECT * FROM social_posts WHERE id = ?').get(id));
  if (!p) return res.status(404).json({ error: 'Nie ma takiego posta.' });
  if (!['blad', 'czesciowo'].includes(p.status)) return res.status(409).json({ error: 'Ponowić można tylko post z błędem.' });
  if (!p.plik && p.mime) return res.status(409).json({ error: 'Plik tego posta został już usunięty z dysku — dodaj post od nowa.' });
  const wyniki = Object.fromEntries(Object.entries(p.wyniki).filter(([, w]) => w.ok));
  db.prepare("UPDATE social_posts SET status = 'zaplanowany', zaplanowano = ?, wyniki = ?, updated_at = ? WHERE id = ?")
    .run(new Date().toISOString(), JSON.stringify(wyniki), new Date().toISOString(), id);
  socjale.tik().catch((err) => console.error('[socjale]', err.message));
  res.json({ ok: true });
});

router.delete('/posty/:id', (req, res) => {
  const { db } = require('../db');
  const id = Number(req.params.id);
  const p = db.prepare('SELECT * FROM social_posts WHERE id = ?').get(id);
  if (!p) return res.status(404).json({ error: 'Nie ma takiego posta.' });
  if (p.status === 'w_trakcie') return res.status(409).json({ error: 'Post właśnie się publikuje — poczekaj chwilę.' });
  db.prepare('DELETE FROM social_posts WHERE id = ?').run(id);
  if (p.plik) usunPlik(path.join(socjale.KATALOG, p.plik));
  // Usunięcie z panelu nie kasuje posta z Facebooka, Instagrama ani TikToka.
  res.json({ ok: true });
});

module.exports = router;
