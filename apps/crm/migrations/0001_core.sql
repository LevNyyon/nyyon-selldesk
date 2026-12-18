-- Nyyon CRM core. One model for every project and every channel.

-- a lead: one person or company we talk to, in one project. source + ref say where it lives
-- (a desk lead: source '<desk id>-desk', ref = the desk's lead id; a lead the CRM made itself: source 'crm').
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL, source TEXT NOT NULL, ref TEXT NOT NULL,
  name TEXT, company TEXT, phone TEXT, phone10 TEXT, email TEXT, email2 TEXT, city TEXT, state TEXT, category TEXT, website TEXT,
  links TEXT, extra TEXT,                                  -- JSON, as on the desk
  status TEXT, status_label TEXT, status_at TEXT, status_by TEXT, note TEXT, next_at TEXT, urgent TEXT,
  -- rolled up from events by lib/store.js rollup(), so lists never join
  n_events INTEGER NOT NULL DEFAULT 0, n_calls INTEGER NOT NULL DEFAULT 0, n_rec INTEGER NOT NULL DEFAULT 0,
  n_emails INTEGER NOT NULL DEFAULT 0, n_msgs INTEGER NOT NULL DEFAULT 0, n_in INTEGER NOT NULL DEFAULT 0,
  last_at TEXT, last_kind TEXT, last_dir TEXT, last_text TEXT, last_actor TEXT,
  sig TEXT,                                                -- the source's fingerprint of this lead, for incremental sync
  created_at TEXT, updated_at TEXT,
  UNIQUE (source, ref)
);
CREATE INDEX IF NOT EXISTS leads_last ON leads (last_at);
CREATE INDEX IF NOT EXISTS leads_project ON leads (project, status);
CREATE INDEX IF NOT EXISTS leads_email ON leads (email);
CREATE INDEX IF NOT EXISTS leads_phone ON leads (phone10);

-- an event: one thing that happened with a lead. kind: call | email | message | mark | booking | note.
-- dir: out (us) | in (them). auto = 1 for bounces and auto replies (they never count as a reply).
-- audio_src = the recording's key in the source's bucket; audio_key = its copy in the CRM bucket (or 'missing').
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL, project TEXT NOT NULL, source TEXT NOT NULL, ref TEXT NOT NULL,
  kind TEXT NOT NULL, dir TEXT, at TEXT NOT NULL, actor TEXT, title TEXT, body TEXT,
  seconds INTEGER, audio_src TEXT, audio_key TEXT, auto INTEGER NOT NULL DEFAULT 0, meta TEXT, created_at TEXT,
  UNIQUE (source, ref)
);
CREATE INDEX IF NOT EXISTS events_lead ON events (lead_id, at);
CREATE INDEX IF NOT EXISTS events_at ON events (at);

-- one row per source: pulled ones (desks) keep their cursor here, pushed ones (Gmail, WhatsApp) their last push
CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, project TEXT, kind TEXT, cursor TEXT, synced_at TEXT, error TEXT, stats TEXT);

-- editable rules and constants (lib/knowledge.js seeds the defaults)
CREATE TABLE IF NOT EXISTS knowledge (slug TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT, updated_by TEXT);

-- the activity bus: every meaningful change
CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, actor TEXT, payload TEXT);
CREATE INDEX IF NOT EXISTS activity_kind ON activity (kind, id);

-- login links and sessions, stored as sha256 hashes only
CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at TEXT NOT NULL);
