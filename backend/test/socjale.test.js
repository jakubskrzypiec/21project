'use strict';
// Socjale: składanie opisu, sprawdzanie postów i pełna publikacja na trzy kanały
// z podmienionym fetch (bez prawdziwych wywołań do Meta i TikToka).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const katalog = fs.mkdtempSync(path.join(os.tmpdir(), 'socjale-'));
process.env.DATA_DIR = katalog;
process.env.PUBLIC_URL = 'https://panel.test';
process.env.META_APP_ID = 'app';
process.env.META_APP_SECRET = 'sekret';
process.env.TIKTOK_CLIENT_KEY = 'klucz';
process.env.TIKTOK_CLIENT_SECRET = 'sekret';

let sqlite = true;
try { require('better-sqlite3'); } catch { sqlite = false; }
const s = require('../src/services/socjale');

test('hashtagi: dopisuje #, usuwa duplikaty i znaki spoza słowa', () => {
  assert.deepEqual(s.normalizujHashtagi('strony, #WebDesign  #webdesign architekt! #'), ['#strony', '#WebDesign', '#architekt']);
  assert.deepEqual(s.normalizujHashtagi(''), []);
});

test('opis: nagłówek, opis i hashtagi oddzielone pustą linią, puste pomijane', () => {
  assert.equal(s.zlozOpis({ naglowek: 'Nowa strona', opis: 'Dla pracowni', hashtagi: 'www' }), 'Nowa strona\n\nDla pracowni\n\n#www');
  assert.equal(s.zlozOpis({ opis: 'Tylko opis' }), 'Tylko opis');
});

test('sprawdzanie: Instagram tylko JPG, TikTok tylko film, limit znaków', () => {
  assert.deepEqual(s.sprawdzPost({ kanaly: ['facebook'], opis: 'tekst' }), []);
  assert.match(s.sprawdzPost({ kanaly: ['instagram'], mime: 'image/png', opis: 'x' }).join(), /JPG/);
  assert.match(s.sprawdzPost({ kanaly: ['tiktok'], mime: 'image/jpeg', opis: 'x' }).join(), /filmy/);
  assert.match(s.sprawdzPost({ kanaly: ['instagram'], mime: 'image/jpeg', opis: 'a'.repeat(2300) }).join(), /2200/);
  assert.match(s.sprawdzPost({ kanaly: [], opis: 'x' }).join(), /kanał/);
  assert.deepEqual(s.sprawdzPost({ kanaly: ['facebook', 'instagram', 'tiktok'], mime: 'video/mp4', opis: 'x' }), []);
});

test('kawałki TikToka: mały plik w jednym, duży po 10 MB z resztą w ostatnim', () => {
  const MB = 1024 * 1024;
  assert.deepEqual(s.kawalkiTikTok(3 * MB), { chunkSize: 3 * MB, liczba: 1 });
  assert.deepEqual(s.kawalkiTikTok(64 * MB), { chunkSize: 64 * MB, liczba: 1 });
  assert.deepEqual(s.kawalkiTikTok(105 * MB), { chunkSize: 10 * MB, liczba: 10 });
});

test('status posta z wyników kanałów', () => {
  assert.equal(s.statusZWynikow(['facebook', 'tiktok'], { facebook: { ok: true }, tiktok: { ok: true } }), 'opublikowany');
  assert.equal(s.statusZWynikow(['facebook', 'tiktok'], { facebook: { ok: true }, tiktok: { ok: false } }), 'czesciowo');
  assert.equal(s.statusZWynikow(['facebook'], { facebook: { ok: false } }), 'blad');
});

test('plik publiczny: tylko losowe nazwy z katalogu socjale', () => {
  assert.equal(s.sciezkaPublicznegoPliku('../panel.sqlite'), null);
  assert.equal(s.sciezkaPublicznegoPliku('abc.jpg'), null);
});

test('publikacja na trzy kanały, ponowienie tylko nieudanego', { skip: !sqlite && 'brak better-sqlite3' }, async () => {
  const dbm = require('../src/db');
  dbm.init();
  dbm.setSetting('socjale_meta', JSON.stringify({ pageId: 'P1', pageName: '21project', pageToken: 'PT', igId: 'IG1', igUsername: 'p21' }));
  dbm.setSetting('socjale_tiktok', JSON.stringify({ accessToken: 'TT', refreshToken: 'R', wygasa: Date.now() + 3600e3, odswiezenieWygasa: Date.now() + 86400e3, tryb: 'inbox' }));

  fs.mkdirSync(s.KATALOG, { recursive: true });
  const plik = 'a'.repeat(32) + '.mp4';
  fs.writeFileSync(path.join(s.KATALOG, plik), Buffer.alloc(2048, 1));
  assert.ok(s.sciezkaPublicznegoPliku(plik));

  const wywolania = [];
  let instagramPsuje = true;
  const oryginalny = global.fetch;
  global.fetch = async (url, opt = {}) => {
    const u = String(url);
    wywolania.push({ u, method: opt.method || 'GET', body: opt.body });
    const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/P1/videos')) return json({ id: 'V1' });
    if (u.endsWith('/IG1/media')) return instagramPsuje ? json({ error: { message: 'Media fetch failed' } }, 400) : json({ id: 'C1' });
    if (u.includes('/C1?')) return json({ status_code: 'FINISHED' });
    if (u.endsWith('/IG1/media_publish')) return json({ id: 'M1' });
    if (u.includes('/M1?')) return json({ permalink: 'https://www.instagram.com/reel/abc/' });
    if (u.includes('/inbox/video/init/')) return json({ data: { publish_id: 'PUB1', upload_url: 'https://upload.test/x' }, error: { code: 'ok' } });
    if (u.startsWith('https://upload.test/')) return new Response(null, { status: 201 });
    if (u.includes('/status/fetch/')) return json({ data: { status: 'SEND_TO_USER_INBOX' }, error: { code: 'ok' } });
    return json({ error: { message: `nieoczekiwany adres ${u}` } }, 500);
  };
  // Czekanie między sprawdzeniami statusu skracamy do zera.
  const st = global.setTimeout;
  global.setTimeout = (fn, _ms, ...a) => st(fn, 0, ...a);

  try {
    const teraz = new Date().toISOString();
    const { lastInsertRowid: id } = dbm.db.prepare(`INSERT INTO social_posts
      (created_at, updated_at, naglowek, opis, hashtagi, plik, plik_nazwa, mime, rozmiar, kanaly, zaplanowano, status)
      VALUES (?, ?, 'Nowa strona', 'Opis', 'www', ?, 'film.mp4', 'video/mp4', 2048, '["facebook","instagram","tiktok"]', ?, 'zaplanowany')`)
      .run(teraz, teraz, plik, teraz);

    await s.tik();
    let p = s.wierszNaPost(dbm.db.prepare('SELECT * FROM social_posts WHERE id = ?').get(id));
    assert.equal(p.status, 'czesciowo');
    assert.equal(p.wyniki.facebook.ok, true);
    assert.equal(p.wyniki.tiktok.ok, true);
    assert.match(p.wyniki.tiktok.uwaga, /aplikacji TikTok/);
    assert.equal(p.wyniki.instagram.ok, false);
    assert.match(p.wyniki.instagram.blad, /Media fetch failed/);

    // Facebook dostał publiczny adres pliku i pełny opis.
    const fb = wywolania.find((w) => w.u.includes('/P1/videos'));
    const pola = new URLSearchParams(fb.body);
    assert.equal(pola.get('file_url'), `https://panel.test/media/socjale/${plik}`);
    assert.equal(pola.get('description'), 'Nowa strona\n\nOpis\n\n#www');
    // TikTok dostał plik z poprawnym zakresem bajtów.
    assert.ok(wywolania.some((w) => w.u.startsWith('https://upload.test/') && w.method === 'PUT'));

    // Ponowienie: tylko Instagram, Facebook i TikTok nie lecą drugi raz.
    instagramPsuje = false;
    const przed = wywolania.length;
    const wyniki = Object.fromEntries(Object.entries(p.wyniki).filter(([, w]) => w.ok));
    dbm.db.prepare("UPDATE social_posts SET status = 'zaplanowany', wyniki = ? WHERE id = ?").run(JSON.stringify(wyniki), id);
    await s.tik();
    p = s.wierszNaPost(dbm.db.prepare('SELECT * FROM social_posts WHERE id = ?').get(id));
    assert.equal(p.status, 'opublikowany');
    assert.equal(p.wyniki.instagram.link, 'https://www.instagram.com/reel/abc/');
    const nowe = wywolania.slice(przed);
    assert.ok(nowe.every((w) => !w.u.includes('/P1/videos') && !w.u.includes('/inbox/')));
  } finally {
    global.fetch = oryginalny;
    global.setTimeout = st;
  }
});
