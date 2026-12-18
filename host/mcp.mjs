// The MCP server your AI agent talks to (`node bin/nyyon.mjs mcp`, over stdio): it reads the desks and the CRM on this
// computer and answers "what needs me", "how did the calls go", "what did they say". It only reads: marking leads,
// sending email and texts stay clicks in the desk.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config, dataDir, crmUrl, deskUrl } from './config.mjs';

const C = config();
const open = file => fs.existsSync(file) ? new DatabaseSync(file, { readOnly: true }) : null;
const deskDb = id => open(path.join(dataDir('desks', id), 'desk.db'));
const desks = id => C.desks.filter(d => !id || d.id === id);
const today = () => new Date().toLocaleDateString('en-CA');
const clip = (s, n) => s && s.length > n ? s.slice(0, n) + '...' : s;

const TOOLS = {
  today: {
    description: 'Where every desk stands today: leads to call, follow ups due, calls made and recorded today, meetings coming up, unread replies, and whether each rep\'s laptop recorder is on.',
    input: {},
    run() {
      const day = today(), now = new Date().toISOString(), out = { links: { crm: crmUrl(C) }, desks: [] };
      for (const d of C.desks) {
        const db = deskDb(d.id); if (!db) continue;
        const one = (sql, ...a) => Object.values(db.prepare(sql).get(...a) || {})[0];
        out.links[d.name] = deskUrl(C, d);
        out.desks.push({
          desk: d.name, id: d.id,
          leads: one('SELECT count(*) FROM leads'), never_called: one('SELECT count(*) FROM leads WHERE outcome IS NULL'),
          due_today: one(`SELECT count(*) FROM leads l WHERE (SELECT next_at FROM touches t WHERE t.lead_id = l.id ORDER BY t.id DESC LIMIT 1) <= ?`, day),
          urgent: one('SELECT count(*) FROM urgent'),
          calls_today: one('SELECT count(*) FROM calls WHERE started_at >= ?', new Date(day).toISOString()),
          recorded_today: one('SELECT count(*) FROM calls WHERE started_at >= ? AND audio_key IS NOT NULL', new Date(day).toISOString()),
          unread_replies: one("SELECT count(*) FROM mail WHERE dir = 'in' AND read_at IS NULL"),
          meetings_ahead: db.prepare(`SELECT m.start_at, coalesce(l.company, l.name) lead, m.guests FROM meetings m JOIN leads l ON l.id = m.lead_id
            WHERE m.start_at >= ? AND m.canceled_at IS NULL ORDER BY m.start_at LIMIT 10`).all(now),
          recorders: db.prepare('SELECT name, recorder_at FROM users WHERE pass IS NOT NULL').all().map(u => ({ rep: u.name, recorder_on: !!u.recorder_at && Date.now() - Date.parse(u.recorder_at) < 45000 })),
        });
      }
      return out;
    },
  },
  find_leads: {
    description: 'Find leads by name, company, phone, email, city or note, on one desk or all of them.',
    input: { query: { type: 'string', description: 'words to look for' }, desk: { type: 'string', description: 'a desk id (optional)' }, limit: { type: 'number' } },
    required: ['query'],
    run({ query, desk, limit = 20 }) {
      const q = `%${String(query).trim()}%`, rows = [];
      for (const d of desks(desk)) {
        const db = deskDb(d.id); if (!db) continue;
        rows.push(...db.prepare(`SELECT id, name, company, phone, email, city, state, outcome, note, outcome_at FROM leads
          WHERE name LIKE ?1 OR company LIKE ?1 OR phone LIKE ?1 OR email LIKE ?1 OR city LIKE ?1 OR note LIKE ?1 ORDER BY outcome_at DESC LIMIT ?2`).all(q, limit).map(r => ({ desk: d.id, ...r })));
      }
      return rows.slice(0, limit);
    },
  },
  lead: {
    description: 'Everything about one lead: details, every mark and note, every call with its transcript, emails both ways, texts and meetings.',
    input: { desk: { type: 'string' }, id: { type: 'number', description: 'the lead id on that desk' } },
    required: ['desk', 'id'],
    run({ desk, id }) {
      const db = deskDb(desk); if (!db) throw new Error(`no desk "${desk}"`);
      const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(id); if (!lead) throw new Error(`no lead ${id} on ${desk}`);
      const all = (sql) => db.prepare(sql).all(id);
      return { lead, link: `${deskUrl(C, C.desks.find(d => d.id === desk))}/?q=${encodeURIComponent(lead.phone || lead.company || '')}`,
        marks: all('SELECT t.at, t.outcome, t.note, t.next_at, u.name rep FROM touches t LEFT JOIN users u ON u.id = t.user_id WHERE t.lead_id = ? ORDER BY t.id'),
        calls: all('SELECT c.started_at, c.seconds, u.name rep, c.transcript FROM calls c LEFT JOIN users u ON u.id = c.user_id WHERE c.lead_id = ? ORDER BY c.id'),
        emails: all('SELECT at, dir, from_addr, to_addr, subject, text FROM mail WHERE lead_id = ? ORDER BY id').map(m => ({ ...m, text: clip(m.text, 3000) })),
        texts: all('SELECT at, dir, phone, text, status FROM texts WHERE lead_id = ? ORDER BY id'),
        meetings: all('SELECT start_at, tz, guests, rsvp, canceled_at FROM meetings WHERE lead_id = ? ORDER BY id') };
    },
  },
  calls: {
    description: 'Recent calls with who made them, how long they were, how the lead was marked and the transcript: for coaching, follow ups and finding what people said.',
    input: { desk: { type: 'string' }, days: { type: 'number', description: 'how far back, default 7' }, transcripts: { type: 'boolean', description: 'include the transcripts, default true' }, limit: { type: 'number' } },
    run({ desk, days = 7, transcripts = true, limit = 100 }) {
      const since = new Date(Date.now() - days * 864e5).toISOString(), rows = [];
      for (const d of desks(desk)) {
        const db = deskDb(d.id); if (!db) continue;
        rows.push(...db.prepare(`SELECT c.id, c.started_at, c.seconds, u.name rep, l.id lead_id, coalesce(l.company, l.name) lead, l.outcome, l.note, c.transcript
          FROM calls c LEFT JOIN users u ON u.id = c.user_id LEFT JOIN leads l ON l.id = c.lead_id WHERE c.started_at >= ? ORDER BY c.id DESC LIMIT ?`).all(since, limit)
          .map(r => ({ desk: d.id, ...r, transcript: transcripts ? clip(r.transcript, 8000) : undefined })));
      }
      return rows;
    },
  },
  pipeline: {
    description: 'The CRM pipeline: how many leads sit in each stage, per desk, and the latest leads in each.',
    input: {},
    run() {
      const db = open(path.join(dataDir('crm'), 'crm.db')); if (!db) return { note: 'the CRM has not run yet' };
      return db.prepare(`SELECT project desk, coalesce(stage_set, status_label, status, 'new') stage, count(*) n, group_concat(coalesce(company, name), ', ') leads
        FROM leads GROUP BY 1, 2 ORDER BY 1, 3 DESC`).all().map(r => ({ ...r, leads: clip(r.leads, 400) }));
    },
  },
};

const send = m => process.stdout.write(JSON.stringify(m) + '\n');
let buf = '';
process.stdin.on('data', d => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.id === undefined) continue; // notifications
    const ok = result => send({ jsonrpc: '2.0', id: m.id, result }), err = (code, message) => send({ jsonrpc: '2.0', id: m.id, error: { code, message } });
    if (m.method === 'initialize') ok({ protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'nyyon', version: '0.1.0' },
      instructions: 'The user\'s own sales desks and CRM on this computer. Read with these tools; marking leads, sending email or texts and calling are done by the user in the desk (give them the link).' });
    else if (m.method === 'ping') ok({});
    else if (m.method === 'tools/list') ok({ tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: { type: 'object', properties: t.input, ...(t.required ? { required: t.required } : {}) } })) });
    else if (m.method === 'tools/call') {
      const t = TOOLS[m.params?.name];
      if (!t) err(-32602, `no tool ${m.params?.name}`);
      else try { ok({ content: [{ type: 'text', text: JSON.stringify(t.run(m.params.arguments || {}), null, 1) }] }); }
      catch (e) { ok({ content: [{ type: 'text', text: e.message }], isError: true }); }
    } else err(-32601, `unknown method ${m.method}`);
  }
});
