'use strict';
/**
 * Powiadomienia push na telefon (Web Push, działa też na iPhonie z panelem
 * dodanym do ekranu początkowego, iOS 16.4+).
 *
 * Klucze VAPID: z VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY albo — gdy ich nie ma —
 * losowane raz i trzymane w bazie, tak jak klucz sesji. Zmiana kluczy unieważnia
 * zapisane subskrypcje, więc baza musi leżeć na trwałym dysku (u nas leży).
 */
const webpush = require('web-push');
const { db, getSetting, setSetting } = require('../db');

let gotowe = false;

function klucze() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  }
  let pub = getSetting('vapid_public');
  let priv = getSetting('vapid_private');
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    pub = k.publicKey; priv = k.privateKey;
    setSetting('vapid_public', pub);
    setSetting('vapid_private', priv);
  }
  return { publicKey: pub, privateKey: priv };
}

function konfiguruj() {
  if (gotowe) return;
  const k = klucze();
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://21project.pl', k.publicKey, k.privateKey);
  gotowe = true;
}

const kluczPubliczny = () => klucze().publicKey;

function zapiszSubskrypcje(sub, userAgent) {
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) throw new Error('Niepełna subskrypcja.');
  if (!/^https:\/\//.test(sub.endpoint)) throw new Error('Nieprawidłowy adres subskrypcji.');
  db.prepare(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at, user_agent)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent`)
    .run(sub.endpoint, sub.keys.p256dh, sub.keys.auth, new Date().toISOString(), String(userAgent || '').slice(0, 300));
}

const usunSubskrypcje = (endpoint) => db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint).changes;
const liczbaSubskrypcji = () => db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n;

/**
 * Wysyła powiadomienie na wszystkie zapisane urządzenia.
 * `{ tytul, tresc, url, tag }` — url to adres w panelu (np. /admin/#/plan).
 */
async function wyslij({ tytul, tresc, url = '/admin/#/plan', tag }) {
  konfiguruj();
  const subs = db.prepare('SELECT * FROM push_subscriptions').all();
  const payload = JSON.stringify({ title: tytul, body: tresc || '', url, tag: tag || undefined });
  let ok = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
        { TTL: 6 * 3600, urgency: 'high' });
      db.prepare('UPDATE push_subscriptions SET last_ok = ? WHERE endpoint = ?').run(new Date().toISOString(), s.endpoint);
      ok += 1;
    } catch (err) {
      // 404/410: urządzenie wypisało się albo usunięto aplikację — subskrypcja już nie wróci.
      if (err.statusCode === 404 || err.statusCode === 410) usunSubskrypcje(s.endpoint);
      else console.error('[push]', err.statusCode || '', err.body || err.message);
    }
  }
  return { wyslano: ok, urzadzen: subs.length };
}

/** Wysyła tylko raz dla danego klucza (np. „plan:12:15”). Zwraca true, gdy poszło teraz. */
async function wyslijRaz(klucz, wiadomosc) {
  const juz = db.prepare('SELECT 1 FROM push_sent WHERE key = ?').get(klucz);
  if (juz) return false;
  // Najpierw znacznik, potem wysyłka — dwa nakładające się przebiegi nie wyślą podwójnie.
  db.prepare('INSERT OR IGNORE INTO push_sent (key, sent_at) VALUES (?, ?)').run(klucz, new Date().toISOString());
  await wyslij(wiadomosc);
  return true;
}

const oznaczWyslane = (klucz) =>
  db.prepare('INSERT OR IGNORE INTO push_sent (key, sent_at) VALUES (?, ?)').run(klucz, new Date().toISOString());

/** Znaczniki starsze niż 60 dni nie są już potrzebne. */
const sprzataj = () => db.prepare("DELETE FROM push_sent WHERE sent_at < datetime('now', '-60 days')").run().changes;

module.exports = {
  kluczPubliczny, zapiszSubskrypcje, usunSubskrypcje, liczbaSubskrypcji,
  wyslij, wyslijRaz, oznaczWyslane, sprzataj,
};
