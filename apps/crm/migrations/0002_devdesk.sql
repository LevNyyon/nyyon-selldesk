-- The dev desk (src/modules/devdesk.js): change requests for this product, built by the dev agent.
-- status: new | approval | approved | working | question | held | live | undo | undone | closed
-- spec = the agent's plan when a change needs approval; context + approved_at = what the owner added when approving
-- commit_sha, version_before, version_after, bookmark = what "Put it back" needs
CREATE TABLE IF NOT EXISTS dev_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, title TEXT NOT NULL, body TEXT,
  status TEXT NOT NULL DEFAULT 'new', spec TEXT, context TEXT, approved_at TEXT,
  commit_sha TEXT, version_before TEXT, version_after TEXT, bookmark TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, live_at TEXT);
CREATE INDEX IF NOT EXISTS dev_requests_status ON dev_requests (status, id);
-- the thread on each request: who = you | agent
CREATE TABLE IF NOT EXISTS dev_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, request_id INTEGER NOT NULL, who TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS dev_messages_request ON dev_messages (request_id, id);
-- screenshots on a request or a reply, bytes in R2 under dev/
CREATE TABLE IF NOT EXISTS dev_files (id INTEGER PRIMARY KEY AUTOINCREMENT, request_id INTEGER NOT NULL, key TEXT NOT NULL, name TEXT, type TEXT, size INTEGER, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS dev_files_request ON dev_files (request_id, id);
