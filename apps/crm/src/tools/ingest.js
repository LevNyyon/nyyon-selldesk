// TOOL ingest: the one door for sources the worker cannot read itself (Gmail, WhatsApp, a meeting tool, any other product).
// POST /api/ingest { source, project?, events: [ { ref, kind, at, dir?, actor?, title?, body?, seconds?, auto?, meta?,
//   match: { lead | lead_ref | thread | email | phone, name?, company?, create? } } ] }
// Each event is filed on the lead it matches (lib/store.js resolveLead). Sending the same ref again updates it, so a
// pusher may always resend. What matches nobody comes back in `unmatched` and is not stored.
import { resolveLead, eventStmt, rollup, saveSource } from '../lib/store.js';
import { note } from '../lib/knowledge.js';
import { logEvent } from '../lib/events.js';
import { lower, chunk } from '../lib/util.js';

const KINDS = ['call', 'email', 'message', 'mark', 'booking', 'note'];

export default {
  name: 'ingest',
  description: 'File pushed events (emails, messages, calls) on the leads they belong to.',
  input: { source: 'who is pushing, e.g. gmail:you@yourcompany.com', project: 'default project for matching', events: 'see the contract above' },
  output: { stored: 'number', created: 'new leads', unmatched: '[{ ref, why }]' },
  gateways: [],

  async run(env, { source, project, events = [] } = {}) {
    if (!/^[\w:@./+-]{2,80}$/.test(source || '')) return { error: 'source is required (letters, digits and : @ . / + -)' };
    const rules = await note(env, 'ingest'), out = { stored: 0, created: 0, unmatched: [] }, stmts = [], ids = [], threads = new Map();
    const autoMail = e => e.kind === 'email' && e.dir === 'in' && (rules.auto_senders.some(s => lower(e.meta?.from)?.includes(s)) || rules.auto_subjects.some(s => lower(e.title)?.includes(s)));
    for (const e of events.slice(0, 500)) {
      const bad = !e.ref ? 'no ref' : !KINDS.includes(e.kind) ? `kind must be one of ${KINDS.join(', ')}` : isNaN(Date.parse(e.at)) ? 'at must be a date' : '';
      // a thread stays on one lead, also inside this push, where its first message is not in the database yet
      const thread = e.match?.thread || e.meta?.thread;
      const lead = bad ? null : threads.get(thread) || await resolveLead(env, { project: e.project || project, source, ...e.match }, rules);
      if (!lead) { out.unmatched.push({ ref: e.ref, why: bad || 'no lead matches' }); continue; }
      if (thread) threads.set(thread, lead);
      if (lead.created) out.created++;
      stmts.push(eventStmt(env, { ...e, at: new Date(e.at).toISOString(), auto: e.auto || autoMail(e), lead_id: lead.id, project: lead.project, source }));
      ids.push(lead.id);
    }
    for (const part of chunk(stmts, 60)) await env.DB.batch(part);
    out.stored = stmts.length;
    if (ids.length) await rollup(env, ids);
    await saveSource(env, { id: source, project: project || null, kind: 'push' });
    if (out.stored) await logEvent(env, 'ingest', source, { stored: out.stored, created: out.created, unmatched: out.unmatched.length });
    return out;
  },
};
