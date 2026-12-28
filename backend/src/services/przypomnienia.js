'use strict';
/**
 * Co i kiedy przychodzi na telefon:
 *  - przypomnienia przed spotkaniami i wpisami z godziną (domyślnie 60 i 15 min przed),
 *  - nowy lead (formularz na stronie, rezerwacja spotkania, formularz Meta),
 *  - terminy projektów: 3 dni, 1 dzień, w dniu terminu i codziennie po terminie,
 *  - rano plan dnia z podpowiedziami asystenta.
 *
 * Logika „czy już pora” jest w czystych funkcjach (testy), wysyłka w tik…().
 */
const czas = require('./czas');
// Baza i push ładowane dopiero przy wysyłce — czyste funkcje testują się bez SQLite.
const push = new Proxy({}, { get: (_t, k) => require('./push')[k] });
const db = () => require('../db').db;
const getSetting = (k, f) => require('../db').getSetting(k, f);
const setSetting = (k, v) => require('../db').setSetting(k, v);

const MINUTY_PRZED = () => String(process.env.PRZYPOMNIENIA_MINUTY || '60,15')
  .split(',').map(Number).filter((n) => n > 0).sort((a, b) => b - a);

/**
 * Które przypomnienia wysłać teraz. Dla każdego terminu wybieramy najbliższy próg,
 * który już minął — jeśli wpis dodano 10 min przed spotkaniem, nie dostaniesz
 * jeszcze spóźnionego „za godzinę”, tylko od razu „za 10 min”.
 *
 * terminy: [{ klucz, start: Date, tytul, gdzie, url }]
 * wyslane: Set kluczy w postaci `${klucz}:${minuty}`
 */
function doWyslania(terminy, teraz, wyslane, progi = MINUTY_PRZED()) {
  const wynik = [];
  for (const t of terminy) {
    const doStartu = (t.start.getTime() - teraz.getTime()) / 60000;
    if (doStartu <= 0) continue;
    const minione = progi.filter((m) => doStartu <= m);
    if (!minione.length) continue;
    const prog = Math.min(...minione);
    const klucz = `${t.klucz}:${prog}`;
    if (wyslane.has(klucz)) continue;
    // Wyższe progi oznaczamy jako „załatwione”, żeby po restarcie nie przyszły z opóźnieniem.
    const pominiete = progi.filter((m) => m > prog).map((m) => `${t.klucz}:${m}`);
    const min = Math.max(1, Math.round(doStartu));
    wynik.push({
      klucz, pominiete,
      tytul: `${min >= 90 ? `Za ${Math.round(min / 60)} godz.` : min >= 55 ? 'Za godzinę' : `Za ${min} min`}: ${t.tytul}`,
      tresc: [czas.godzina(t.start), t.gdzie].filter(Boolean).join(' · '),
      url: t.url,
    });
  }
  return wynik;
}

/**
 * Terminy projektów i zadań do przypomnienia dzisiaj.
 * wpisy: [{ klucz, tytul, dzien (YYYY-MM-DD), url }]
 */
function terminyNaDzis(wpisy, dzisiaj) {
  const wynik = [];
  for (const w of wpisy) {
    const dni = czas.roznicaDni(dzisiaj, w.dzien);
    let tytul = null;
    if (dni === 3) tytul = `Za 3 dni termin: ${w.tytul}`;
    else if (dni === 1) tytul = `Jutro termin: ${w.tytul}`;
    else if (dni === 0) tytul = `Dziś termin: ${w.tytul}`;
    else if (dni < 0) tytul = `Po terminie (${-dni} ${-dni === 1 ? 'dzień' : 'dni'}): ${w.tytul}`;
    if (tytul) wynik.push({ klucz: `termin:${w.klucz}:${dzisiaj}`, tytul, url: w.url });
  }
  return wynik;
}

/* ------------------------------- wysyłka ------------------------------- */

function wyslaneZBazy(prefiks) {
  return new Set(db().prepare('SELECT key FROM push_sent WHERE key LIKE ?').all(`${prefiks}%`).map((r) => r.key));
}

/** Co minutę: przypomnienia przed spotkaniami i wpisami z godziną. */
async function tikPrzypomnien(teraz = new Date()) {
  if (!push.liczbaSubskrypcji()) return 0;
  const dzis = czas.dzis(teraz);
  const jutro = czas.dodajDni(dzis, 1);
  const { dni } = await require('./plan').zakres(dzis, jutro);
  const terminy = [];
  for (const p of Object.values(dni).flat()) {
    if (p.done || !p.time) continue;
    if (p.typ !== 'spotkanie' && p.typ !== 'zadanie') continue;
    terminy.push({
      klucz: `przyp:${p.id}`,
      start: p.start ? new Date(p.start) : czas.naDate(p.day, p.time),
      tytul: p.title, gdzie: p.notes ? String(p.notes).slice(0, 120) : '',
      url: '/admin/#/plan',
    });
  }
  const doWyslaniaTeraz = doWyslania(terminy, teraz, wyslaneZBazy('przyp:'));
  for (const w of doWyslaniaTeraz) {
    w.pominiete.forEach(push.oznaczWyslane);
    await push.wyslijRaz(w.klucz, { tytul: w.tytul, tresc: w.tresc, url: w.url, tag: w.klucz.split(':').slice(0, 3).join(':') });
  }
  return doWyslaniaTeraz.length;
}

/** Nowe leady z formularza na stronie i z rezerwacji spotkań. */
async function tikLeadowZeStrony() {
  const ostatni = Number(getSetting('push_ostatni_lead', '0'));
  const max = db().prepare('SELECT COALESCE(MAX(id), 0) AS m FROM leads').get().m;
  if (!ostatni) { setSetting('push_ostatni_lead', max); return 0; }   // pierwszy start: bez zaległych powiadomień
  const nowe = db().prepare(`SELECT id, name, company, source, message FROM leads
    WHERE id > ? AND source IN ('form', 'booking') ORDER BY id`).all(ostatni);
  setSetting('push_ostatni_lead', max);
  for (const l of nowe) {
    const kto = [l.name, l.company].filter(Boolean).join(', ') || 'bez nazwy';
    await push.wyslijRaz(`lead:${l.id}`, {
      tytul: l.source === 'booking' ? `Nowe spotkanie zarezerwowane: ${kto}` : `Nowy lead ze strony: ${kto}`,
      tresc: String(l.message || '').slice(0, 140),
      url: `/admin/#/leady/${l.id}`, tag: `lead:${l.id}`,
    });
  }
  return nowe.length;
}

/** Nowe leady z formularza Meta (reklamy). Pierwszy przebieg tylko zapamiętuje istniejące. */
async function tikLeadowMeta() {
  if (!process.env.META_ACCESS_TOKEN) return 0;
  const leady = await require('./metaAds').pobierzSameLeady();
  const pierwszy = !db().prepare('SELECT 1 FROM meta_leads_seen LIMIT 1').get();
  const znane = new Set(db().prepare('SELECT lead_id FROM meta_leads_seen').all().map((r) => r.lead_id));
  const teraz = new Date().toISOString();
  const zapisz = db().prepare('INSERT OR IGNORE INTO meta_leads_seen (lead_id, seen_at) VALUES (?, ?)');
  let n = 0;
  for (const l of leady) {
    if (znane.has(String(l.id))) continue;
    zapisz.run(String(l.id), teraz);
    if (pierwszy) continue;
    n += 1;
    await push.wyslijRaz(`meta:${l.id}`, {
      tytul: `Nowy lead z reklamy: ${l.imie || 'bez imienia'}`,
      tresc: [l.zawod, l.telefon].filter(Boolean).join(' · '),
      url: '/admin/#/kampania', tag: `meta:${l.id}`,
    });
    // Mail z filmikiem — błąd wysyłki nie może zatrzymać powiadomień o kolejnych leadach.
    try {
      await require('./automail').wyslijPoLeadzie(l);
    } catch (err) {
      console.error('[automail]', l.id, err.message);
      await push.wyslijRaz(`automail-blad:${l.id}`, {
        tytul: `Mail z filmikiem nie poszedł: ${l.imie || l.email || 'lead'}`,
        tresc: 'Wyślij go ręcznie z panelu.', url: '/admin/#/kampania', tag: `automail-blad:${l.id}`,
      });
    }
  }
  return n;
}

/** Raz dziennie rano: terminy projektów, zadań projektów i kartek z tablicy. */
async function tikTerminow(teraz = new Date()) {
  const dzis = czas.dzis(teraz);
  const wpisy = [];
  const otwarte = (s) => !require('./plan').PROJEKT_ZAMKNIETY.includes(s);
  for (const p of db().prepare('SELECT id, name, client, deadline, status FROM projects WHERE deadline IS NOT NULL').all()) {
    const d = czas.dzienZ(p.deadline);
    if (d && otwarte(p.status)) wpisy.push({ klucz: `projekt:${p.id}`, tytul: `${p.name}${p.client ? ` (${p.client})` : ''}`, dzien: d, url: `/admin/#/projekty/${p.id}` });
  }
  for (const t of db().prepare(`SELECT t.id, t.title, t.due_date, p.id AS pid, p.name AS pname, p.status
      FROM project_tasks t JOIN projects p ON p.id = t.project_id WHERE t.done = 0 AND t.due_date IS NOT NULL`).all()) {
    const d = czas.dzienZ(t.due_date);
    if (d && otwarte(t.status)) wpisy.push({ klucz: `zadanie:${t.id}`, tytul: `${t.pname}: ${t.title}`, dzien: d, url: `/admin/#/projekty/${t.pid}` });
  }
  for (const k of db().prepare("SELECT id, title, body, due_date FROM notes WHERE due_date IS NOT NULL AND status != 'zrobione'").all()) {
    const d = czas.dzienZ(k.due_date);
    if (d) wpisy.push({ klucz: `kartka:${k.id}`, tytul: k.title || String(k.body || '').slice(0, 80), dzien: d, url: '/admin/#/notatnik' });
  }
  const lista = terminyNaDzis(wpisy, dzis);
  for (const w of lista) await push.wyslijRaz(w.klucz, { tytul: w.tytul, tresc: '', url: w.url, tag: w.klucz });
  return lista.length;
}

/** Rano: co masz dziś + ile podpowiada asystent. */
async function tikPoranny(teraz = new Date()) {
  const dzis = czas.dzis(teraz);
  const { dni, zalegle } = await require('./plan').zakres(dzis, dzis, { zZaleglymi: true });
  const dzisiaj = (dni[dzis] || []).filter((p) => !p.done);
  const spotkan = dzisiaj.filter((p) => p.typ === 'spotkanie').length;
  const zadan = dzisiaj.filter((p) => p.typ !== 'spotkanie').length;
  let sugestii = 0;
  try { sugestii = (await require('./asystent').sugestie({ odswiez: true })).lista.length; } catch (err) { console.error('[asystent]', err.message); }
  const czesci = [];
  if (spotkan) czesci.push(`${spotkan} ${spotkan === 1 ? 'spotkanie' : spotkan < 5 ? 'spotkania' : 'spotkań'}`);
  if (zadan) czesci.push(`${zadan} ${zadan === 1 ? 'zadanie' : zadan < 5 ? 'zadania' : 'zadań'}`);
  if (zalegle.length) czesci.push(`${zalegle.length} zaległe`);
  const pierwsze = dzisiaj.filter((p) => p.time).slice(0, 2).map((p) => `${p.time} ${p.title}`).join(', ');
  await push.wyslijRaz(`poranek:${dzis}`, {
    tytul: czesci.length ? `Dziś: ${czesci.join(', ')}` : 'Dziś nic nie masz w planie',
    tresc: [pierwsze, sugestii ? `Asystent podsuwa ${sugestii} rzeczy do zrobienia.` : ''].filter(Boolean).join(' — '),
    url: '/admin/#/plan', tag: 'poranek',
  });
}

module.exports = { doWyslania, terminyNaDzis, tikPrzypomnien, tikLeadowZeStrony, tikLeadowMeta, tikTerminow, tikPoranny };
