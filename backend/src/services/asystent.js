'use strict';
/**
 * Asystent „co dziś zrobić”. Przegląda leady z reklam, leady ze strony, wyceny,
 * projekty i Twój plan, i podsuwa kilka konkretnych ruchów.
 *
 * Reguły są w czystych funkcjach (zbierzSugestie, dataZNotatki) — działają bez AI.
 * Jeśli jest klucz Anthropic, model wybiera z nich najważniejsze i pisze je po ludzku.
 */
const czas = require('./czas');

const db = () => require('../db').db;
const getSetting = (k, f) => require('../db').getSetting(k, f);
const setSetting = (k, v) => require('../db').setSetting(k, v);

const MIESIACE = [
  ['stycz', 1], ['lut', 2], ['marc', 3], ['mar', 3], ['kwie', 4], ['maj', 5], ['czerw', 6], ['lip', 7],
  ['sierp', 8], ['wrze', 9], ['pazdz', 10], ['paźdz', 10], ['listop', 11], ['grud', 12],
];
const DNI_TYG = [['niedziel', 0], ['poniedzia', 1], ['wtor', 2], ['srod', 3], ['środ', 3], ['czwart', 4], ['piat', 5], ['piąt', 5], ['sobot', 6]];

/**
 * Data zapisana w notatce: „30 listopada zadzwonić”, „8 grudnia”, „2.12”, „w czwartek”.
 * `od` — dzień, w którym notatkę pisano (YYYY-MM-DD); dzień tygodnia liczymy od niego w przód.
 * Zwraca YYYY-MM-DD albo null.
 */
function dataZNotatki(tekst, od) {
  const t = String(tekst || '').toLowerCase();
  if (!t || !od) return null;
  const [rok] = od.split('-').map(Number);
  const zRokiem = (m, d) => {
    let r = rok;
    let wynik = `${r}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    // „5 stycznia” zapisane w grudniu to już przyszły rok.
    if (czas.roznicaDni(od, wynik) < -60) { r += 1; wynik = `${r}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; }
    return wynik;
  };
  const slownie = t.match(/(\d{1,2})\s*(stycz|lut|marc|mar|kwie|maj|czerw|lip|sierp|wrze|pa[zź]dz|listop|grud)[a-ząęółśżźćń]*/i);
  if (slownie) {
    const d = Number(slownie[1]);
    const m = MIESIACE.find(([p]) => slownie[2].startsWith(p))?.[1];
    if (m && d >= 1 && d <= 31) return zRokiem(m, d);
  }
  const liczbowo = t.match(/\b(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?\b/);
  if (liczbowo) {
    const d = Number(liczbowo[1]);
    const m = Number(liczbowo[2]);
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) return zRokiem(m, d);
  }
  const tydz = t.match(/(niedziel|poniedzia|wtor|[sś]rod|czwart|pi[aą]t|sobot)/i);
  if (tydz) {
    const cel = DNI_TYG.find(([p]) => tydz[1].startsWith(p))?.[1];
    if (cel !== undefined) {
      const [r, m, d] = od.split('-').map(Number);
      const dzienTyg = new Date(Date.UTC(r, m - 1, d)).getUTCDay();
      let ile = (cel - dzienTyg + 7) % 7;
      if (ile === 0) ile = 7;
      return czas.dodajDni(od, ile);
    }
  }
  return null;
}

const ZAMKNIETE_META = ['klient', 'odpada'];
const ileDni = (od, dzis) => czas.roznicaDni(czas.dzienZ(od), dzis);
const kr = (d) => (d ? `${Number(d.slice(8))}.${d.slice(5, 7)}` : '');
const dni = (n) => `${n} ${n === 1 ? 'dzień' : 'dni'}`;

/**
 * Reguły → lista sugestii { klucz, tytul, powod, priorytet (1 pilne – 3 przy okazji), link }.
 *
 * dane: {
 *   metaLeady: [{ id, imie, telefon, zawod, status, kiedy, notatka, notatkaZmieniona }],
 *   leady:     [{ id, name, company, status, source, created_at, updated_at }],
 *   wyceny:    [{ id, klient, firma, status, created_at, otwarta_at, suma }],
 *   projekty:  [{ id, name, client, deadline, status }],
 *   zadania:   [{ id, title, due_date, pid, pname }],
 *   zalegle:   [{ id, title, day }],
 *   zaplanowane: Set refów z niezrobionych wpisów planu od dziś (np. 'meta:123')
 * }
 */
function zbierzSugestie(dane, teraz = new Date()) {
  const dzis = czas.dzis(teraz);
  const out = [];
  const zapl = dane.zaplanowane || new Set();
  const dodaj = (s) => out.push(s);

  for (const l of dane.metaLeady || []) {
    if (ZAMKNIETE_META.includes(l.status) || zapl.has(`meta:${l.id}`)) continue;
    const kto = l.imie || 'lead bez imienia';
    const godzOd = (teraz - new Date(l.kiedy)) / 3600000;
    const odNotatki = czas.dzienZ(l.notatkaZmieniona || l.kiedy);
    const zNotatki = dataZNotatki(l.notatka, odNotatki);
    if (zNotatki && zNotatki <= dzis) {
      const spoz = czas.roznicaDni(zNotatki, dzis);
      dodaj({
        klucz: `meta-notatka:${l.id}:${zNotatki}`, priorytet: spoz === 0 ? 1 : 2, link: '#/kampania', ref: `meta:${l.id}`,
        tytul: `${kto}: ${String(l.notatka).trim().slice(0, 90)}`,
        powod: spoz === 0 ? 'Na dziś według Twojej notatki.' : `Według notatki to było ${dni(spoz)} temu.`,
      });
      continue;
    }
    if (zNotatki && zNotatki > dzis) continue;   // ma swój termin w przyszłości
    if ((l.status || 'nowy') === 'nowy' && godzOd >= 2) {
      dodaj({
        klucz: `meta-nowy:${l.id}`, priorytet: 1, link: '#/kampania', ref: `meta:${l.id}`,
        tytul: `Zadzwoń do ${kto}${l.zawod ? ` (${l.zawod})` : ''}`,
        powod: `Zgłosił się ${godzOd < 24 ? `${Math.round(godzOd)} godz.` : dni(Math.floor(godzOd / 24))} temu i nie ma jeszcze kontaktu.`,
      });
    } else if (l.status === 'nie_odbiera') {
      const od = ileDni(l.notatkaZmieniona || l.kiedy, dzis);
      if (od >= 1) {
        dodaj({
          klucz: `meta-nieodbiera:${l.id}:${dzis}`, priorytet: 2, link: '#/kampania', ref: `meta:${l.id}`,
          tytul: `${kto}: spróbuj jeszcze raz albo napisz SMS/mail`,
          powod: `Nie odebrał — ostatnia próba ${dni(od)} temu.`,
        });
      }
    } else if (['zadzwoniono', 'spotkanie', 'wycena'].includes(l.status)) {
      const od = ileDni(l.notatkaZmieniona || l.kiedy, dzis);
      if (od >= 4) {
        dodaj({
          klucz: `meta-cisza:${l.id}:${dzis}`, priorytet: 2, link: '#/kampania', ref: `meta:${l.id}`,
          tytul: `${kto}: odezwij się (etap: ${l.status})`,
          powod: `Od ${dni(od)} nic się nie dzieje przy tym leadzie.`,
        });
      }
    }
  }

  for (const l of dane.leady || []) {
    const kto = [l.name, l.company].filter(Boolean).join(', ') || `lead #${l.id}`;
    if (zapl.has(`lead:${l.id}`)) continue;
    if (l.status === 'replied') {
      dodaj({ klucz: `lead-odpisal:${l.id}`, priorytet: 1, link: `#/leady/${l.id}`, ref: `lead:${l.id}`,
        tytul: `Odpisz: ${kto}`, powod: 'Lead odpowiedział na Twoją wiadomość.' });
    } else if (l.status === 'new' && ['form', 'booking'].includes(l.source)
      && (teraz - new Date(l.created_at)) / 3600000 >= 2 && (teraz - new Date(l.created_at)) / 86400000 <= 21) {   // starsze niż 3 tyg. to już archiwum
      dodaj({ klucz: `lead-nowy:${l.id}`, priorytet: 1, link: `#/leady/${l.id}`, ref: `lead:${l.id}`,
        tytul: `Odezwij się do ${kto}`, powod: `Zgłoszenie ze strony z ${kr(czas.dzienZ(l.created_at))} czeka na kontakt.` });
    }
  }

  for (const w of dane.wyceny || []) {
    const kto = w.firma || w.klient || `wycena #${w.id}`;
    const kwota = w.suma ? ` (${Math.round(w.suma)} zł)` : '';
    if (w.status === 'otwarta' && w.otwarta_at && (teraz - new Date(w.otwarta_at)) / 3600000 < 24) {
      dodaj({ klucz: `wycena-ogladal:${w.id}:${dzis}`, priorytet: 1, link: '#/wyceny',
        tytul: `Zadzwoń do ${kto} — właśnie oglądał wycenę${kwota}`, powod: 'Klient otworzył wycenę w ostatniej dobie — najlepszy moment na telefon.' });
    } else if (['wyslana', 'otwarta'].includes(w.status)) {
      const od = ileDni(w.created_at, dzis);
      if (od >= 3) {
        dodaj({ klucz: `wycena-cisza:${w.id}:${dzis}`, priorytet: 2, link: '#/wyceny',
          tytul: `Follow-up wyceny: ${kto}${kwota}`, powod: `Wycena wysłana ${dni(od)} temu, bez decyzji.` });
      }
    }
  }

  for (const p of dane.projekty || []) {
    const d = czas.dzienZ(p.deadline);
    if (!d || ['live', 'wstrzymany'].includes(p.status)) continue;
    const za = czas.roznicaDni(dzis, d);
    if (za <= 3) {
      dodaj({ klucz: `projekt:${p.id}:${dzis}`, priorytet: za <= 1 ? 1 : 2, link: `#/projekty/${p.id}`, ref: `projekt:${p.id}`,
        tytul: `Projekt ${p.name}: ${za < 0 ? `po terminie ${dni(-za)}` : za === 0 ? 'termin dziś' : `termin za ${dni(za)}`}`,
        powod: `Status: ${p.status}. Sprawdź, co zostało do zrobienia.` });
    }
  }

  for (const t of dane.zadania || []) {
    const d = czas.dzienZ(t.due_date);
    if (!d) continue;
    const za = czas.roznicaDni(dzis, d);
    if (za <= 1) {
      dodaj({ klucz: `zadanie:${t.id}:${dzis}`, priorytet: za <= 0 ? 1 : 2, link: `#/projekty/${t.pid}`,
        tytul: `${t.pname}: ${t.title}`, powod: za < 0 ? `Po terminie ${dni(-za)}.` : za === 0 ? 'Termin dziś.' : 'Termin jutro.' });
    }
  }

  for (const z of dane.zalegle || []) {
    dodaj({ klucz: `zalegle:${z.id}:${dzis}`, priorytet: 3, link: '#/plan',
      tytul: `Zaległe: ${z.title}`, powod: `Zaplanowane na ${kr(z.day)}, jeszcze nie odhaczone. Zrób albo przenieś.`, planId: z.id });
  }

  return out.sort((a, b) => a.priorytet - b.priorytet);
}

/* ---------------------------- dane z panelu ---------------------------- */

async function zbierzDane(teraz = new Date()) {
  const dzis = czas.dzis(teraz);
  let metaLeady = [];
  try {
    const m = await require('./metaAds').pobierz();
    const q = db().prepare('SELECT status, notatka, updated_at FROM meta_lead_notes WHERE lead_id = ?');
    metaLeady = (m.leady || []).map((l) => {
      const n = q.get(String(l.id));
      return { ...l, status: n?.status || 'nowy', notatka: n?.notatka || '', notatkaZmieniona: n?.updated_at || null };
    });
  } catch (err) { console.error('[asystent] meta:', err.message); }
  const zaplanowane = new Set(db().prepare('SELECT ref FROM plan_items WHERE done = 0 AND day >= ? AND ref IS NOT NULL').all(dzis).map((r) => r.ref));
  return {
    metaLeady,
    leady: db().prepare(`SELECT id, name, company, status, source, created_at, updated_at FROM leads
      WHERE status IN ('replied', 'new') AND source IN ('form', 'booking', 'manual') ORDER BY id DESC LIMIT 50`).all(),
    wyceny: db().prepare("SELECT id, klient, firma, status, created_at, otwarta_at, suma FROM wyceny WHERE status IN ('wyslana','otwarta')").all(),
    projekty: db().prepare('SELECT id, name, client, deadline, status FROM projects WHERE deadline IS NOT NULL').all(),
    zadania: db().prepare(`SELECT t.id, t.title, t.due_date, p.id AS pid, p.name AS pname FROM project_tasks t
      JOIN projects p ON p.id = t.project_id WHERE t.done = 0 AND t.due_date IS NOT NULL AND p.status NOT IN ('live','wstrzymany')`).all(),
    zalegle: [],   // zaległe wpisy plan dnia pokazuje sam, osobną sekcją
    zaplanowane,
  };
}

/** Model wybiera do 6 najważniejszych i pisze je krótko po polsku. Bez klucza — same reguły. */
async function uporzadkujAI(lista) {
  const ai = require('./ai');
  if (!ai.enabled() || lista.length <= 1) return { lista: lista.slice(0, 8), ai: false };
  const schema = {
    type: 'object', additionalProperties: false, required: ['pozycje'],
    properties: { pozycje: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['klucz', 'tytul', 'powod'],
      properties: { klucz: { type: 'string' }, tytul: { type: 'string' }, powod: { type: 'string' } },
    } } },
  };
  const { text } = await ai.call({
    system: 'Jesteś asystentem jednoosobowej firmy robiącej strony internetowe (21project). Pomagasz właścicielowi ułożyć dzień tak, żeby zamykał sprzedaż i dowoził projekty. Piszesz po polsku, krótko, konkretnie, w drugiej osobie, bez emoji.',
    prompt: `Oto lista możliwych działań na dziś wyliczona z panelu (JSON). Wybierz maksymalnie 6 najważniejszych, ułóż od najpilniejszego (najpierw pieniądze: gorące leady i wyceny, potem terminy projektów, potem reszta). Dla każdej pozycji zachowaj dokładnie "klucz", napisz "tytul" (krótkie polecenie, maks. 70 znaków) i "powod" (jedno zdanie, dlaczego teraz). Nie wymyślaj nowych pozycji.\n\n${JSON.stringify(lista.slice(0, 25).map(({ klucz, tytul, powod, priorytet }) => ({ klucz, tytul, powod, priorytet })))}`,
    maxTokens: 1200,
    jsonSchema: schema,
  });
  const wybrane = JSON.parse(text).pozycje || [];
  const poKluczu = new Map(lista.map((s) => [s.klucz, s]));
  const wynik = wybrane.filter((w) => poKluczu.has(w.klucz)).map((w) => ({ ...poKluczu.get(w.klucz), tytul: w.tytul, powod: w.powod }));
  return { lista: wynik.length ? wynik : lista.slice(0, 8), ai: wynik.length > 0 };
}

const CACHE_GODZ = 3;

/** Sugestie na dziś (z pamięcią na kilka godzin), bez odrzuconych i już dodanych do planu. */
async function sugestie({ odswiez = false, teraz = new Date() } = {}) {
  const dzis = czas.dzis(teraz);
  let cache = null;
  try { cache = JSON.parse(getSetting('asystent_cache', 'null')); } catch { cache = null; }
  const swieza = cache && cache.dzien === dzis && Date.now() - new Date(cache.ts).getTime() < CACHE_GODZ * 3600000;
  if (!swieza || odswiez) {
    const surowe = zbierzSugestie(await zbierzDane(teraz), teraz);
    let wynik = { lista: surowe.slice(0, 8), ai: false };
    try { wynik = await uporzadkujAI(surowe); } catch (err) { console.error('[asystent] AI:', err.message); }
    cache = { dzien: dzis, ts: new Date().toISOString(), ai: wynik.ai, lista: wynik.lista, wszystkich: surowe.length };
    setSetting('asystent_cache', JSON.stringify(cache));
  }
  const odrzucone = odrzuconeDzis(dzis);
  const dodane = new Set(db().prepare("SELECT ref FROM plan_items WHERE ref LIKE 'asystent:%' AND day >= ?").all(dzis).map((r) => r.ref.slice(9)));
  return { ...cache, lista: cache.lista.filter((s) => !odrzucone.has(s.klucz) && !dodane.has(s.klucz)) };
}

function odrzuconeDzis(dzis) {
  try {
    const o = JSON.parse(getSetting('asystent_odrzucone', 'null'));
    return new Set(o && o.dzien === dzis ? o.klucze : []);
  } catch { return new Set(); }
}

function odrzuc(klucz, teraz = new Date()) {
  const dzis = czas.dzis(teraz);
  const zbior = odrzuconeDzis(dzis);
  zbior.add(String(klucz).slice(0, 200));
  setSetting('asystent_odrzucone', JSON.stringify({ dzien: dzis, klucze: [...zbior] }));
}

module.exports = { dataZNotatki, zbierzSugestie, sugestie, odrzuc };
