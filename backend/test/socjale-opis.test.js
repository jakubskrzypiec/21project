'use strict';
// Podpowiedzi do posta: walidacja kadrów i zapytanie do modelu z podmienionym fetch.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.ANTHROPIC_API_KEY = 'test';
const { zaproponuj, wczytajKadry } = require('../src/services/socjaleOpis');
const { config } = require('../src/config');

const KADR = 'data:image/jpeg;base64,/9j/4AAQ';

async function zFetch(odpowiedz, fn) {
  const oryginalny = global.fetch;
  const zapytania = [];
  global.fetch = async (_url, opt) => {
    zapytania.push(JSON.parse(opt.body));
    return new Response(JSON.stringify(odpowiedz), { status: 200 });
  };
  try { return { wynik: await fn(), zapytania }; } finally { global.fetch = oryginalny; }
}

test('kadry: tylko JPG w base64, najwyżej cztery, z limitem rozmiaru', () => {
  assert.deepEqual(wczytajKadry([KADR]), ['/9j/4AAQ']);
  assert.deepEqual(wczytajKadry(undefined), []);
  assert.throws(() => wczytajKadry(['https://example.com/a.jpg']), /podgląd/);
  assert.throws(() => wczytajKadry(['data:image/svg+xml;base64,AAAA']), /podgląd/);
  assert.throws(() => wczytajKadry(Array(5).fill(KADR)), /najwyżej 4/);
  assert.throws(() => wczytajKadry([`data:image/jpeg;base64,${'A'.repeat(950 * 1024)}`]), /za duży/);
});

test('propozycja: kadry i notatki trafiają do modelu, hashtagi są porządkowane', async () => {
  const odp = { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({
    naglowek: ' Nowa strona ', opis: 'Opis.', hashtagi: ['strony internetowe', '#Śląsk', 'śląsk'] }) }] };
  const { wynik, zapytania } = await zFetch(odp, () => zaproponuj({ kadry: [KADR, KADR], rodzaj: 'film', nazwa: 'a.mp4', wskazowki: 'dla pracowni' }));
  assert.deepEqual(wynik, { naglowek: 'Nowa strona', opis: 'Opis.', hashtagi: '#stronyinternetowe #Śląsk' });
  const tresc = zapytania[0].messages[0].content;
  assert.equal(tresc.filter((c) => c.type === 'image').length, 2);
  assert.match(tresc.at(-1).text, /2 kolejne kadry[\s\S]*a\.mp4[\s\S]*dla pracowni/);
  assert.equal(zapytania[0].output_config.format.type, 'json_schema');
});

test('bez pliku i notatek oraz bez klucza: czytelny błąd, bez zapytania', async () => {
  await assert.rejects(zaproponuj({}), { status: 400 });
  const klucz = config.ai.apiKey;
  config.ai.apiKey = '';
  try { await assert.rejects(zaproponuj({ kadry: [KADR] }), { status: 409 }); } finally { config.ai.apiKey = klucz; }
});
