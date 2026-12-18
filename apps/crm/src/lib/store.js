// The CRM's own database: the write paths every source shares (a desk sync and a Gmail push end in the same rows).
// Pages read with their own SELECTs. Nothing here knows what a desk or Gmail is.
import { now, parse, lower, phone10, clip, chunk } from './util.js';

const L = ['name', 'company', 'phone', 'phone10', 'email', 'email2', 'city', 'state', 'category', 'website', 'links', 'extra', 'status', 'status_label', 'status_at', 'status_by', 'note', 'next_at', 'urgent', 'sig'];
const LEAD_UPSERT = `INSERT INTO leads (project, source, ref, ${L.join(', ')}, created_at, updated_at) VALUES (${Array(L.length + 5).fill('?').join(', ')})
  ON CONFLICT(source, ref) DO UPDATE SET ${L.map(c => `${c} = excluded.${c}`).join(', ')}, updated_at = excluded.updated_at RETURNING id`;
const text = v => v == null || v === '' ? null : typeof v === 'object' ? JSON.stringify(v) : String(v);
const leadStmt = (env, project, source, l, t) => env.DB.prepare(LEAD_UPSERT)
  .bind(project, source, String(l.ref), ...L.map(c => c === 'phone10' ? phone10(l.phone) : c === 'email' || c === 'email2' ? lower(l[c]) : text(l[c])), l.created_at || t, t);

// keeps the archived copy of a recording (audio_key) as long as the source still points at the same file
const EVENT_UPSERT = `INSERT INTO events (lead_id, project, source, ref, kind, dir, at, actor, title, body, seconds, audio_src, auto, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(source, ref) DO UPDATE SET lead_id = excluded.lead_id, project = excluded.project, kind = excluded.kind, dir = excluded.dir, at = excluded.at, actor = excluded.actor, title = excluded.title, body = excluded.body,
    seconds = excluded.seconds, audio_key = CASE WHEN events.audio_src IS excluded.audio_src THEN events.audio_key ELSE NULL END, audio_src = excluded.audio_src, auto = excluded.auto, meta = excluded.meta`;
export const eventStmt = (env, e, t = now()) => env.DB.prepare(EVENT_UPSERT)
  .bind(e.lead_id, e.project, e.source, String(e.ref), e.kind, e.dir || null, e.at, clip(e.actor, 200), clip(e.title, 500), clip(e.body, 200000), e.seconds || null, e.audio_src || null, e.auto ? 1 : 0, e.meta ? JSON.stringify(e.meta) : null, t);

// the counters and the "latest" columns on leads, rebuilt from events. Call it with every lead a write touched.
export async function rollup(env, ids) {
  for (const part of chunk([...new Set(ids)], 500)) {
    const j = JSON.stringify(part);
    await env.DB.batch([
      env.DB.prepare(`UPDATE leads SET (n_events, n_calls, n_rec, n_emails, n_msgs, n_in, last_at) = (SELECT count(*), coalesce(sum(kind = 'call'), 0), coalesce(sum(audio_src IS NOT NULL), 0),
        coalesce(sum(kind = 'email'), 0), coalesce(sum(kind = 'message'), 0), coalesce(sum(dir = 'in' AND auto = 0), 0), max(at) FROM events e WHERE e.lead_id = leads.id) WHERE id IN (SELECT value FROM json_each(?))`).bind(j),
      // last_dir 'auto' = the latest thing is a bounce or an auto reply: shown, but nobody has to answer it
      env.DB.prepare(`UPDATE leads SET (last_kind, last_dir, last_text, last_actor) = (SELECT e.kind, CASE WHEN e.auto THEN 'auto' ELSE e.dir END,
        CASE WHEN e.kind = 'call' AND coalesce(e.body, '') = '' THEN CASE WHEN e.audio_src IS NULL THEN 'Not recorded' ELSE 'Recorded, no speech heard' END ELSE substr(coalesce(nullif(e.title, ''), e.body, ''), 1, 240) END, e.actor
        FROM events e WHERE e.lead_id = leads.id ORDER BY e.at DESC, e.id DESC LIMIT 1) WHERE id IN (SELECT value FROM json_each(?))`).bind(j),
    ]);
  }
}

// One source's view of some leads, each with ALL its events from that source: [{ lead, events }].
// Events of those leads that the source no longer has (an undone mark) are removed. Returns the CRM lead ids.
export async function saveLeads(env, src, items) {
  if (!items.length) return [];
  const t = now(), ids = [];
  for (const part of chunk(items, 80)) ids.push(...(await env.DB.batch(part.map(i => leadStmt(env, src.project, src.id, i.lead, t)))).map(r => r.results[0].id));
  const stmts = [];
  items.forEach(({ events }, i) => {
    for (const e of events) stmts.push(eventStmt(env, { ...e, lead_id: ids[i], project: src.project, source: src.id }, t));
    stmts.push(env.DB.prepare('DELETE FROM events WHERE lead_id = ?1 AND source = ?2 AND ref NOT IN (SELECT value FROM json_each(?3))').bind(ids[i], src.id, JSON.stringify(events.map(e => String(e.ref)))));
  });
  for (const part of chunk(stmts, 60)) await env.DB.batch(part);
  await rollup(env, ids);
  return ids;
}

export async function sourceState(env, id) {
  const r = await env.DB.prepare('SELECT * FROM sources WHERE id = ?').bind(id).first();
  return { ...r, cursor: parse(r?.cursor, {}) };
}
export const saveSource = (env, s) => env.DB.prepare(`INSERT INTO sources (id, project, kind, cursor, synced_at, error, stats) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
  ON CONFLICT(id) DO UPDATE SET project = coalesce(?2, project), kind = ?3, cursor = coalesce(?4, cursor), synced_at = ?5, error = ?6, stats = coalesce(?7, stats)`)
  .bind(s.id, s.project || null, s.kind, s.cursor ? JSON.stringify(s.cursor) : null, now(), s.error || null, s.stats ? JSON.stringify(s.stats) : null).run();

// Which lead does this belong to? m: { lead, lead_ref, thread + source, email, phone, name, company, project, create }.
// Order: an explicit lead, the same thread as something already filed, the exact address, the company's domain, the phone.
// With create (and a project) an unknown person becomes a new lead of their own. rules = the ingest note.
export async function resolveLead(env, m, rules = {}) {
  const first = (sql, ...a) => env.DB.prepare(sql).bind(...a).first(), project = m.project || null;
  if (m.lead) return first('SELECT id, project FROM leads WHERE id = ?', +m.lead);
  if (m.lead_ref) { const i = String(m.lead_ref).lastIndexOf(':'); return first('SELECT id, project FROM leads WHERE source = ? AND ref = ?', m.lead_ref.slice(0, i), m.lead_ref.slice(i + 1)); }
  if (m.thread && m.source) {
    const r = await first("SELECT l.id, l.project FROM events e JOIN leads l ON l.id = e.lead_id WHERE e.source = ? AND json_extract(e.meta, '$.thread') = ? LIMIT 1", m.source, String(m.thread));
    if (r) return r;
  }
  const email = lower(m.email), domain = email?.split('@')[1], p10 = phone10(m.phone);
  if (email) {
    if ((rules.internal_domains || []).includes(domain)) return null;
    let r = await first("SELECT id, project FROM leads WHERE (email = ?1 OR email2 = ?1 OR instr(coalesce(email, ''), ?1) > 0) AND (?2 IS NULL OR project = ?2) ORDER BY (source = 'crm'), id LIMIT 1", email, project);
    // ponytail: a domain match is a substring match on the website, so "ark.com" also fits "clark.com"; tighten if a wrong match ever shows
    if (!r && domain && !(rules.free_domains || []).includes(domain)) r = await first("SELECT id, project FROM leads WHERE (email LIKE ?1 OR email2 LIKE ?1 OR website LIKE ?3) AND (?2 IS NULL OR project = ?2) ORDER BY (source = 'crm'), last_at DESC LIMIT 1", `%@${domain}`, project, `%${domain}%`);
    if (r) return r;
  }
  if (p10) { const r = await first("SELECT id, project FROM leads WHERE phone10 = ?1 AND (?2 IS NULL OR project = ?2) ORDER BY (source = 'crm'), id LIMIT 1", p10, project); if (r) return r; }
  if (!m.create || !project || !(email || p10)) return null;
  const [made] = (await env.DB.batch([leadStmt(env, project, 'crm', { ref: email || p10, name: m.name, company: m.company, phone: m.phone, email }, now())])).map(r => r.results[0]);
  return { id: made.id, project, created: true };
}

// A stage set by hand (stage null = back to automatic). It wins over the stage worked out from the desk, and the change is
// a mark from source 'crm' on the lead's timeline. Nothing reaches the desk. Returns nothing when there is no such lead.
export async function setStage(env, id, { stage, label, why, by }) {
  const l = await env.DB.prepare('SELECT id, project, stage_set FROM leads WHERE id = ?').bind(id).first(), t = now();
  if (!l) return null;
  if ((l.stage_set || null) === (stage || null)) return { from: l.stage_set || null, changed: false };
  await env.DB.batch([
    env.DB.prepare('UPDATE leads SET stage_set = ?, stage_set_at = ?, stage_set_by = ? WHERE id = ?').bind(stage || null, stage ? t : null, stage ? by || null : null, id),
    eventStmt(env, { lead_id: id, project: l.project, source: 'crm', ref: `stage:${id}:${t}`, kind: 'mark', at: t, actor: by || null, title: label, body: why || null, meta: { outcome: stage || undefined, hand: true } }, t),
  ]);
  await rollup(env, [id]);
  return { from: l.stage_set || null, changed: true };
}
