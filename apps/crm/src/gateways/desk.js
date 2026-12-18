// GATEWAY desk: one nyyon sales desk (a clone of ~/Dev/nyyon-desk): its D1 database and its call audio bucket.
// It reads. The ONE thing it writes is op 'mark' (closing a lead in the CRM also closes it on its desk):
// the rows the desk's own /mark writes, nothing else. Every other statement goes through rows() and must be a SELECT.
// Meetings go through the desk's own worker, its Meetings entrypoint: op 'meetings' lists them, op
// 'cancel_meeting' asks the desk to cancel one, and the desk sends the emails and writes its own row.
// No reasoning here: it returns the desk's rows as they are; the tools decide what they mean and when to mark.
const IN = 'IN (SELECT value FROM json_each(?1))';

function rows(env, source, sql, ...args) {
  if (!/^\s*SELECT\b/i.test(sql)) throw new Error('the desk gateway only reads here');
  const db = env[source.db];
  if (!db) throw new Error(`no database binding ${source.db} for ${source.id}`);
  return db.prepare(sql).bind(...args).all().then(r => r.results);
}

export default {
  slug: 'desk',
  service: 'A nyyon sales desk: D1 (leads, touches, calls, mail, urgent) and R2 (call audio)',
  description: 'Reads one desk. op: version | tables | sigs | pull | orphan_mail | audio | meetings. Writes one thing: op mark. Asks the desk to do one thing: op cancel_meeting.',
  modes: ['live'],
  input: { source: 'a desk entry from src/projects.js', op: 'string', ids: 'lead ids (pull)', after: 'mail id (orphan_mail)', key: 'audio key', range: 'Headers with Range (audio)',
    id: 'desk lead id (mark)', outcome: 'a desk outcome key (mark)', note: 'the line for the desk history (mark)', email: 'who, by email (mark)', name: 'who, by name (mark)' },
  output: { rows: 'the desk rows, untouched' },
  configFields: [],

  async call(env, { source, op, ids = [], after = 0, key, range, id, outcome, note, email, name } = {}) {
    const q = (sql, ...a) => rows(env, source, sql, ...a);
    // moves on every change to leads, calls, mail or urgent (the desk's own triggers)
    if (op === 'version') return { v: String((await q("SELECT v FROM meta WHERE k = 'v'"))[0]?.v ?? '') };
    if (op === 'tables') return { tables: (await q("SELECT name FROM sqlite_master WHERE type = 'table'")).map(r => r.name) };
    // one short fingerprint part per lead and per child table; whoever syncs joins and compares them
    if (op === 'sigs') {
      const has = new Set((await this.call(env, { source, op: 'tables' })).tables);
      const [leads, touches, calls, mail, urgent] = await Promise.all([
        q("SELECT id, coalesce(outcome,'') || '|' || coalesce(outcome_at,'') || '|' || coalesce(note,'') || '|' || coalesce(name,'') || '|' || coalesce(company,'') || '|' || coalesce(phone,'') || '|' || coalesce(email,'') || '|' || coalesce(sent_to,'') s FROM leads"),
        q("SELECT lead_id id, max(id) || ':' || count(*) s FROM touches GROUP BY lead_id"),
        q("SELECT lead_id id, max(id) || ':' || count(*) || ':' || count(audio_key) || ':' || count(transcript) || ':' || count(ended_at) s FROM calls WHERE lead_id IS NOT NULL GROUP BY lead_id"),
        has.has('mail') ? q("SELECT lead_id id, max(id) || ':' || count(*) s FROM mail WHERE lead_id IS NOT NULL GROUP BY lead_id") : [],
        has.has('urgent') ? q('SELECT lead_id id, at s FROM urgent') : [],
      ]);
      return { leads, touches, calls, mail, urgent, has: [...has] };
    }
    // everything the desk knows about some leads
    if (op === 'pull') {
      const j = JSON.stringify(ids), has = new Set((await this.call(env, { source, op: 'tables' })).tables);
      const [leads, touches, calls, mail, urgent] = await Promise.all([
        q(`SELECT l.*, (SELECT t.next_at FROM touches t WHERE t.lead_id = l.id ORDER BY t.id DESC LIMIT 1) next_at, u.name by_name FROM leads l LEFT JOIN users u ON u.id = l.outcome_by WHERE l.id ${IN}`, j),
        q(`SELECT t.id, t.lead_id, t.at, t.outcome, t.note, t.next_at, u.name who FROM touches t LEFT JOIN users u ON u.id = t.user_id WHERE t.lead_id ${IN} ORDER BY t.id`, j),
        q(`SELECT c.id, c.lead_id, c.started_at, c.ended_at, c.audio_key, c.seconds, c.transcript, u.name caller FROM calls c LEFT JOIN users u ON u.id = c.user_id WHERE c.lead_id ${IN} ORDER BY c.id`, j),
        has.has('mail') ? q(`SELECT m.* FROM mail m WHERE m.lead_id ${IN} ORDER BY m.id`, j) : [],
        has.has('urgent') ? q(`SELECT * FROM urgent WHERE lead_id ${IN}`, j) : [],
      ]);
      return { leads, touches, calls, mail, urgent };
    }
    // mail in the desk mailbox that names no lead (a reply from an address the desk does not know)
    if (op === 'orphan_mail') {
      const has = (await this.call(env, { source, op: 'tables' })).tables.includes('mail');
      return { mail: has ? await q('SELECT m.* FROM mail m WHERE m.lead_id IS NULL AND m.id > ?1 ORDER BY m.id LIMIT 200', +after || 0) : [] };
    }
    // a recording, as the R2 object (a stream, the one thing here that is not JSON)
    if (op === 'audio') {
      const bucket = env[source.bucket];
      return { object: bucket && key ? await bucket.get(key, range ? { range } : undefined) : null };
    }
    // the desk's own worker, not its database: the meetings as its calendar shows them, and its Cancel button
    if (op === 'meetings' || op === 'cancel_meeting') {
      const desk = env[source.rpc];
      if (!desk) throw new Error(`no service binding ${source.rpc} for ${source.id}`);
      return op === 'meetings' ? { meetings: await desk.list() } : desk.cancel({ id: +id || 0, note: String(note || ''), by: name });
    }
    // THE WRITE. Mark a lead the way the desk's own /mark does: the lead's outcome with who and when, one touch for the
    // history (no next touch date, so the lead leaves the Due list), and the urgent flag cleared. The lead's own note is
    // left as the reps wrote it. One batch, so it is all of it or none. A lead that already has the outcome is not touched.
    if (op === 'mark') {
      const db = env[source.db], low = s => String(s || '').trim().toLowerCase();
      if (!/^[a-z0-9_]+$/.test(outcome || '')) return { error: 'that is not a desk outcome' };
      const [lead] = await q('SELECT id, outcome FROM leads WHERE id = ?1', +id || 0);
      if (!lead) return { error: 'the desk no longer has this lead' };
      if (lead.outcome === outcome) return { ok: true, already: true, was: lead.outcome };
      // the same person on the desk: by email, else by name; nobody = the mark has no name there, the note says who
      const [user] = await q('SELECT id, name FROM users WHERE lower(email) = ?1 OR lower(name) = ?2 ORDER BY (lower(email) = ?1) DESC, id LIMIT 1', low(email), low(name));
      const urgent = (await this.call(env, { source, op: 'tables' })).tables.includes('urgent'), at = new Date().toISOString(), by = user?.id ?? null;
      await db.batch([
        db.prepare('UPDATE leads SET outcome = ?, outcome_at = ?, outcome_by = ? WHERE id = ?').bind(outcome, at, by, lead.id),
        db.prepare('INSERT INTO touches (lead_id, user_id, at, outcome, note, next_at) VALUES (?, ?, ?, ?, ?, NULL)').bind(lead.id, by, at, outcome, String(note || '').slice(0, 500) || null),
        ...(urgent ? [db.prepare('DELETE FROM urgent WHERE lead_id = ?').bind(lead.id)] : []),
      ]);
      return { ok: true, was: lead.outcome, by: user?.name || null };
    }
    return { error: `unknown op ${op}` };
  },
};
