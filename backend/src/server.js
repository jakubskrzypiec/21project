'use strict';
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const cron = require('node-cron');

const { config, assertProductionSecrets } = require('./config');
const { init, logAction, ensureJwtSecret, odnotujStart } = require('./db');
const { requireAdmin, ipAllowlist, clientIp } = require('./middleware/auth');
const google = require('./services/google');
const outreach = require('./services/outreach');

init();
config.jwt.secret = ensureJwtSecret(config.jwt.secret);
const dysk = odnotujStart();
try {
  assertProductionSecrets();
} catch (err) {
  // Brak ustawień to najczęstszy problem przy pierwszym wdrożeniu —
  // ma być widać, czego brakuje, a nie ślad po stosie wywołań.
  console.error(`\n${err.message}\n\nWzór ustawień znajdziesz w pliku .env.example.\n`);
  process.exit(1);
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
// Poprawki klienta z rysunkami bywają większe niż zwykły formularz.
app.use('/projekt', express.json({ limit: '6mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '256kb' }));
app.use(cookieParser());

/* Nagłówki bezpieczeństwa — panel nie ma być indeksowany ani osadzany w ramce. */
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  // Odpowiedzi API to zawsze bieżący stan panelu. Bez tego przeglądarka potrafi
  // pokazać zapamiętaną odpowiedź sprzed zmiany ustawień i wygląda to na awarię.
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});

/* CORS wyłącznie dla publicznych końcówek wywoływanych ze strony. */
const PUBLIC_CORS = ['/api/track', '/api/contact', '/api/booking', '/t.js'];
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && PUBLIC_CORS.some((p) => req.path.startsWith(p)) && config.allowedOrigins.includes(origin)) {
    res.set({
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      // navigator.sendBeacon zawsze wysyła żądanie w trybie "include", więc bez tego
      // nagłówka przeglądarka odrzuca każdą odsłonę. Te końcówki i tak nie czytają
      // ciasteczka sesji — ono ma SameSite=lax i nie wychodzi poza panel.
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    });
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

/* ------------------------------- publiczne ------------------------------- */
app.get('/health', (_req, res) => res.json({ ok: true, uptime: Math.round(process.uptime()) }));
app.use('/', require('./routes/public.routes'));
app.use('/api', require('./routes/analytics.routes'));   // POST /api/track
app.use('/api/auth', require('./routes/auth.routes'));

/* --------------------------- OAuth Google (admin) ------------------------- */
const oauthStates = new Map();

app.get('/api/google/connect', ipAllowlist, requireAdmin, (req, res) => {
  if (!google.isConfigured()) {
    return res.status(409).json({ error: 'Uzupełnij GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI w .env.' });
  }
  const state = require('crypto').randomBytes(16).toString('hex');
  oauthStates.set(state, Date.now() + 10 * 60 * 1000);
  res.json({ url: google.authUrl(state) });
});

app.get('/api/google/callback', ipAllowlist, requireAdmin, async (req, res) => {
  const { code, state, error } = req.query;
  if (error) return res.redirect('/admin#/ustawienia?google=blad');
  const exp = oauthStates.get(state);
  oauthStates.delete(state);
  if (!exp || exp < Date.now()) return res.status(400).send('Sesja autoryzacji wygasła — spróbuj jeszcze raz.');
  try {
    const { email } = await google.exchangeCode(String(code));
    logAction('google.connected', clientIp(req), { email });
    res.redirect('/admin#/ustawienia?google=ok');
  } catch (err) {
    res.status(400).send(`Nie udało się połączyć konta Google: ${err.message}`);
  }
});

/* ---------------------- Socjale: logowanie i pliki ---------------------- */
const socjale = require('./services/socjale');

// Facebook i TikTok wracają tu po zalogowaniu. Tak jak przy Google — tylko z sesją panelu.
app.get('/api/socjale/:dostawca/callback', ipAllowlist, requireAdmin, async (req, res) => {
  const { dostawca } = req.params;
  if (!['meta', 'tiktok'].includes(dostawca)) return res.status(404).send('Nie ma takiego adresu.');
  const { code, state, error, error_description: opis } = req.query;
  if (error) return res.redirect(`/admin#/socjale?polaczenie=blad&powod=${encodeURIComponent(String(opis || error).slice(0, 200))}`);
  try {
    if (dostawca === 'meta') await socjale.metaCallback(String(code || ''), String(state || ''));
    else await socjale.tiktokCallback(String(code || ''), String(state || ''));
    logAction(`socjale.${dostawca}.connected`, clientIp(req));
    res.redirect(`/admin#/socjale?polaczenie=ok&kanal=${dostawca}`);
  } catch (err) {
    res.redirect(`/admin#/socjale?polaczenie=blad&powod=${encodeURIComponent(err.message.slice(0, 200))}`);
  }
});

// Pliki postów muszą być publiczne: Facebook i Instagram pobierają je z tego adresu.
// Nazwy są losowe (128 bitów), więc nie da się ich zgadnąć ani wylistować.
app.get('/media/socjale/:nazwa', (req, res) => {
  const p = socjale.sciezkaPublicznegoPliku(req.params.nazwa);
  if (!p) return res.status(404).end();
  res.set({ 'Cache-Control': 'public, max-age=86400', 'X-Robots-Tag': 'noindex' });
  res.sendFile(p);
});

/* ------------------------------- panel ---------------------------------- */
/*
 * Panel to jeden plik JavaScript pod stałym adresem, więc po wdrożeniu przeglądarka
 * potrafi pokazywać starą wersję i wygląda to, jakby zmiany nie doszły. `no-cache`
 * nie wyłącza pamięci podręcznej — wymusza tylko pytanie serwera, czy plik się zmienił.
 */
app.use('/admin', (_req, res, next) => {
  res.set('Cache-Control', 'no-cache');
  next();
});

app.get('/admin/login', ipAllowlist, (_req, res) =>
  res.sendFile(path.join(__dirname, '..', 'public', 'admin', 'login.html')));

app.use('/admin/assets', ipAllowlist, express.static(path.join(__dirname, '..', 'public', 'admin', 'assets')));

app.use('/api/admin', ipAllowlist, requireAdmin);
app.use('/api/admin/dashboard', require('./routes/dashboard.routes'));
app.use('/api/admin/leads', require('./routes/leads.routes'));
app.use('/api/admin/projects', require('./routes/projects.routes'));
app.use('/api/admin/mail', require('./routes/mail.routes'));
app.use('/api/admin/calendar', require('./routes/calendar.routes'));
app.use('/api/admin/outreach', require('./routes/outreach.routes'));
app.use('/api/admin/board', require('./routes/board.routes'));
app.use('/api/admin/quotes', require('./routes/quotes.routes').router);
app.use('/api/admin/briefs', require('./routes/briefs.routes'));
app.use('/api/admin/agents', require('./routes/agents.routes'));
app.use('/api/admin/kampania', require('./routes/campaign.routes'));
app.use('/api/admin/plan', require('./routes/plan.routes'));
app.use('/api/admin/socjale', require('./routes/socjale.routes'));

/*
 * Sam szkielet panelu (znaczniki, nawigacja, style) nie zawiera żadnych danych —
 * wszystko wypełnia się dopiero wywołaniami /api/admin, a te wymagają zalogowania.
 * Trzymanie szkieletu za ciasteczkiem miało jeden skutek uboczny: gdy ciasteczko
 * przepadło, przeglądarka nie dostawała nawet skryptu, więc zapasowy tor sesji
 * (nagłówek Authorization) nie miał jak zadziałać i zostawało wylogowanie.
 */
app.use('/admin', ipAllowlist, express.static(path.join(__dirname, '..', 'public', 'admin')));
app.get('/admin{/*splat}', ipAllowlist, (_req, res) =>
  res.sendFile(path.join(__dirname, '..', 'public', 'admin', 'index.html')));

app.use((req, res) => res.status(404).json({ error: 'Nie ma takiego adresu.', path: req.path }));

app.use((err, _req, res, _next) => {
  console.error('[błąd]', err);
  res.status(500).json({ error: config.env === 'production' ? 'Błąd serwera.' : err.message });
});

/* ----------------------------- harmonogram ------------------------------ */
function schedule() {
  // Kolejka wysyłki — co 15 minut, ale sama sprawdza tryb, okno godzinowe i limity.
  cron.schedule('*/15 * * * *', async () => {
    try {
      const r = await outreach.processQueue();
      if (r.sent) console.log(`[kolejka] wysłano ${r.sent} wiadomości`);
    } catch (err) { console.error('[kolejka]', err.message); }
  }, { timezone: config.outreach.timezone });

  // Sprzątanie statystyk starszych niż 24 miesiące — okres zadeklarowany
  // w polityce prywatności. Raz na dobę, w nocy.
  cron.schedule('30 3 * * *', () => {
    try {
      const r = require('./services/analytics').purgeOld(730);
      if (r.views || r.events) {
        console.log(`[sprzątanie] usunięto ${r.views} odsłon i ${r.events} zdarzeń sprzed ${r.cutoff}`);
      }
    } catch (err) { console.error('[sprzątanie]', err.message); }
  }, { timezone: config.outreach.timezone });

  // Agenci AI (Handlowiec) mają własny harmonogram w osobnym procesie — patrz
  // src/agentRunner.js. Dzięki temu nawet zawieszony agent nie zatrzyma panelu.
  require('./services/agents/runner').start();

  // Powiadomienia na telefon (plan dnia). Każde zadanie osobno — błąd jednego nie blokuje reszty.
  const przyp = require('./services/przypomnienia');
  const tz = { timezone: config.outreach.timezone };
  const bezpiecznie = (nazwa, fn) => async () => {
    try { await fn(); } catch (err) { console.error(`[${nazwa}]`, err.message); }
  };
  cron.schedule('* * * * *', bezpiecznie('przypomnienia', () => przyp.tikPrzypomnien()), tz);
  cron.schedule('*/2 * * * *', bezpiecznie('nowe leady', () => przyp.tikLeadowZeStrony()), tz);
  cron.schedule('*/5 * * * *', bezpiecznie('leady meta', () => przyp.tikLeadowMeta()), tz);
  cron.schedule('0 8 * * *', bezpiecznie('plan na dziś', () => przyp.tikPoranny()), tz);
  cron.schedule('0 9 * * *', bezpiecznie('terminy projektów', () => przyp.tikTerminow()), tz);
  cron.schedule('15 3 * * *', bezpiecznie('sprzątanie push', () => require('./services/push').sprzataj()), tz);

  // Socjale: zaplanowane posty co minutę, stare pliki z dysku raz na dobę.
  cron.schedule('* * * * *', bezpiecznie('socjale', () => socjale.tik()), tz);
  cron.schedule('45 3 * * *', bezpiecznie('socjale sprzątanie', () => socjale.sprzataj()), tz);

  // Odpowiedzi od leadów — dwa razy dziennie.
  cron.schedule('0 8,16 * * *', async () => {
    try {
      const r = await outreach.syncReplies();
      if (r.replied) console.log(`[odpowiedzi] ${r.replied} leadów odpisało`);
    } catch (err) { console.error('[odpowiedzi]', err.message); }
  }, { timezone: config.outreach.timezone });
}

/**
 * Strażnik: osobny wątek co kilka sekund sprawdza, czy główny wątek żyje. Jeśli od minuty
 * nie odpowiada, zabija proces, a Railway uruchamia go od nowa — zamiast wisieć godzinami.
 */
function watchdog() {
  const { Worker } = require('node:worker_threads');
  const beat = new Int32Array(new SharedArrayBuffer(4));
  setInterval(() => Atomics.store(beat, 0, Math.floor(Date.now() / 1000) % 2_000_000_000), 1000).unref();
  Atomics.store(beat, 0, Math.floor(Date.now() / 1000) % 2_000_000_000);
  const w = new Worker(`
    const { workerData } = require('node:worker_threads');
    const beat = workerData;
    setInterval(() => {
      const age = Math.floor(Date.now() / 1000) % 2_000_000_000 - Atomics.load(beat, 0);
      if (age > 60) {
        require('fs').writeSync(2, '[strażnik] serwer nie odpowiada od ' + age + ' s — restart\\n');
        process.kill(process.pid, 'SIGKILL');
      }
    }, 5000);
  `, { eval: true, workerData: beat });
  w.unref();
}

if (require.main === module) {
  watchdog();
  schedule();
  app.listen(config.port, () => {
    console.log(`21project panel → ${config.publicUrl} (port ${config.port}, tryb ${config.env})`);
    console.log(`   panel:  ${config.publicUrl}/admin`);
    console.log(`   licznik: ${config.publicUrl}/t.js`);
    if (!google.status().connected) console.log('   uwaga: konto Google nie jest połączone (Ustawienia → Połącz Google)');
    console.log(`   dysk: ${dysk.liczbaStartow}. uruchomienie, baza od ${dysk.pierwszyStart}`);
    if (dysk.liczbaStartow === 1 && !process.env.JWT_SECRET) {
      console.log('   uwaga: baza jest pusta przy starcie i JWT_SECRET nie jest ustawiony.');
      console.log('          Jeśli powtarza się to po każdym wdrożeniu, katalog DATA_DIR nie jest');
      console.log('          trwałym dyskiem — panel będzie wylogowywał i rozłączał konto Google.');
    }
  });
}

module.exports = app;
