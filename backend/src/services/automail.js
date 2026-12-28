'use strict';
/**
 * Mail z filmikiem wysyłany od razu po nowym leadzie z formularza Meta.
 *
 * Działa tylko, gdy znamy link do filmu (AUTOMAIL_FILM_URL w Railway albo
 * ustawienie automail_film_url). Bez linku nic nie wychodzi. Wyłącznik awaryjny:
 * AUTOMAIL_META=0. Każdy lead dostaje mail najwyżej raz (klucz w ustawieniach).
 */
const getSetting = (k, f) => require('../db').getSetting(k, f);
const setSetting = (k, v) => require('../db').setSetting(k, v);

const REALIZACJE = [
  ['LUMEN Residence (spacer 3D po inwestycji)', 'https://jakubskrzypiec.github.io/dev3d/'],
  ['Dobry Układ', 'https://jakubskrzypiec.github.io/dobryuklad/'],
  ['Monika Serbista', 'https://monikaserbista.pl'],
];

// Film „jak pracuję” na YouTube (10.12.2026). Można nadpisać w Railway: AUTOMAIL_FILM_URL.
const FILM_DOMYSLNY = 'https://www.youtube.com/watch?v=T3iEANb4ZUo';

function filmUrl() {
  return String(process.env.AUTOMAIL_FILM_URL || getSetting('automail_film_url', '') || FILM_DOMYSLNY).trim();
}

const wlaczony = () => process.env.AUTOMAIL_META !== '0';

/** Treść maila — czysta funkcja, żeby dało się ją sprawdzić w testach i podglądzie. */
function tresc(film) {
  const subject = 'Dziękuję za zgłoszenie – krótki film o współpracy';
  const body = [
    'Dzień dobry,',
    '',
    'dziękuję za zainteresowanie współpracą. Podsyłam krótki film, w którym pokazuję, jak pracuję i jak krok po kroku wygląda współpraca:',
    film,
    '',
    'Realizacje, które pokazuję w filmie:',
    ...REALIZACJE.map(([n, u]) => `${n}: ${u}`),
    '',
    'Więcej realizacji, ofertę i kilka słów o tym, jak pracuję, znajdziesz na mojej stronie: https://21project.pl',
    '',
    'Zadzwonię najpóźniej w następnym dniu roboczym, żeby krótko porozmawiać o Twojej stronie i umówić spotkanie na Google Meet.',
    '',
    'Pozdrawiam',
    'Jakub Skrzypiec',
    '21 project',
    '+48 601 863 788',
  ].join('\n');
  return { subject, body };
}

/** Wysyła mail do świeżego leada. Zwraca true, jeśli poszedł. */
async function wyslijPoLeadzie(lead) {
  const film = filmUrl();
  const email = String(lead.email || '').trim();
  if (!wlaczony() || !film || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return false;
  const klucz = `automail_meta:${lead.id}`;
  if (getSetting(klucz, '')) return false;
  const gmail = require('./gmail');
  const { subject, body } = tresc(film);
  await gmail.sendMessage({ to: email, subject, body, html: gmail.textToHtml(body) });
  setSetting(klucz, new Date().toISOString());
  return true;
}

module.exports = { tresc, wyslijPoLeadzie, filmUrl, REALIZACJE };
