'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { config } = require('./config');

fs.mkdirSync(config.dataDir, { recursive: true });
const db = new Database(path.join(config.dataDir, 'panel.sqlite'));
db.pragma('journal_mode = WAL');
// Panel i proces agentów piszą do tej samej bazy — przy zderzeniu chwilę czekamy zamiast błędu.
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- ANALITYKA ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pageviews (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ts           TEXT NOT NULL,
  day          TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  session_id   TEXT NOT NULL,
  path         TEXT NOT NULL,
  title        TEXT,
  referrer     TEXT,
  referrer_host TEXT,
  utm_source   TEXT,
  utm_medium   TEXT,
  utm_campaign TEXT,
  device       TEXT,
  browser      TEXT,
  os           TEXT,
  screen_w     INTEGER,
  country      TEXT,
  duration_ms  INTEGER DEFAULT 0,
  scroll_pct   INTEGER DEFAULT 0,
  is_entry     INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_pv_day ON pageviews(day);
CREATE INDEX IF NOT EXISTS idx_pv_session ON pageviews(session_id);
CREATE INDEX IF NOT EXISTS idx_pv_path ON pageviews(path);

CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         TEXT NOT NULL,
  day        TEXT NOT NULL,
  session_id TEXT,
  visitor_hash TEXT,
  name       TEXT NOT NULL,
  path       TEXT,
  value      REAL,
  meta       TEXT
);
CREATE INDEX IF NOT EXISTS idx_ev_day ON events(day);
CREATE INDEX IF NOT EXISTS idx_ev_name ON events(name);

-- LEADY I KLIENCI ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS leads (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  source       TEXT NOT NULL DEFAULT 'manual',   -- form | manual | crawler | import
  status       TEXT NOT NULL DEFAULT 'new',      -- new | contacted | replied | meeting | won | lost | rejected
  name         TEXT,
  company      TEXT,
  email        TEXT,
  phone        TEXT,
  website      TEXT,
  domain       TEXT,
  city         TEXT,
  industry     TEXT,
  message      TEXT,
  notes        TEXT,
  tags         TEXT,
  score        INTEGER DEFAULT 0,
  audit        TEXT,                              -- JSON: wynik analizy strony
  unsubscribed INTEGER NOT NULL DEFAULT 0,
  unsub_token  TEXT,
  last_contacted_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_domain ON leads(domain) WHERE domain IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);

CREATE TABLE IF NOT EXISTS suppression (
  value      TEXT PRIMARY KEY,   -- e-mail albo domena, lowercase
  reason     TEXT,
  created_at TEXT NOT NULL
);

-- OUTREACH ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS templates (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS outreach (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id      INTEGER REFERENCES leads(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft',   -- draft | queued | sent | failed | skipped
  to_email     TEXT NOT NULL,
  subject      TEXT NOT NULL,
  body         TEXT NOT NULL,
  generated_by TEXT,                             -- template:<id> | ai | manual
  scheduled_at TEXT,
  sent_at      TEXT,
  gmail_id     TEXT,
  gmail_thread_id TEXT,
  error        TEXT
);
CREATE INDEX IF NOT EXISTS idx_outreach_status ON outreach(status);

-- PROJEKTY ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS projects (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  name        TEXT NOT NULL,
  client      TEXT,
  lead_id     INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  status      TEXT NOT NULL DEFAULT 'brief',   -- brief | projekt | wdrozenie | testy | live | wstrzymany
  budget      REAL,
  paid        REAL DEFAULT 0,
  currency    TEXT DEFAULT 'PLN',
  deadline    TEXT,
  url         TEXT,
  repo        TEXT,
  description TEXT,
  color       TEXT
);

CREATE TABLE IF NOT EXISTS project_tasks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  done       INTEGER NOT NULL DEFAULT 0,
  due_date   TEXT,
  position   INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- SPOTKANIA ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS meetings (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at      TEXT NOT NULL,
  title           TEXT NOT NULL,
  starts_at       TEXT NOT NULL,
  ends_at         TEXT NOT NULL,
  location        TEXT,
  notes           TEXT,
  attendee_email  TEXT,
  lead_id         INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  project_id      INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  google_event_id TEXT,
  status          TEXT NOT NULL DEFAULT 'planned' -- planned | done | cancelled
);
CREATE INDEX IF NOT EXISTS idx_meetings_start ON meetings(starts_at);

-- NOTATNIK (TABLICA) -------------------------------------------------------
CREATE TABLE IF NOT EXISTS notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  title      TEXT,
  body       TEXT,
  color      TEXT DEFAULT 'zolta',     -- zolta | biala | zielona | rozowa | niebieska
  pinned     INTEGER NOT NULL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'do-zrobienia',  -- patrz STATUSY w board.routes.js
  done       INTEGER NOT NULL DEFAULT 0,            -- trzymane zgodnie ze statusem
  due_date   TEXT,
  position   INTEGER DEFAULT 0,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  source     TEXT,          -- 'reczna' | 'poczta'
  source_ref TEXT,          -- identyfikator wątku Gmaila, chroni przed duplikatami
  links      TEXT           -- JSON: {gmail, website, facebook, instagram, linkedin}
);
CREATE INDEX IF NOT EXISTS idx_notes_pinned ON notes(pinned, position);

-- PLIKI --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS files (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at    TEXT NOT NULL,
  folder        TEXT NOT NULL DEFAULT 'Ogólne',
  original_name TEXT NOT NULL,
  stored_name   TEXT NOT NULL,
  mime          TEXT,
  size          INTEGER,
  note_id       INTEGER REFERENCES notes(id) ON DELETE SET NULL,
  project_id    INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  lead_id       INTEGER REFERENCES leads(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_files_folder ON files(folder);

-- INTEGRACJE / AUDYT ------------------------------------------------------
CREATE TABLE IF NOT EXISTS oauth_tokens (
  provider      TEXT PRIMARY KEY,
  account_email TEXT,
  access_token  TEXT,
  refresh_token TEXT,
  scope         TEXT,
  expiry_date   INTEGER,
  updated_at    TEXT
);

CREATE TABLE IF NOT EXISTS wyceny (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT NOT NULL,
  lead_id     INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  token       TEXT NOT NULL UNIQUE,          -- losowy klucz w adresie; wycena nie jest do zgadnięcia
  klient      TEXT,
  firma       TEXT,
  pozycje     TEXT NOT NULL,                 -- JSON: [{nazwa, opis, cena}]
  suma        REAL NOT NULL DEFAULT 0,
  waluta      TEXT NOT NULL DEFAULT 'PLN',
  termin      TEXT,                          -- proponowany termin realizacji, tekstem
  wazna_do    TEXT,
  notatka     TEXT,
  status      TEXT NOT NULL DEFAULT 'robocza', -- robocza | wyslana | otwarta | przyjeta | odrzucona
  otwarta_at  TEXT,
  otwarcia    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS briefy (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at    TEXT NOT NULL,
  token         TEXT NOT NULL UNIQUE,      -- losowy klucz w adresie; brief nie jest do zgadnięcia
  etykieta      TEXT,                      -- Twoja nazwa robocza, zanim klient poda swoją
  lead_id       INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'wyslany',  -- wyslany | otwarty | wypelniony
  odpowiedzi    TEXT,                      -- JSON: { id_pola: wartosc }
  firma         TEXT,                      -- wyciągnięte z odpowiedzi, żeby nie parsować przy listowaniu
  email         TEXT,
  otwarcia      INTEGER NOT NULL DEFAULT 0,
  otwarty_at    TEXT,
  wypelniony_at TEXT,
  przeczytany   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS audit_log (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  ts     TEXT NOT NULL,
  action TEXT NOT NULL,
  ip     TEXT,
  meta   TEXT
);

-- Strona projektu dla klienta: rundy zrzutów strony, zrzuty sekcji i poprawki klienta.
CREATE TABLE IF NOT EXISTS review_rounds (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  no         INTEGER NOT NULL,             -- runda 1, 2, 3… w obrębie projektu
  url        TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'robie', -- robie | gotowe | blad
  error      TEXT
);
CREATE TABLE IF NOT EXISTS review_shots (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER NOT NULL REFERENCES review_rounds(id) ON DELETE CASCADE,
  device   TEXT NOT NULL,                  -- komputer | telefon
  idx      INTEGER NOT NULL,
  label    TEXT,
  file     TEXT NOT NULL,
  width    INTEGER NOT NULL,
  height   INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS review_feedback (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id      INTEGER NOT NULL REFERENCES review_rounds(id) ON DELETE CASCADE,
  shot_id       INTEGER REFERENCES review_shots(id) ON DELETE CASCADE,  -- NULL = uwaga ogólna
  submission    TEXT NOT NULL,             -- jedno „Wyślij poprawki” = jedna paczka
  created_at    TEXT NOT NULL,
  text          TEXT,
  drawing       TEXT,                      -- JSON: kreski w pikselach zrzutu
  status        TEXT NOT NULL DEFAULT 'nowa'  -- nowa | poprawione
);
CREATE INDEX IF NOT EXISTS idx_review_rounds_project ON review_rounds(project_id);
CREATE INDEX IF NOT EXISTS idx_review_feedback_round ON review_feedback(round_id);
`;

/**
 * Dokłada to, czego nie było we wcześniejszych wersjach bazy.
 *
 * Kolejność ma znaczenie: indeksy na nowych kolumnach muszą powstać PO nich,
 * więc nie mogą siedzieć w schemacie — ten wykonuje się wcześniej i na starej
 * bazie wywracał start panelu na nieistniejącej kolumnie.
 *
 * Każdy krok idzie osobno i nie przerywa pozostałych. Panel, który nie wstaje,
 * jest gorszy niż panel bez jednego indeksu — a problem zostaje w logach.
 */
function migrate() {
  const krok = (opis, fn) => {
    try { fn(); } catch (err) { console.error(`[migracja] ${opis}: ${err.message}`); }
  };

  // Opinie klientów: panel ma pamiętać, kogo już poprosiłeś, żeby nie prosić dwa razy
  // i nie zapomnieć o nikim. To jedyna rzecz, która realnie rusza lokalny pakiet Google.
  const kolProjekty = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
  for (const [name, ddl] of [
    ['opinia_status', "TEXT NOT NULL DEFAULT 'brak'"],   // brak | poproszona | otrzymana | odmowa
    ['opinia_data', 'TEXT'],
    ['opinia_tresc', 'TEXT'],
    ['share_token', 'TEXT'],          // link dla klienta: /projekt/<token>
    ['share_on', 'INTEGER NOT NULL DEFAULT 0'],
    ['client_note', 'TEXT'],          // krótka notka od Ciebie na stronie klienta
  ]) {
    if (!kolProjekty.includes(name)) {
      krok(`projects.${name}`, () => db.exec(`ALTER TABLE projects ADD COLUMN ${name} ${ddl}`));
    }
  }

  // Martwy token Google wygląda w bazie identycznie jak żywy — dopóki nie spróbujesz
  // go użyć. Bez tego panel pisał „Połączone jako…" obok komunikatu o wygaśnięciu.
  const kolTokeny = db.prepare('PRAGMA table_info(oauth_tokens)').all().map((c) => c.name);
  if (!kolTokeny.includes('martwy_od')) {
    krok('oauth_tokens.martwy_od', () => db.exec('ALTER TABLE oauth_tokens ADD COLUMN martwy_od TEXT'));
  }

  const kolumny = db.prepare('PRAGMA table_info(notes)').all().map((c) => c.name);
  for (const [name, ddl] of [
    ['source', 'TEXT'], ['source_ref', 'TEXT'], ['links', 'TEXT'],
    ['contact_emails', 'TEXT'], ['mail_summary', 'TEXT'],
    ['status', "TEXT NOT NULL DEFAULT 'do-zrobienia'"],
  ]) {
    if (!kolumny.includes(name)) {
      krok(`notes.${name}`, () => db.exec(`ALTER TABLE notes ADD COLUMN ${name} ${ddl}`));
    }
  }

  // Kartki sprzed statusów: odhaczone stają się zrobione, reszta czeka do zrobienia.
  if (!kolumny.includes('status')) {
    krok('statusy kartek', () => db.exec(
      "UPDATE notes SET status = CASE WHEN done = 1 THEN 'zrobione' ELSE 'do-zrobienia' END"
    ));
  }

  // Agenci AI. Wspólna podstawa dla wszystkich agentów: dziennik, zużycie tokenów,
  // wersje strategii i odpowiedzi od firm. Handlowiec jest pierwszy, następni
  // korzystają z tych samych tabel.
  krok('tabele agentów', () => db.exec(`
    CREATE TABLE IF NOT EXISTS agent_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, agent TEXT NOT NULL,
      kind TEXT NOT NULL, message TEXT NOT NULL, meta TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_agent_log ON agent_log(agent, ts);
    CREATE TABLE IF NOT EXISTS agent_usage (
      day TEXT NOT NULL, agent TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0,
      input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, agent)
    );
    CREATE TABLE IF NOT EXISTS agent_playbooks (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, agent TEXT NOT NULL,
      source TEXT NOT NULL, content TEXT NOT NULL, summary TEXT, stats TEXT,
      active INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS agent_replies (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL,
      outreach_id INTEGER REFERENCES outreach(id) ON DELETE SET NULL,
      lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
      thread_id TEXT NOT NULL, gmail_message_id TEXT UNIQUE, from_addr TEXT,
      received_at TEXT, snippet TEXT, category TEXT, summary TEXT,
      draft_body TEXT, gmail_draft_id TEXT, status TEXT NOT NULL DEFAULT 'nowa'
    );
  `));
  const kolOutreach = db.prepare('PRAGMA table_info(outreach)').all().map((c) => c.name);
  for (const [name, ddl] of [
    ['agent', 'TEXT'], ['offer', 'TEXT'], ['kind', 'TEXT'], ['parent_id', 'INTEGER'],
    ['playbook_id', 'INTEGER'], ['hook', 'TEXT'], ['replied_at', 'TEXT'], ['reply_category', 'TEXT'], ['bounced', 'INTEGER DEFAULT 0'],
  ]) {
    if (!kolOutreach.includes(name)) {
      krok(`outreach.${name}`, () => db.exec(`ALTER TABLE outreach ADD COLUMN ${name} ${ddl}`));
    }
  }
  const kolLeads = db.prepare('PRAGMA table_info(leads)').all().map((c) => c.name);
  for (const [name, ddl] of [['agent_stage', 'TEXT'], ['agent_note', 'TEXT']]) {
    if (!kolLeads.includes(name)) krok(`leads.${name}`, () => db.exec(`ALTER TABLE leads ADD COLUMN ${name} ${ddl}`));
  }
  krok('indeksy agentów', () => db.exec(`
    CREATE INDEX IF NOT EXISTS idx_outreach_agent ON outreach(agent, status);
    CREATE INDEX IF NOT EXISTS idx_leads_stage ON leads(agent_stage);
    CREATE INDEX IF NOT EXISTS idx_leads_domain ON leads(domain);
  `));

  krok('indeks notes.source_ref', () => db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_notes_source ON notes(source_ref) WHERE source_ref IS NOT NULL'
  ));
  krok('historia tablicy', () => db.exec(`
    CREATE TABLE IF NOT EXISTS board_backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL,
      reason TEXT NOT NULL, snapshot TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS board_refreshes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL,
      finished_at TEXT, status TEXT NOT NULL, backup_id INTEGER,
      total INTEGER NOT NULL, completed INTEGER NOT NULL DEFAULT 0,
      results TEXT NOT NULL DEFAULT '[]'
    );
  `));
  // Status i notatka do leadów z formularza Meta (same leady żyją w Meta — tu tylko nasze uwagi).
  krok('karteczki leadów z kampanii', () => db.exec(`
    CREATE TABLE IF NOT EXISTS meta_lead_notes (
      lead_id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'nowy',
      notatka TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
  `));
  // Plan dnia (zadania i przypomnienia) oraz powiadomienia push na telefon.
  krok('plan dnia i powiadomienia', () => db.exec(`
    CREATE TABLE IF NOT EXISTS plan_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      day TEXT NOT NULL,                 -- YYYY-MM-DD w strefie panelu
      time TEXT,                         -- HH:MM albo NULL (zadanie na cały dzień)
      title TEXT NOT NULL,
      notes TEXT,
      done INTEGER NOT NULL DEFAULT 0,
      done_at TEXT,
      source TEXT NOT NULL DEFAULT 'reczna',   -- reczna | asystent | lead
      ref TEXT                                 -- np. meta:<id leada>, asystent:<klucz>
    );
    CREATE INDEX IF NOT EXISTS idx_plan_day ON plan_items(day);
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL,
      user_agent TEXT,
      last_ok TEXT
    );
    CREATE TABLE IF NOT EXISTS push_sent (
      key TEXT PRIMARY KEY,
      sent_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta_leads_seen (
      lead_id TEXT PRIMARY KEY,
      seen_at TEXT NOT NULL
    );
  `));

  // Socjale: jeden post na kilka kanałów naraz. Wynik każdego kanału osobno (JSON).
  krok('social_posts', () => db.exec(`
    CREATE TABLE IF NOT EXISTS social_posts (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL,
      naglowek     TEXT,
      opis         TEXT,
      hashtagi     TEXT,
      plik         TEXT,            -- losowa nazwa w DATA_DIR/socjale (NULL po sprzątaniu)
      plik_nazwa   TEXT,            -- oryginalna nazwa pliku
      mime         TEXT,
      rozmiar      INTEGER,
      kanaly       TEXT NOT NULL,   -- ["facebook","instagram","tiktok"]
      zaplanowano  TEXT NOT NULL,
      status       TEXT NOT NULL,   -- zaplanowany | w_trakcie | opublikowany | czesciowo | blad
      wyniki       TEXT NOT NULL DEFAULT '{}',
      opublikowano TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_social_status ON social_posts(status, zaplanowano);
  `));
}

function init() {
  db.exec(SCHEMA);
  migrate();
  const count = db.prepare('SELECT COUNT(*) AS n FROM templates').get().n;
  if (count === 0) seedTemplates();
  return db;
}

function seedTemplates() {
  const now = new Date().toISOString();
  const insert = db.prepare(
    'INSERT INTO templates (name, subject, body, created_at) VALUES (?, ?, ?, ?)'
  );
  insert.run(
    'Pierwszy kontakt — strona nieresponsywna',
    'Strona {{company}} na telefonie — trzy rzeczy do poprawy',
    `Dzień dobry{{#firstName}} {{firstName}}{{/firstName}},

nazywam się Jakub Skrzypiec, projektuję strony internetowe dla firm ze Śląska (21project.pl).

Zaglądałem na {{domain}} i zwróciłem uwagę na {{observation}}.

{{pitch}}

Jeśli to temat na teraz, chętnie pokażę na Waszym przykładzie, co zmieniłbym w pierwszej kolejności — bez zobowiązań.

Pozdrawiam,
Jakub Skrzypiec
21 project · 601 863 788 · https://21project.pl`,
    now
  );
  insert.run(
    'Follow-up po 5 dniach',
    'Wracam do tematu strony {{company}}',
    `Dzień dobry{{#firstName}} {{firstName}}{{/firstName}},

odzywam się jeszcze raz w sprawie strony {{domain}} — rozumiem, że temat mógł przepaść w skrzynce.

Jeśli teraz nie jest to priorytet, po prostu dajcie znać, a nie będę wracał.

Pozdrawiam,
Jakub Skrzypiec
21 project · 601 863 788 · https://21project.pl`,
    now
  );
}

const getSetting = (key, fallback = null) => {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
};
const setSetting = (key, value) =>
  db
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));

const logAction = (action, ip, meta) =>
  db
    .prepare('INSERT INTO audit_log (ts, action, ip, meta) VALUES (?, ?, ?, ?)')
    .run(new Date().toISOString(), action, ip || null, meta ? JSON.stringify(meta) : null);

/**
 * Klucz podpisujący sesje. Gdy nie ma go w .env, losuje się przy pierwszym starcie
 * i zostaje w bazie — dzięki temu restart serwera nie wylogowuje z panelu.
 */
function ensureJwtSecret(fromEnv) {
  if (fromEnv && fromEnv.length >= 32) return fromEnv;
  let stored = getSetting('jwt_secret');
  if (!stored) {
    stored = require('crypto').randomBytes(48).toString('base64url');
    setSetting('jwt_secret', stored);
    console.log('Wygenerowano klucz sesji i zapisano go w bazie (data/panel.sqlite).');
  }
  return stored;
}

/**
 * Licznik uruchomień na tym konkretnym dysku. Na trwałym wolumenie rośnie
 * z każdym restartem; jeśli po wielu wdrożeniach wciąż pokazuje 1, znaczy to,
 * że katalog DATA_DIR jest kasowany razem z kontenerem — a wtedy przy każdym
 * wdrożeniu ginie klucz sesji (wylogowanie) i token Google (rozłączona poczta).
 */
function odnotujStart() {
  const teraz = new Date().toISOString();
  if (!getSetting('pierwszy_start')) setSetting('pierwszy_start', teraz);
  const n = Number(getSetting('liczba_startow', '0')) + 1;
  setSetting('liczba_startow', n);
  setSetting('ostatni_start', teraz);
  return { pierwszyStart: getSetting('pierwszy_start'), liczbaStartow: n, ostatniStart: teraz };
}

/**
 * Znacznik wersji, która naprawdę chodzi na serwerze. Bez niego „poprawka nie
 * działa" i „poprawka jeszcze nie doszła" wyglądają identycznie. Railway podaje
 * skrót commita w zmiennej; lokalnie zostaje czas pliku.
 */
function wersjaKodu() {
  const sha = process.env.RAILWAY_GIT_COMMIT_SHA || process.env.GIT_COMMIT || '';
  if (sha) return sha.slice(0, 7);
  try {
    return new Date(require('fs').statSync(__filename).mtime).toISOString().slice(0, 16).replace('T', ' ');
  } catch { return 'nieznana'; }
}

const stanDysku = () => ({
  wersja: wersjaKodu(),
  pierwszyStart: getSetting('pierwszy_start'),
  liczbaStartow: Number(getSetting('liczba_startow', '0')),
  ostatniStart: getSetting('ostatni_start'),
  kluczZEnv: Boolean(process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32),
});

module.exports = { db, init, getSetting, setSetting, logAction, ensureJwtSecret, odnotujStart, stanDysku };
