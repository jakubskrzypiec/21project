'use strict';
/**
 * Czas w strefie panelu (domyślnie Europe/Warsaw), niezależnie od strefy serwera.
 * Railway chodzi w UTC, a „jutro o 10:00” ma znaczyć 10:00 w Polsce.
 */
const STREFA = () => process.env.TIMEZONE || 'Europe/Warsaw';

function czesci(data, strefa = STREFA()) {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: strefa, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(data);
  const o = Object.fromEntries(p.filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  return { rok: +o.year, mies: +o.month, dzien: +o.day, godz: +o.hour, min: +o.minute, sek: +o.second };
}

/** Ile minut strefa jest przed UTC w danej chwili (zimą w Polsce 60, latem 120). */
function przesuniecie(data, strefa = STREFA()) {
  const c = czesci(data, strefa);
  const jakoUtc = Date.UTC(c.rok, c.mies - 1, c.dzien, c.godz, c.min, c.sek);
  return Math.round((jakoUtc - Math.floor(data.getTime() / 1000) * 1000) / 60000);
}

const dwa = (n) => String(n).padStart(2, '0');

/** Dzisiejsza data w strefie panelu, YYYY-MM-DD. */
function dzis(teraz = new Date(), strefa = STREFA()) {
  const c = czesci(teraz, strefa);
  return `${c.rok}-${dwa(c.mies)}-${dwa(c.dzien)}`;
}

/** Godzina w strefie panelu, HH:MM. */
function godzina(teraz = new Date(), strefa = STREFA()) {
  const c = czesci(teraz, strefa);
  return `${dwa(c.godz)}:${dwa(c.min)}`;
}

/** „2026-12-02” + „10:00” w strefie panelu → chwila (Date). */
function naDate(dzien, czas = '00:00', strefa = STREFA()) {
  const [r, m, d] = dzien.split('-').map(Number);
  const [g, mi] = (czas || '00:00').split(':').map(Number);
  const zgad = Date.UTC(r, m - 1, d, g, mi);
  // Dwa przebiegi — przy zmianie czasu przesunięcie z pierwszego zgadnięcia bywa o godzinę obok.
  const p1 = przesuniecie(new Date(zgad), strefa);
  const p2 = przesuniecie(new Date(zgad - p1 * 60000), strefa);
  return new Date(zgad - p2 * 60000);
}

function dodajDni(dzien, n) {
  const [r, m, d] = dzien.split('-').map(Number);
  const t = new Date(Date.UTC(r, m - 1, d + n));
  return `${t.getUTCFullYear()}-${dwa(t.getUTCMonth() + 1)}-${dwa(t.getUTCDate())}`;
}

/** Ile dni z `od` do `do` (oba YYYY-MM-DD). */
function roznicaDni(od, doDnia) {
  const a = Date.UTC(...od.split('-').map((x, i) => (i === 1 ? x - 1 : +x)));
  const b = Date.UTC(...doDnia.split('-').map((x, i) => (i === 1 ? x - 1 : +x)));
  return Math.round((b - a) / 86400000);
}

/** Dzień (YYYY-MM-DD) dowolnej daty zapisanej w bazie — w strefie panelu. */
function dzienZ(wartosc, strefa = STREFA()) {
  if (!wartosc) return null;
  const s = String(wartosc);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : dzis(d, strefa);
}

module.exports = { STREFA, dzis, godzina, naDate, dodajDni, roznicaDni, dzienZ, przesuniecie };
