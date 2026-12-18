-- What the model read in a call's transcript (tools/read_calls.js; the questions are the call_read note).
-- One row per call (events.id). step = how far the call got through the questions, in order: 0 = nobody live answered,
-- 1 = a live person, 2 = a decision maker, 3 = wanted to understand the offer, 4 = wanted to hear more.
-- step NULL = a try that failed: reason holds why, tries how many there were and at when the last one was, so the
-- reader can wait before it asks again and stop asking after a few.
CREATE TABLE IF NOT EXISTS call_reads (
  event_id INTEGER PRIMARY KEY,
  step INTEGER, reason TEXT, model TEXT,
  tries INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL
);
