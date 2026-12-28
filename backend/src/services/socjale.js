'use strict';
/**
 * Socjale — jeden post naraz na stronę Facebooka, Instagram i TikToka.
 *
 * Jak to działa:
 *  - plik trafia na dysk panelu (DATA_DIR/socjale) pod losową nazwą i jest
 *    dostępny publicznie pod /media/socjale/<nazwa>. Meta pobiera zdjęcie
 *    albo film właśnie z tego adresu, bo Instagram nie przyjmuje wysyłki pliku.
 *  - TikTok dostaje plik bezpośrednio (FILE_UPLOAD), więc jego domena nie musi
 *    być weryfikowana.
 *  - publikacja idzie w tle (tik co minutę albo zaraz po kliknięciu), bo rolka
 *    na Instagramie potrafi się przetwarzać kilka minut.
 *
 * Tokeny nigdy nie wychodzą do przeglądarki. Każdy kanał publikuje się osobno:
 * błąd jednego nie blokuje pozostałych, a „Ponów” wysyła tylko te, które nie przeszły.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { config } = require('../config');

const GRAPH = 'https://graph.facebook.com/v21.0';
const GRAPH_VIDEO = 'https://graph-video.facebook.com/v21.0';
const TIKTOK = 'https://open.tiktokapis.com/v2';

const KANALY = ['facebook', 'instagram', 'tiktok'];
const NAZWY = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok' };
const KATALOG = path.join(config.dataDir, 'socjale');

const META_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'business_management',
  'instagram_basic',
  'instagram_content_publish',
];
const TIKTOK_SCOPES = ['user.info.basic', 'video.upload', 'video.publish'];

// Baza ładowana leniwie — dzięki temu czyste funkcje (opis, hashtagi, kawałki) testują się bez SQLite.
const baza = () => require('../db');

/* ------------------------------ ustawienia ------------------------------ */

const ustawienia = () => ({
  metaAppId: process.env.META_APP_ID || '',
  metaAppSecret: process.env.META_APP_SECRET || '',
  tiktokKey: process.env.TIKTOK_CLIENT_KEY || '',
  tiktokSecret: process.env.TIKTOK_CLIENT_SECRET || '',
  metaRedirect: `${config.publicUrl}/api/socjale/meta/callback`,
  tiktokRedirect: `${config.publicUrl}/api/socjale/tiktok/callback`,
});

function czytajJson(klucz, domyslnie = null) {
  try { return JSON.parse(baza().getSetting(klucz, '') || 'null') ?? domyslnie; } catch { return domyslnie; }
}
const zapiszJson = (klucz, wartosc) => baza().setSetting(klucz, JSON.stringify(wartosc));
const usunUstawienie = (klucz) => baza().db.prepare('DELETE FROM settings WHERE key = ?').run(klucz);

/* ------------------------------ czyste funkcje ------------------------------ */

/** „#strony, www  #architekt” → ['#strony', '#www', '#architekt'] — bez duplikatów i pustych. */
function normalizujHashtagi(tekst) {
  const widziane = new Set();
  const wynik = [];
  for (const kawalek of String(tekst || '').split(/[\s,;]+/)) {
    const slowo = kawalek.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '');
    if (!slowo) continue;
    const klucz = slowo.toLowerCase();
    if (widziane.has(klucz)) continue;
    widziane.add(klucz);
    wynik.push(`#${slowo}`);
  }
  return wynik;
}

/** Nagłówek, opis i hashtagi sklejone w jeden podpis posta. */
function zlozOpis({ naglowek, opis, hashtagi } = {}) {
  const tagi = normalizujHashtagi(hashtagi).join(' ');
  return [String(naglowek || '').trim(), String(opis || '').trim(), tagi].filter(Boolean).join('\n\n');
}

const rodzajPliku = (mime) => (/^video\//.test(mime || '') ? 'film' : /^image\//.test(mime || '') ? 'zdjecie' : null);

/**
 * Zanim cokolwiek poleci: czy ten plik i ten opis w ogóle mają szansę przejść
 * na wybranym kanale. Zwraca listę problemów — pusta znaczy „można”.
 */
function sprawdzPost({ kanaly, mime, naglowek, opis, hashtagi }) {
  const problemy = [];
  const rodzaj = rodzajPliku(mime);
  const pelny = zlozOpis({ naglowek, opis, hashtagi });
  if (!Array.isArray(kanaly) || !kanaly.length) problemy.push('Zaznacz co najmniej jeden kanał.');
  for (const k of kanaly || []) if (!KANALY.includes(k)) problemy.push(`Nieznany kanał: ${k}.`);
  if (!rodzaj && !pelny) problemy.push('Dodaj plik albo opis.');
  if (kanaly?.includes('instagram')) {
    if (!rodzaj) problemy.push('Instagram wymaga zdjęcia albo filmu.');
    if (rodzaj === 'zdjecie' && !/jpe?g$/i.test(mime)) problemy.push('Instagram przyjmuje zdjęcia tylko w formacie JPG.');
    if (pelny.length > 2200) problemy.push(`Opis na Instagram może mieć najwyżej 2200 znaków (masz ${pelny.length}).`);
    if (normalizujHashtagi(hashtagi).length > 30) problemy.push('Instagram przyjmuje najwyżej 30 hashtagów.');
  }
  if (kanaly?.includes('tiktok')) {
    if (rodzaj !== 'film') problemy.push('TikTok przez panel przyjmuje tylko filmy (MP4 albo MOV).');
    if (pelny.length > 2200) problemy.push(`Opis na TikToka może mieć najwyżej 2200 znaków (masz ${pelny.length}).`);
  }
  return problemy;
}

/**
 * Podział filmu na kawałki według zasad TikToka: do 64 MB jeden kawałek,
 * większe pliki po 10 MB, a ostatni kawałek zabiera resztę.
 */
function kawalkiTikTok(rozmiar) {
  const MB = 1024 * 1024;
  if (rozmiar <= 64 * MB) return { chunkSize: rozmiar, liczba: 1 };
  const chunkSize = 10 * MB;
  return { chunkSize, liczba: Math.floor(rozmiar / chunkSize) };
}

/** Wyniki kanałów → jeden status posta. */
function statusZWynikow(kanaly, wyniki) {
  const ok = kanaly.filter((k) => wyniki[k]?.ok).length;
  if (ok === kanaly.length) return 'opublikowany';
  if (ok > 0) return 'czesciowo';
  return 'blad';
}

/* ---------------------------------- HTTP ---------------------------------- */

async function zapytanie(url, { method = 'GET', form, json, headers = {}, body } = {}) {
  const opcje = { method, headers: { ...headers } };
  if (form) {
    opcje.body = new URLSearchParams(Object.entries(form).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]));
  } else if (json) {
    opcje.headers['Content-Type'] = 'application/json; charset=UTF-8';
    opcje.body = JSON.stringify(json);
  } else if (body) {
    opcje.body = body;
  }
  const res = await fetch(url, { ...opcje, signal: AbortSignal.timeout(120000) });
  const tekst = await res.text();
  let dane = {};
  try { dane = tekst ? JSON.parse(tekst) : {}; } catch { dane = { raw: tekst.slice(0, 300) }; }
  // Meta zgłasza błąd w `error`. TikTok zawsze odsyła `error`, a sukces ma tam kod "ok".
  const e0 = dane && typeof dane.error === 'object' ? dane.error : null;
  const blad = e0 && e0.code !== 'ok' ? (e0.error_user_msg || e0.message || e0.code) : null;
  if (!res.ok || blad) {
    const komunikat = blad || dane.error_description || (typeof dane.error === 'string' ? dane.error : '') || `HTTP ${res.status}`;
    const e = new Error(String(komunikat).slice(0, 400));
    e.status = res.status;
    throw e;
  }
  return dane;
}

const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------- OAuth: stan ------------------------------- */

const stany = new Map();
function nowyStan(dostawca) {
  const s = crypto.randomBytes(16).toString('hex');
  stany.set(s, { dostawca, wygasa: Date.now() + 10 * 60 * 1000 });
  return s;
}
function zuzyjStan(s, dostawca) {
  const st = stany.get(s);
  stany.delete(s);
  return Boolean(st && st.dostawca === dostawca && st.wygasa > Date.now());
}

/* ---------------------------------- Meta ---------------------------------- */

function metaAuthUrl() {
  const u = ustawienia();
  if (!u.metaAppId || !u.metaAppSecret) throw new Error('Uzupełnij META_APP_ID i META_APP_SECRET w zmiennych Railway.');
  const q = new URLSearchParams({
    client_id: u.metaAppId,
    redirect_uri: u.metaRedirect,
    state: nowyStan('meta'),
    scope: META_SCOPES.join(','),
    response_type: 'code',
  });
  return `https://www.facebook.com/v21.0/dialog/oauth?${q}`;
}

/** Strony, którymi zarządzasz, razem z podpiętym kontem Instagram (jeśli jest). */
async function metaStrony(tokenUzytkownika) {
  const d = await zapytanie(`${GRAPH}/me/accounts?${new URLSearchParams({
    fields: 'id,name,access_token,instagram_business_account{id,username}',
    limit: '50',
    access_token: tokenUzytkownika,
  })}`);
  return (d.data || []).map((p) => ({
    id: p.id,
    name: p.name,
    token: p.access_token,
    igId: p.instagram_business_account?.id || null,
    igUsername: p.instagram_business_account?.username || null,
  }));
}

function wybierzStrone(strona) {
  zapiszJson('socjale_meta', {
    pageId: strona.id,
    pageName: strona.name,
    pageToken: strona.token,
    igId: strona.igId,
    igUsername: strona.igUsername,
    polaczono: new Date().toISOString(),
  });
}

async function metaCallback(code, state) {
  if (!zuzyjStan(state, 'meta')) throw new Error('Sesja logowania wygasła — kliknij „Połącz” jeszcze raz.');
  const u = ustawienia();
  const krotki = await zapytanie(`${GRAPH}/oauth/access_token?${new URLSearchParams({
    client_id: u.metaAppId, client_secret: u.metaAppSecret, redirect_uri: u.metaRedirect, code,
  })}`);
  // Token strony wyciągnięty z długiego tokenu użytkownika nie wygasa — stąd ta wymiana.
  const dlugi = await zapytanie(`${GRAPH}/oauth/access_token?${new URLSearchParams({
    grant_type: 'fb_exchange_token', client_id: u.metaAppId, client_secret: u.metaAppSecret, fb_exchange_token: krotki.access_token,
  })}`);
  const strony = await metaStrony(dlugi.access_token);
  if (!strony.length) throw new Error('Facebook nie zwrócił żadnej strony. Zaznacz swoją stronę firmową przy logowaniu.');
  zapiszJson('socjale_meta_strony', strony);
  // Jedna strona — wybieramy od razu. Kilka — wybór w panelu.
  const obecna = czytajJson('socjale_meta');
  const ta = strony.find((s) => s.id === obecna?.pageId) || (strony.length === 1 ? strony[0] : null);
  if (ta) wybierzStrone(ta); else usunUstawienie('socjale_meta');
  return { strony: strony.length };
}

function metaWybierz(pageId) {
  const strona = (czytajJson('socjale_meta_strony', []) || []).find((s) => s.id === String(pageId));
  if (!strona) throw new Error('Nie ma takiej strony — połącz Facebooka ponownie.');
  wybierzStrone(strona);
}

function metaOdlacz() {
  usunUstawienie('socjale_meta');
  usunUstawienie('socjale_meta_strony');
}

async function publikujFacebook(post, meta) {
  if (!meta?.pageToken) throw new Error('Facebook nie jest połączony.');
  const opis = zlozOpis(post);
  const rodzaj = rodzajPliku(post.mime);
  const t = meta.pageToken;
  if (rodzaj === 'zdjecie') {
    const d = await zapytanie(`${GRAPH}/${meta.pageId}/photos`, { method: 'POST', form: { url: adresPliku(post.plik), caption: opis, access_token: t } });
    const id = d.post_id || d.id;
    return { id, link: `https://www.facebook.com/${id}` };
  }
  if (rodzaj === 'film') {
    const d = await zapytanie(`${GRAPH_VIDEO}/${meta.pageId}/videos`, {
      method: 'POST',
      form: { file_url: adresPliku(post.plik), description: opis, title: String(post.naglowek || '').slice(0, 250) || undefined, access_token: t },
    });
    return { id: d.id, link: `https://www.facebook.com/${meta.pageId}/videos/${d.id}` };
  }
  const d = await zapytanie(`${GRAPH}/${meta.pageId}/feed`, { method: 'POST', form: { message: opis, access_token: t } });
  return { id: d.id, link: `https://www.facebook.com/${d.id}` };
}

async function publikujInstagram(post, meta) {
  if (!meta?.pageToken) throw new Error('Instagram nie jest połączony.');
  if (!meta.igId) throw new Error('Do strony nie jest podpięte konto firmowe Instagram.');
  const rodzaj = rodzajPliku(post.mime);
  const t = meta.pageToken;
  const pola = { caption: zlozOpis(post), access_token: t };
  if (rodzaj === 'film') Object.assign(pola, { media_type: 'REELS', video_url: adresPliku(post.plik), share_to_feed: 'true' });
  else Object.assign(pola, { image_url: adresPliku(post.plik) });
  const kontener = await zapytanie(`${GRAPH}/${meta.igId}/media`, { method: 'POST', form: pola });

  // Instagram najpierw pobiera i przetwarza plik — publikować można dopiero po FINISHED.
  const koniec = Date.now() + (rodzaj === 'film' ? 10 : 2) * 60 * 1000;
  for (;;) {
    const s = await zapytanie(`${GRAPH}/${kontener.id}?${new URLSearchParams({ fields: 'status_code,status', access_token: t })}`);
    if (s.status_code === 'FINISHED') break;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`Instagram odrzucił plik: ${s.status || s.status_code}`);
    if (Date.now() > koniec) throw new Error('Instagram zbyt długo przetwarza plik — kliknij „Ponów” za kilka minut.');
    await czekaj(rodzaj === 'film' ? 8000 : 3000);
  }
  const opublikowany = await zapytanie(`${GRAPH}/${meta.igId}/media_publish`, { method: 'POST', form: { creation_id: kontener.id, access_token: t } });
  let link = null;
  try {
    const p = await zapytanie(`${GRAPH}/${opublikowany.id}?${new URLSearchParams({ fields: 'permalink', access_token: t })}`);
    link = p.permalink || null;
  } catch { /* link to dodatek */ }
  return { id: opublikowany.id, link: link || (meta.igUsername ? `https://www.instagram.com/${meta.igUsername}/` : null) };
}

/* --------------------------------- TikTok --------------------------------- */

function tiktokAuthUrl() {
  const u = ustawienia();
  if (!u.tiktokKey || !u.tiktokSecret) throw new Error('Uzupełnij TIKTOK_CLIENT_KEY i TIKTOK_CLIENT_SECRET w zmiennych Railway.');
  const q = new URLSearchParams({
    client_key: u.tiktokKey,
    scope: TIKTOK_SCOPES.join(','),
    response_type: 'code',
    redirect_uri: u.tiktokRedirect,
    state: nowyStan('tiktok'),
  });
  return `https://www.tiktok.com/v2/auth/authorize/?${q}`;
}

function zapiszTokenTikTok(d) {
  const teraz = Date.now();
  const stary = czytajJson('socjale_tiktok', {}) || {};
  zapiszJson('socjale_tiktok', {
    ...stary,
    openId: d.open_id || stary.openId,
    accessToken: d.access_token,
    refreshToken: d.refresh_token || stary.refreshToken,
    wygasa: teraz + (Number(d.expires_in) || 86400) * 1000,
    odswiezenieWygasa: teraz + (Number(d.refresh_expires_in) || 31536000) * 1000,
    scope: d.scope || stary.scope,
  });
}

async function tiktokCallback(code, state) {
  if (!zuzyjStan(state, 'tiktok')) throw new Error('Sesja logowania wygasła — kliknij „Połącz” jeszcze raz.');
  const u = ustawienia();
  const d = await zapytanie(`${TIKTOK}/oauth/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    form: { client_key: u.tiktokKey, client_secret: u.tiktokSecret, code, grant_type: 'authorization_code', redirect_uri: u.tiktokRedirect },
  });
  zapiszTokenTikTok(d);
  try {
    const info = await zapytanie(`${TIKTOK}/user/info/?fields=open_id,display_name`, { headers: { Authorization: `Bearer ${d.access_token}` } });
    const s = czytajJson('socjale_tiktok', {});
    zapiszJson('socjale_tiktok', { ...s, nazwa: info?.data?.user?.display_name || null });
  } catch { /* nazwa konta jest tylko do wyświetlenia */ }
}

/** Ważny token TikToka — odświeżony, jeśli zostało mniej niż 10 minut. */
async function tokenTikTok() {
  const s = czytajJson('socjale_tiktok');
  if (!s?.accessToken) throw new Error('TikTok nie jest połączony.');
  if (s.wygasa - Date.now() > 10 * 60 * 1000) return s.accessToken;
  if (!s.refreshToken || s.odswiezenieWygasa < Date.now()) throw new Error('Połączenie z TikTokiem wygasło — połącz konto ponownie.');
  const u = ustawienia();
  const d = await zapytanie(`${TIKTOK}/oauth/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    form: { client_key: u.tiktokKey, client_secret: u.tiktokSecret, grant_type: 'refresh_token', refresh_token: s.refreshToken },
  });
  zapiszTokenTikTok(d);
  return d.access_token;
}

function tiktokTryb(tryb) {
  if (!['inbox', 'direct'].includes(tryb)) throw new Error('Tryb TikToka: inbox albo direct.');
  const s = czytajJson('socjale_tiktok');
  if (!s) throw new Error('Najpierw połącz TikToka.');
  zapiszJson('socjale_tiktok', { ...s, tryb });
}

const tiktokOdlacz = () => usunUstawienie('socjale_tiktok');

async function publikujTikTok(post) {
  const token = await tokenTikTok();
  const ustTt = czytajJson('socjale_tiktok', {}) || {};
  const tryb = ustTt.tryb || 'inbox';
  const sciezka = path.join(KATALOG, post.plik);
  const rozmiar = fs.statSync(sciezka).size;
  const { chunkSize, liczba } = kawalkiTikTok(rozmiar);
  const naglowki = { Authorization: `Bearer ${token}` };
  const source_info = { source: 'FILE_UPLOAD', video_size: rozmiar, chunk_size: chunkSize, total_chunk_count: liczba };

  let init;
  if (tryb === 'direct') {
    // Przed bezpośrednią publikacją TikTok każe zapytać, jakie widoczności wolno ustawić.
    const tworca = await zapytanie(`${TIKTOK}/post/publish/creator_info/query/`, { method: 'POST', headers: naglowki, json: {} });
    const opcje = tworca?.data?.privacy_level_options || [];
    const privacy_level = opcje.includes('PUBLIC_TO_EVERYONE') ? 'PUBLIC_TO_EVERYONE' : (opcje[0] || 'SELF_ONLY');
    init = await zapytanie(`${TIKTOK}/post/publish/video/init/`, {
      method: 'POST',
      headers: naglowki,
      json: { post_info: { title: zlozOpis(post).slice(0, 2200), privacy_level }, source_info },
    });
  } else {
    init = await zapytanie(`${TIKTOK}/post/publish/inbox/video/init/`, { method: 'POST', headers: naglowki, json: { source_info } });
  }
  const { publish_id: publishId, upload_url: uploadUrl } = init.data || {};
  if (!uploadUrl) throw new Error('TikTok nie zwrócił adresu wysyłki.');

  const fd = await fs.promises.open(sciezka, 'r');
  try {
    for (let i = 0; i < liczba; i += 1) {
      const start = i * chunkSize;
      const koniecBajtu = i === liczba - 1 ? rozmiar - 1 : start + chunkSize - 1;
      const dlugosc = koniecBajtu - start + 1;
      const bufor = Buffer.alloc(dlugosc);
      await fd.read(bufor, 0, dlugosc, start);
      const res = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': post.mime === 'video/quicktime' ? 'video/quicktime' : 'video/mp4',
          'Content-Length': String(dlugosc),
          'Content-Range': `bytes ${start}-${koniecBajtu}/${rozmiar}`,
        },
        body: bufor,
        signal: AbortSignal.timeout(300000),
      });
      if (!res.ok && res.status !== 206) throw new Error(`TikTok odrzucił wysyłkę pliku (HTTP ${res.status}).`);
    }
  } finally {
    await fd.close();
  }

  // Sprawdzamy, czy TikTok przyjął plik. Pełne przetwarzanie może potrwać dłużej — nie czekamy na nie w nieskończoność.
  let stan = 'PROCESSING_UPLOAD';
  for (let i = 0; i < 10; i += 1) {
    await czekaj(5000);
    const s = await zapytanie(`${TIKTOK}/post/publish/status/fetch/`, { method: 'POST', headers: naglowki, json: { publish_id: publishId } });
    stan = s?.data?.status || stan;
    if (stan === 'FAILED') throw new Error(`TikTok odrzucił film: ${s?.data?.fail_reason || 'bez podanej przyczyny'}`);
    if (['SEND_TO_USER_INBOX', 'PUBLISH_COMPLETE'].includes(stan)) break;
  }
  return {
    id: publishId,
    link: null,
    uwaga: tryb === 'inbox'
      ? 'Film czeka w aplikacji TikTok (powiadomienie w skrzynce). Wklej opis i kliknij „Opublikuj”.'
      : stan === 'PUBLISH_COMPLETE' ? null : 'TikTok jeszcze przetwarza film — pojawi się na profilu za chwilę.',
  };
}

/* ------------------------------- pliki i posty ------------------------------- */

const adresPliku = (plik) => `${config.publicUrl}/media/socjale/${plik}`;
const NAZWA_PLIKU = /^[a-f0-9]{32}\.(jpe?g|png|mp4|mov|webp)$/i;

function sciezkaPublicznegoPliku(nazwa) {
  if (!NAZWA_PLIKU.test(String(nazwa || ''))) return null;
  const p = path.join(KATALOG, nazwa);
  return fs.existsSync(p) ? p : null;
}

function wierszNaPost(w) {
  if (!w) return null;
  const parsuj = (t, d) => { try { return JSON.parse(t || '') ?? d; } catch { return d; } };
  return { ...w, kanaly: parsuj(w.kanaly, []), wyniki: parsuj(w.wyniki, {}), adres: w.plik ? adresPliku(w.plik) : null, opisPelny: zlozOpis(w) };
}

function status() {
  const u = ustawienia();
  const meta = czytajJson('socjale_meta');
  const strony = czytajJson('socjale_meta_strony', []) || [];
  const tt = czytajJson('socjale_tiktok');
  return {
    meta: {
      skonfigurowane: Boolean(u.metaAppId && u.metaAppSecret),
      polaczone: Boolean(meta?.pageToken),
      strona: meta?.pageName || null,
      instagram: meta?.igUsername || null,
      maInstagram: Boolean(meta?.igId),
      doWyboru: strony.map((s) => ({ id: s.id, name: s.name, instagram: s.igUsername })),
      redirect: u.metaRedirect,
    },
    tiktok: {
      skonfigurowane: Boolean(u.tiktokKey && u.tiktokSecret),
      polaczone: Boolean(tt?.accessToken),
      nazwa: tt?.nazwa || null,
      tryb: tt?.tryb || 'inbox',
      wygaslo: Boolean(tt?.accessToken && tt.odswiezenieWygasa < Date.now()),
      redirect: u.tiktokRedirect,
    },
  };
}

/* ------------------------------- publikacja ------------------------------- */

async function publikujKanal(kanal, post) {
  const meta = czytajJson('socjale_meta');
  if (kanal === 'facebook') return publikujFacebook(post, meta);
  if (kanal === 'instagram') return publikujInstagram(post, meta);
  if (kanal === 'tiktok') return publikujTikTok(post);
  throw new Error(`Nieznany kanał: ${kanal}`);
}

/** Publikuje jeden post — tylko kanały, które jeszcze nie przeszły. */
async function publikujPost(id) {
  const { db } = baza();
  // Zajęcie posta jednym UPDATE — dwa tiki naraz nie opublikują go dwa razy.
  const zajety = db.prepare(`UPDATE social_posts SET status = 'w_trakcie', updated_at = ?
    WHERE id = ? AND status = 'zaplanowany'`).run(new Date().toISOString(), id);
  if (!zajety.changes) return null;
  const post = wierszNaPost(db.prepare('SELECT * FROM social_posts WHERE id = ?').get(id));
  const wyniki = { ...post.wyniki };
  for (const kanal of post.kanaly) {
    if (wyniki[kanal]?.ok) continue;
    try {
      const r = await publikujKanal(kanal, post);
      wyniki[kanal] = { ok: true, ...r, ts: new Date().toISOString() };
    } catch (err) {
      wyniki[kanal] = { ok: false, blad: err.message, ts: new Date().toISOString() };
    }
    // Zapis po każdym kanale — restart w połowie nie zgubi tego, co już poszło.
    db.prepare('UPDATE social_posts SET wyniki = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(wyniki), new Date().toISOString(), id);
  }
  const stan = statusZWynikow(post.kanaly, wyniki);
  db.prepare('UPDATE social_posts SET status = ?, opublikowano = ?, updated_at = ? WHERE id = ?')
    .run(stan, stan === 'blad' ? null : new Date().toISOString(), new Date().toISOString(), id);
  return { id, status: stan, wyniki };
}

let trwa = false;
/** Co minutę: posty, których czas minął. Jeden tik naraz. */
async function tik() {
  if (trwa) return { pominieto: true };
  trwa = true;
  try {
    const { db } = baza();
    const teraz = new Date().toISOString();
    // Post przerwany restartem: nie wysyłamy go drugi raz w ciemno — oznaczamy do sprawdzenia.
    const granica = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    for (const w of db.prepare("SELECT * FROM social_posts WHERE status = 'w_trakcie' AND updated_at < ?").all(granica)) {
      const p = wierszNaPost(w);
      for (const k of p.kanaly) {
        if (!p.wyniki[k]) p.wyniki[k] = { ok: false, blad: 'Publikacja przerwana (restart serwera). Sprawdź kanał i w razie potrzeby kliknij „Ponów”.', ts: teraz };
      }
      db.prepare('UPDATE social_posts SET status = ?, wyniki = ?, updated_at = ? WHERE id = ?')
        .run(statusZWynikow(p.kanaly, p.wyniki), JSON.stringify(p.wyniki), teraz, p.id);
    }
    const doZrobienia = db.prepare("SELECT id FROM social_posts WHERE status = 'zaplanowany' AND zaplanowano <= ? ORDER BY zaplanowano LIMIT 5").all(teraz);
    const wyniki = [];
    for (const { id } of doZrobienia) wyniki.push(await publikujPost(id));
    return { opublikowano: wyniki.filter(Boolean).length };
  } finally {
    trwa = false;
  }
}

/** Pliki opublikowanych postów po 14 dniach znikają z dysku — wpis i linki zostają. */
function sprzataj() {
  const { db } = baza();
  const granica = new Date(Date.now() - 14 * 86400000).toISOString();
  const stare = db.prepare("SELECT id, plik FROM social_posts WHERE plik IS NOT NULL AND status IN ('opublikowany','czesciowo') AND opublikowano < ?").all(granica);
  for (const s of stare) {
    try { fs.unlinkSync(path.join(KATALOG, s.plik)); } catch { /* już nie ma */ }
    db.prepare('UPDATE social_posts SET plik = NULL WHERE id = ?').run(s.id);
  }
  return { usunieto: stare.length };
}

module.exports = {
  KANALY, NAZWY, KATALOG, META_SCOPES, TIKTOK_SCOPES,
  normalizujHashtagi, zlozOpis, sprawdzPost, kawalkiTikTok, statusZWynikow, rodzajPliku,
  metaAuthUrl, metaCallback, metaWybierz, metaOdlacz,
  tiktokAuthUrl, tiktokCallback, tiktokTryb, tiktokOdlacz,
  status, wierszNaPost, sciezkaPublicznegoPliku, adresPliku,
  publikujPost, tik, sprzataj,
};
