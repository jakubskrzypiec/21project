'use strict';
const express = require('express');
const plan = require('../services/plan');
const czas = require('../services/czas');
const push = require('../services/push');
const asystent = require('../services/asystent');

const router = express.Router();

const guard = (h) => async (req, res) => {
  try { await h(req, res); } catch (err) { res.status(400).json({ error: err.message }); }
};
const DZIEN = /^\d{4}-\d{2}-\d{2}$/;

/** Plan na dni od–do (domyślnie dziś). Do „Dziś” dokładamy zaległe niezrobione wpisy. */
router.get('/', guard(async (req, res) => {
  const dzis = czas.dzis();
  const od = DZIEN.test(req.query.od || '') ? req.query.od : dzis;
  const doDnia = DZIEN.test(req.query.do || '') ? req.query.do : od;
  if (czas.roznicaDni(od, doDnia) < 0 || czas.roznicaDni(od, doDnia) > 31) throw new Error('Zakres do 31 dni.');
  const wynik = await plan.zakres(od, doDnia, { zZaleglymi: od === dzis });
  res.json({ dzis, teraz: czas.godzina(), od, do: doDnia, ...wynik });
}));

router.post('/pozycje', guard(async (req, res) => {
  res.status(201).json({ pozycja: plan.dodaj(req.body || {}) });
}));

router.patch('/pozycje/:id', guard(async (req, res) => {
  const p = plan.zmien(Number(req.params.id), req.body || {});
  if (!p) return res.status(404).json({ error: 'Nie ma takiego wpisu.' });
  res.json({ pozycja: p });
}));

router.delete('/pozycje/:id', guard(async (req, res) => {
  res.status(plan.usun(Number(req.params.id)) ? 200 : 404).json({ ok: true });
}));

/* ------------------------------ asystent ------------------------------ */

router.get('/asystent', guard(async (req, res) => {
  res.json(await asystent.sugestie({ odswiez: req.query.odswiez === '1' }));
}));

router.post('/asystent/odrzuc', guard(async (req, res) => {
  if (!req.body?.klucz) throw new Error('Brak klucza.');
  asystent.odrzuc(req.body.klucz);
  res.json({ ok: true });
}));

/** Podpowiedź → wpis w planie na dziś (opcjonalnie z godziną). */
router.post('/asystent/dodaj', guard(async (req, res) => {
  const b = req.body || {};
  if (!b.klucz || !b.tytul) throw new Error('Brak podpowiedzi.');
  const p = plan.dodaj({
    title: b.tytul, notes: b.powod || '', day: DZIEN.test(b.day || '') ? b.day : czas.dzis(),
    time: b.time || null, source: 'asystent', ref: `asystent:${b.klucz}`,
  });
  res.status(201).json({ pozycja: p });
}));

/* ---------------------------- powiadomienia ---------------------------- */

router.get('/push', guard(async (_req, res) => {
  res.json({ kluczPubliczny: push.kluczPubliczny(), urzadzen: push.liczbaSubskrypcji() });
}));

router.post('/push/subskrypcja', guard(async (req, res) => {
  push.zapiszSubskrypcje(req.body?.subscription, req.headers['user-agent']);
  res.status(201).json({ ok: true, urzadzen: push.liczbaSubskrypcji() });
}));

router.delete('/push/subskrypcja', guard(async (req, res) => {
  push.usunSubskrypcje(String(req.body?.endpoint || ''));
  res.json({ ok: true, urzadzen: push.liczbaSubskrypcji() });
}));

router.post('/push/test', guard(async (_req, res) => {
  const r = await push.wyslij({ tytul: 'Powiadomienia działają', tresc: 'Tak będą wyglądać przypomnienia z panelu 21project.', url: '/admin/#/plan', tag: 'test' });
  res.json(r);
}));

module.exports = router;
