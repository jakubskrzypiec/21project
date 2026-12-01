'use strict';
/**
 * Plan dnia: jedna lista ze wszystkiego, co ma datę — Twoje zadania i przypomnienia,
 * spotkania (panel + Google Calendar), terminy projektów, zadania w projektach
 * i kartki z tablicy z terminem.
 */
const czas = require('./czas');

const db = () => require('../db').db;

/** Projekty, które już się nie „pilnują” — skończone albo wstrzymane. */
const PROJEKT_ZAMKNIETY = ['live', 'wstrzymany'];

/** Wpisy z tabeli plan_items w zakresie dni. */
function wpisy(od, doDnia) {
  return db().prepare('SELECT * FROM plan_items WHERE day BETWEEN ? AND ? ORDER BY day, time IS NULL, time, id')
    .all(od, doDnia)
    .map((p) => ({
      id: `plan:${p.id}`, planId: p.id, typ: 'zadanie', day: p.day, time: p.time || null,
      title: p.title, notes: p.notes || '', done: !!p.done, edytowalne: true,
      zrodlo: p.source, ref: p.ref || null, link: refNaLink(p.ref),
    }));
}

/** Niezrobione wpisy z dni przed `dzien` — pokazujemy je jako zaległe w „Dziś”. */
function zalegle(dzien) {
  return db().prepare('SELECT * FROM plan_items WHERE done = 0 AND day < ? ORDER BY day, time').all(dzien)
    .map((p) => ({
      id: `plan:${p.id}`, planId: p.id, typ: 'zadanie', day: p.day, time: p.time || null,
      title: p.title, notes: p.notes || '', done: false, edytowalne: true, zalegle: true,
      zrodlo: p.source, ref: p.ref || null, link: refNaLink(p.ref),
    }));
}

function refNaLink(ref) {
  if (!ref) return null;
  if (ref.startsWith('meta:')) return '#/kampania';
  if (ref.startsWith('lead:')) return `#/leady/${ref.slice(5)}`;
  if (ref.startsWith('projekt:')) return `#/projekty/${ref.slice(8)}`;
  return null;
}

/** Terminy z projektów, zadań projektów i kartek tablicy w zakresie dni. */
function terminy(od, doDnia) {
  const wynik = [];
  for (const p of db().prepare('SELECT id, name, client, deadline, status FROM projects WHERE deadline IS NOT NULL').all()) {
    const d = czas.dzienZ(p.deadline);
    if (!d || d < od || d > doDnia) continue;
    wynik.push({
      id: `projekt:${p.id}`, typ: 'termin', day: d, time: null,
      title: `Termin projektu: ${p.name}${p.client ? ` (${p.client})` : ''}`,
      notes: PROJEKT_ZAMKNIETY.includes(p.status) ? `status: ${p.status}` : '',
      done: PROJEKT_ZAMKNIETY.includes(p.status), edytowalne: false, link: `#/projekty/${p.id}`,
    });
  }
  const zadania = db().prepare(`SELECT t.id, t.title, t.due_date, t.done, p.id AS pid, p.name AS pname
    FROM project_tasks t JOIN projects p ON p.id = t.project_id WHERE t.due_date IS NOT NULL`).all();
  for (const t of zadania) {
    const d = czas.dzienZ(t.due_date);
    if (!d || d < od || d > doDnia) continue;
    wynik.push({
      id: `zadanie:${t.id}`, typ: 'termin', day: d, time: null, title: `${t.pname}: ${t.title}`,
      notes: '', done: !!t.done, edytowalne: false, link: `#/projekty/${t.pid}`,
    });
  }
  const kartki = db().prepare("SELECT id, title, body, due_date, status FROM notes WHERE due_date IS NOT NULL").all();
  for (const k of kartki) {
    const d = czas.dzienZ(k.due_date);
    if (!d || d < od || d > doDnia) continue;
    wynik.push({
      id: `kartka:${k.id}`, typ: 'termin', day: d, time: null,
      title: k.title || String(k.body || '').slice(0, 80) || 'Kartka z tablicy',
      notes: 'z tablicy', done: k.status === 'zrobione', edytowalne: false, link: '#/notatnik',
    });
  }
  return wynik;
}

/** Spotkania z panelu i Google Calendar w zakresie dni. Błąd Google nie psuje planu. */
async function spotkania(od, doDnia) {
  const start = czas.naDate(od, '00:00').toISOString();
  const koniec = czas.naDate(czas.dodajDni(doDnia, 1), '00:00').toISOString();
  let events = [];
  let googleError = null;
  try {
    const r = await require('./calendarSvc').agenda(start, koniec);
    events = r.events || [];
    googleError = r.googleError || null;
  } catch (err) {
    googleError = err.message;
    events = db().prepare(`SELECT *, 'panel' AS source FROM meetings
      WHERE status != 'cancelled' AND starts_at >= ? AND starts_at < ?`).all(start, koniec);
  }
  const lista = events.filter((e) => e.status !== 'cancelled').map((e) => {
    const calyDzien = !!e.allDay || /^\d{4}-\d{2}-\d{2}$/.test(String(e.starts_at));
    return {
      id: e.id && e.source !== 'google' ? `spotkanie:${e.id}` : `google:${e.google_event_id}`,
      typ: 'spotkanie', day: czas.dzienZ(e.starts_at),
      time: calyDzien ? null : czas.godzina(new Date(e.starts_at)),
      start: calyDzien ? null : new Date(e.starts_at).toISOString(),
      title: e.title || 'Spotkanie', notes: [e.location, e.attendee_email].filter(Boolean).join(' · '),
      done: e.status === 'done', edytowalne: false, link: '#/kalendarz', zrodlo: e.source || 'panel',
    };
  });
  return { lista, googleError };
}

/** Wszystko na dni od–do, pogrupowane po dniu i posortowane po godzinie. */
async function zakres(od, doDnia, { zZaleglymi = false } = {}) {
  const { lista, googleError } = await spotkania(od, doDnia);
  const wszystko = [...wpisy(od, doDnia), ...terminy(od, doDnia), ...lista];
  const dni = {};
  for (let d = od; d <= doDnia; d = czas.dodajDni(d, 1)) dni[d] = [];
  for (const p of wszystko) (dni[p.day] ||= []).push(p);
  for (const d of Object.keys(dni)) dni[d].sort(porzadek);
  return { dni, zalegle: zZaleglymi ? zalegle(od) : [], googleError };
}

/** Najpierw rzeczy z godziną (po godzinie), potem bez godziny; zrobione na końcu. */
function porzadek(a, b) {
  if (a.done !== b.done) return a.done ? 1 : -1;
  if (!a.time && b.time) return 1;
  if (a.time && !b.time) return -1;
  return String(a.time || '').localeCompare(String(b.time || '')) || String(a.title).localeCompare(String(b.title));
}

/* ------------------------------ wpisy: zapis ------------------------------ */

const DZIEN = /^\d{4}-\d{2}-\d{2}$/;
const GODZ = /^([01]\d|2[0-3]):[0-5]\d$/;

function sprawdz(b, czesciowe = false) {
  const out = {};
  if (b.title !== undefined || !czesciowe) {
    const t = String(b.title || '').trim();
    if (!t) throw new Error('Wpisz, co masz zrobić.');
    out.title = t.slice(0, 300);
  }
  if (b.day !== undefined || !czesciowe) {
    if (!DZIEN.test(String(b.day || ''))) throw new Error('Nieprawidłowa data.');
    out.day = b.day;
  }
  if (b.time !== undefined) {
    if (b.time === null || b.time === '') out.time = null;
    else if (!GODZ.test(String(b.time))) throw new Error('Nieprawidłowa godzina (HH:MM).');
    else out.time = b.time;
  }
  if (b.notes !== undefined) out.notes = String(b.notes || '').slice(0, 5000);
  if (b.done !== undefined) out.done = b.done ? 1 : 0;
  return out;
}

function dodaj(b) {
  const v = sprawdz(b);
  const teraz = new Date().toISOString();
  const source = ['reczna', 'asystent', 'lead'].includes(b.source) ? b.source : 'reczna';
  const ref = b.ref ? String(b.ref).slice(0, 120) : null;
  const id = db().prepare(`INSERT INTO plan_items (created_at, updated_at, day, time, title, notes, source, ref)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(teraz, teraz, v.day, v.time ?? null, v.title, v.notes ?? null, source, ref).lastInsertRowid;
  return db().prepare('SELECT * FROM plan_items WHERE id = ?').get(id);
}

function zmien(id, b) {
  const stary = db().prepare('SELECT * FROM plan_items WHERE id = ?').get(id);
  if (!stary) return null;
  const v = sprawdz(b, true);
  const nowy = { ...stary, ...v, updated_at: new Date().toISOString() };
  if (v.done !== undefined) nowy.done_at = v.done ? new Date().toISOString() : null;
  db().prepare(`UPDATE plan_items SET day = ?, time = ?, title = ?, notes = ?, done = ?, done_at = ?, updated_at = ? WHERE id = ?`)
    .run(nowy.day, nowy.time, nowy.title, nowy.notes, nowy.done, nowy.done_at, nowy.updated_at, id);
  // Zmieniony termin = nowe przypomnienia; stare znaczniki wysyłki już nie pasują.
  if (v.day !== undefined || v.time !== undefined) {
    db().prepare("DELETE FROM push_sent WHERE key LIKE ?").run(`przyp:plan:${id}:%`);
  }
  return db().prepare('SELECT * FROM plan_items WHERE id = ?').get(id);
}

const usun = (id) => db().prepare('DELETE FROM plan_items WHERE id = ?').run(id).changes > 0;

module.exports = { zakres, dodaj, zmien, usun, terminy, porzadek, PROJEKT_ZAMKNIETY };
