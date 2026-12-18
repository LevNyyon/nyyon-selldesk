-- nyyon desk database. Safe to apply again: setup and deploy both run it.
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, name TEXT, pass TEXT, filters TEXT, recorder_at TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT);
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, company TEXT, phone TEXT, email TEXT, city TEXT, state TEXT, category TEXT, website TEXT,
  links TEXT, extra TEXT, -- links: JSON [{"label","url"}] shown on the row; extra: JSON object of any other columns
  outcome TEXT, note TEXT, outcome_at TEXT, outcome_by INTEGER,
  sent_to TEXT, sent_at TEXT, sent_by INTEGER,
  created_at TEXT
);
CREATE INDEX IF NOT EXISTS leads_outcome ON leads (outcome, outcome_at);
-- a tap to call on a rep's phone opens a row; that rep's laptop (Record on) records the mic and uploads; Workers AI transcribes
CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, user_id INTEGER, started_at TEXT, ended_at TEXT, audio_key TEXT, seconds INTEGER, transcript TEXT);
CREATE INDEX IF NOT EXISTS calls_lead ON calls (lead_id);
CREATE INDEX IF NOT EXISTS calls_user ON calls (user_id, id);
CREATE TABLE IF NOT EXISTS inbox (id INTEGER PRIMARY KEY AUTOINCREMENT, received_at TEXT, from_addr TEXT, from_name TEXT, to_addr TEXT, subject TEXT, body TEXT, lead_id INTEGER, forwarded INTEGER DEFAULT 0, reply_to TEXT);
-- every mark adds a touch: who, when, the outcome, the note if it changed, and the day to try again (next_at, YYYY-MM-DD).
-- The latest touch's next_at is the lead's next touch, so undoing a touch brings the one before it back.
CREATE TABLE IF NOT EXISTS touches (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER NOT NULL, user_id INTEGER, at TEXT, outcome TEXT, note TEXT, next_at TEXT);
CREATE INDEX IF NOT EXISTS touches_lead ON touches (lead_id, id);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
-- every change to leads, calls or the inbox moves this version; every open desk polls it (/v) and reloads when it moves
INSERT OR IGNORE INTO meta (k, v) VALUES ('v', '0');
CREATE TRIGGER IF NOT EXISTS v_leads_i AFTER INSERT ON leads BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
CREATE TRIGGER IF NOT EXISTS v_leads_u AFTER UPDATE ON leads BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
CREATE TRIGGER IF NOT EXISTS v_leads_d AFTER DELETE ON leads BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
CREATE TRIGGER IF NOT EXISTS v_calls_i AFTER INSERT ON calls BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
CREATE TRIGGER IF NOT EXISTS v_calls_u AFTER UPDATE ON calls BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
CREATE TRIGGER IF NOT EXISTS v_calls_d AFTER DELETE ON calls BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
CREATE TRIGGER IF NOT EXISTS v_inbox_i AFTER INSERT ON inbox BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
-- leads that need a call first (a booking from the website): an Urgent tab on top; any mark clears it, undo brings it back
CREATE TABLE IF NOT EXISTS urgent (lead_id INTEGER PRIMARY KEY, at TEXT, reason TEXT);
CREATE TRIGGER IF NOT EXISTS v_urgent_i AFTER INSERT ON urgent BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
CREATE TRIGGER IF NOT EXISTS v_urgent_d AFTER DELETE ON urgent BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
-- every email in or out (the Mailbox tab). box = the desk address it belongs to (to for incoming, from for outgoing);
-- files: JSON [{n, name, type, size}], the bytes in R2 at mail/<id>/<n>
CREATE TABLE IF NOT EXISTS mail (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, dir TEXT, box TEXT, from_addr TEXT, from_name TEXT, to_addr TEXT, cc TEXT, reply_to TEXT,
  subject TEXT, text TEXT, message_id TEXT, refs TEXT, lead_id INTEGER, user_id INTEGER, read_at TEXT, files TEXT);
CREATE INDEX IF NOT EXISTS mail_box ON mail (box, dir, id);
CREATE TRIGGER IF NOT EXISTS v_mail_i AFTER INSERT ON mail BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
-- editable email templates (Email view); seeded from desk.config.json the first time
CREATE TABLE IF NOT EXISTS templates (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, subject TEXT, body TEXT, updated_at TEXT, updated_by INTEGER);
-- Support view: a request (parent_id NULL, with a status) and its replies
CREATE TABLE IF NOT EXISTS asks (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, user_id INTEGER, parent_id INTEGER, text TEXT, status TEXT, updated_at TEXT);
CREATE TRIGGER IF NOT EXISTS v_asks_i AFTER INSERT ON asks BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
CREATE TRIGGER IF NOT EXISTS v_asks_u AFTER UPDATE ON asks BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
-- auto-build of a Support request (by an outside build runner): queued, building, ready, approved, shipped, undo_requested, undone, discarded, failed
CREATE TABLE IF NOT EXISTS builds (ask_id INTEGER PRIMARY KEY, status TEXT, info TEXT, updated_at TEXT);
CREATE TRIGGER IF NOT EXISTS v_builds_i AFTER INSERT ON builds BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
CREATE TRIGGER IF NOT EXISTS v_builds_u AFTER UPDATE ON builds BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
-- a scheduled meeting (src/meet.js), one row per invite; a new time is a new row with the same uid and a higher seq, and the
-- newest counts. guests: the prospect's addresses; people: everyone on the invite; organizer: who their calendars know it from;
-- zoom: the link it went out with; tracked: calendar answers reach this desk; rsvp: accepted, declined or tentative; reminded_at, followed_at: sent
CREATE TABLE IF NOT EXISTS meetings (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER NOT NULL, user_id INTEGER, uid TEXT, start_at TEXT, tz TEXT, guests TEXT, invited_at TEXT, tracked INTEGER DEFAULT 0,
  rsvp TEXT, rsvp_at TEXT, reminded_at TEXT, followed_at TEXT, error TEXT, people TEXT, organizer TEXT, seq INTEGER DEFAULT 0, zoom TEXT, canceled_at TEXT, canceled_by TEXT);
CREATE INDEX IF NOT EXISTS meetings_lead ON meetings (lead_id, id);
CREATE TRIGGER IF NOT EXISTS v_meetings_i AFTER INSERT ON meetings BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
CREATE TRIGGER IF NOT EXISTS v_meetings_u AFTER UPDATE ON meetings BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
-- texts in and out (src/sms.js, the Texts view and the scheduler). phone: E.164; send_at: when it should go; ref: its httpSMS id;
-- status: scheduled, sending, queued, sent, delivered, failed (see error), canceled; received for incoming (read_at: opened)
CREATE TABLE IF NOT EXISTS texts (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, dir TEXT, phone TEXT, text TEXT, lead_id INTEGER, user_id INTEGER, send_at TEXT, sent_at TEXT, status TEXT, ref TEXT, error TEXT, read_at TEXT);
CREATE INDEX IF NOT EXISTS texts_status ON texts (status, send_at);
CREATE INDEX IF NOT EXISTS texts_lead ON texts (lead_id, id);
CREATE TRIGGER IF NOT EXISTS v_texts_i AFTER INSERT ON texts BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
CREATE TRIGGER IF NOT EXISTS v_texts_u AFTER UPDATE ON texts BEGIN UPDATE meta SET v = v + 1 WHERE k = 'v'; END;
CREATE TABLE IF NOT EXISTS text_templates (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, body TEXT, updated_at TEXT, updated_by INTEGER);
