'use strict';
const test = require('node:test');
const assert = require('node:assert');

process.env.TIMEZONE = 'Europe/Warsaw';
const czas = require('../src/services/czas');
const { doWyslania, terminyNaDzis } = require('../src/services/przypomnienia');
const { dataZNotatki, zbierzSugestie } = require('../src/services/asystent');

test('czas: polska godzina zimą i latem → właściwa chwila UTC', () => {
  assert.strictEqual(czas.naDate('2026-12-02', '10:00').toISOString(), '2026-12-02T09:00:00.000Z');
  assert.strictEqual(czas.naDate('2026-07-02', '10:00').toISOString(), '2026-07-02T08:00:00.000Z');
  assert.strictEqual(czas.dzis(new Date('2026-11-27T23:30:00Z')), '2026-11-28');
  assert.strictEqual(czas.godzina(new Date('2026-11-28T07:05:00Z')), '08:05');
  assert.strictEqual(czas.dodajDni('2026-11-30', 1), '2026-12-01');
  assert.strictEqual(czas.roznicaDni('2026-11-28', '2026-12-01'), 3);
});

test('przypomnienia: najpierw za godzinę, potem za 15 min, każde raz', () => {
  const start = czas.naDate('2026-12-02', '10:00');
  const terminy = [{ klucz: 'przyp:plan:1', start, tytul: 'Telefon do Dudka', gdzie: '' }];
  const wyslane = new Set();
  assert.strictEqual(doWyslania(terminy, new Date(start - 90 * 60000), wyslane, [60, 15]).length, 0);
  const godz = doWyslania(terminy, new Date(start - 59 * 60000), wyslane, [60, 15]);
  assert.strictEqual(godz.length, 1);
  assert.strictEqual(godz[0].klucz, 'przyp:plan:1:60');
  assert.match(godz[0].tytul, /Za godzinę: Telefon do Dudka/);
  wyslane.add(godz[0].klucz);
  assert.strictEqual(doWyslania(terminy, new Date(start - 30 * 60000), wyslane, [60, 15]).length, 0);
  const kwadrans = doWyslania(terminy, new Date(start - 14 * 60000), wyslane, [60, 15]);
  assert.strictEqual(kwadrans[0].klucz, 'przyp:plan:1:15');
  assert.match(kwadrans[0].tytul, /Za 14 min/);
  assert.strictEqual(doWyslania(terminy, new Date(start.getTime() + 60000), wyslane, [60, 15]).length, 0);
});

test('przypomnienia: wpis dodany 10 min przed — bez spóźnionego „za godzinę”', () => {
  const start = new Date('2026-12-02T09:00:00Z');
  const w = doWyslania([{ klucz: 'przyp:plan:2', start, tytul: 'X' }], new Date(start - 10 * 60000), new Set(), [60, 15]);
  assert.strictEqual(w.length, 1);
  assert.strictEqual(w[0].klucz, 'przyp:plan:2:15');
  assert.deepStrictEqual(w[0].pominiete, ['przyp:plan:2:60']);
});

test('terminy projektów: 3 dni, jutro, dziś, po terminie', () => {
  const wpisy = [
    { klucz: 'projekt:1', tytul: 'P62', dzien: '2026-12-01' },
    { klucz: 'projekt:2', tytul: 'Sorex', dzien: '2026-11-29' },
    { klucz: 'projekt:3', tytul: 'Arthaus', dzien: '2026-11-28' },
    { klucz: 'projekt:4', tytul: 'Stary', dzien: '2026-11-25' },
    { klucz: 'projekt:5', tytul: 'Daleko', dzien: '2026-12-20' },
  ];
  const r = terminyNaDzis(wpisy, '2026-11-28');
  assert.deepStrictEqual(r.map((x) => x.tytul), [
    'Za 3 dni termin: P62', 'Jutro termin: Sorex', 'Dziś termin: Arthaus', 'Po terminie (3 dni): Stary',
  ]);
  assert.strictEqual(r[0].klucz, 'termin:projekt:1:2026-11-28');
});

test('asystent: daty z notatek (także z literówkami i dniami tygodnia)', () => {
  assert.strictEqual(dataZNotatki('30 listopada zadzwonic dobry wariat', '2026-11-25'), '2026-11-30');
  assert.strictEqual(dataZNotatki('Kurs wycenione zadzwonic 30 listopoada', '2026-11-25'), '2026-11-30');
  assert.strictEqual(dataZNotatki('umówić się 8 grudnia na spotkanie', '2026-11-25'), '2026-12-08');
  assert.strictEqual(dataZNotatki('oddzwonić 2.12', '2026-11-25'), '2026-12-02');
  assert.strictEqual(dataZNotatki('poniedziałek 10 zadzwonic', '2026-11-26'), '2026-11-30');   // czwartek → poniedziałek
  assert.strictEqual(dataZNotatki('Zadzwonic w czwartek', '2026-11-26'), '2026-12-03');         // w czwartek pisane → następny
  assert.strictEqual(dataZNotatki('5 stycznia', '2026-12-20'), '2027-01-05');
  assert.strictEqual(dataZNotatki('chce stronę + SEO', '2026-11-25'), null);
});

test('asystent: reguły — notatka na dziś, nowy lead, wycena, projekt, zaległe', () => {
  const teraz = new Date('2026-11-30T08:00:00Z');   // 30.11, 9:00 w Polsce
  const s = zbierzSugestie({
    metaLeady: [
      { id: '1', imie: 'Mariusz', status: 'spotkanie', kiedy: '2026-11-22T10:00:00Z', notatka: '30 listopada zadzwonic', notatkaZmieniona: '2026-11-25T10:00:00Z' },
      { id: '2', imie: 'Jan', status: 'nowy', kiedy: '2026-11-30T05:00:00Z', zawod: 'Architektura' },
      { id: '3', imie: 'Ola', status: 'odpada', kiedy: '2026-11-20T05:00:00Z' },
      { id: '4', imie: 'Ewa', status: 'nowy', kiedy: '2026-11-29T05:00:00Z' },
      { id: '5', imie: 'Przyszły', status: 'zadzwoniono', kiedy: '2026-11-20T05:00:00Z', notatka: '8 grudnia', notatkaZmieniona: '2026-11-25T10:00:00Z' },
    ],
    wyceny: [{ id: 7, firma: 'DD Architekci', status: 'wyslana', created_at: '2026-11-23T10:00:00Z', suma: 3500 }],
    projekty: [{ id: 9, name: 'P62', deadline: '2026-12-01', status: 'projekt' }, { id: 10, name: 'Gotowy', deadline: '2026-11-29', status: 'live' }],
    zadania: [],
    zalegle: [{ id: 11, title: 'Wysłać fakturę', day: '2026-11-28' }],
    zaplanowane: new Set(['meta:4']),
  }, teraz);
  const klucze = s.map((x) => x.klucz);
  assert.ok(klucze.includes('meta-notatka:1:2026-11-30'));
  assert.ok(klucze.includes('meta-nowy:2'));
  assert.ok(!klucze.some((k) => k.includes(':3')), 'odpadł — bez podpowiedzi');
  assert.ok(!klucze.some((k) => k.startsWith('meta-nowy:4')), 'ma już wpis w planie');
  assert.ok(!klucze.some((k) => k.includes(':5')), 'termin z notatki dopiero za tydzień');
  assert.ok(klucze.includes('wycena-cisza:7:2026-11-30'));
  assert.ok(klucze.includes('projekt:9:2026-11-30'));
  assert.ok(!klucze.some((k) => k.startsWith('projekt:10')), 'skończony projekt pomijamy');
  assert.ok(klucze.includes('zalegle:11:2026-11-30'));
  assert.strictEqual(s[0].priorytet, 1);
  assert.strictEqual(s.at(-1).klucz, 'zalegle:11:2026-11-30');
});
