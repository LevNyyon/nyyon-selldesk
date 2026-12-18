// TOOL sync_desks: pull every lead that changed on the desks, with its marks, calls and emails, into the CRM.
// How it knows what changed: the desk's version counter (nothing moved = one read and done), then one short fingerprint
// per lead compared with the one stored at the last sync. Only leads whose fingerprint differs are pulled again, whole,
// so an undone mark disappears here too. A big backlog is taken in slices; the next run carries on.
import { GATEWAYS } from '../gateways/index.js';
import { SOURCES } from '../projects.js';
import { saveLeads, sourceState, saveSource, resolveLead, eventStmt, rollup } from '../lib/store.js';
import { note } from '../lib/knowledge.js';
import { logEvent } from '../lib/events.js';
import { parse, chunk } from '../lib/util.js';

const label = (labels, k) => k ? labels[k] || String(k).replace(/_/g, ' ') : null;
const mailEvent = m => ({ ref: `mail:${m.id}`, kind: 'email', dir: m.dir === 'in' ? 'in' : 'out', at: m.at, actor: m.from_name || m.from_addr, title: m.subject, body: m.text,
  meta: { from: m.from_addr, to: m.to_addr, cc: m.cc || undefined, box: m.box, thread: m.message_id || undefined, files: parse(m.files, undefined) } });

async function one(env, src, { force, limit }, labels, rules) {
  const desk = input => GATEWAYS.desk.call(env, { source: src, ...input });
  const state = await sourceState(env, src.id), { v } = await desk({ op: 'version' });
  if (!force && state.cursor.v === v && !state.cursor.left) { await saveSource(env, { id: src.id, project: src.project, kind: 'desk' }); return { changed: 0, left: 0 }; }

  const sigs = await desk({ op: 'sigs' }), part = {};
  for (const k of ['touches', 'calls', 'mail', 'urgent']) for (const r of sigs[k]) (part[r.id] ||= {})[k] = r.s;
  const sigOf = l => [l.s, ...['touches', 'calls', 'mail', 'urgent'].map(k => part[l.id]?.[k] ?? '')].join('~');
  const have = new Map((await env.DB.prepare('SELECT ref, sig FROM leads WHERE source = ?').bind(src.id).all()).results.map(r => [r.ref, r.sig]));
  const changed = sigs.leads.filter(l => have.get(String(l.id)) !== sigOf(l)), now = changed.slice(0, limit), sig = new Map(now.map(l => [l.id, sigOf(l)]));

  for (const ids of chunk(now.map(l => l.id), 100)) {
    const d = await desk({ op: 'pull', ids }), by = (list, id) => list.filter(r => r.lead_id === id);
    await saveLeads(env, src, d.leads.map(l => {
      const urgent = d.urgent.find(u => u.lead_id === l.id);
      return {
        lead: { ref: l.id, name: l.name, company: l.company, phone: l.phone, email: l.email, email2: l.sent_to, city: l.city, state: l.state, category: l.category, website: l.website, links: l.links, extra: l.extra,
          status: l.outcome, status_label: label(labels, l.outcome), status_at: l.outcome_at, status_by: l.by_name, note: l.note, next_at: l.next_at, urgent: urgent ? urgent.reason || 'Call first' : null, sig: sig.get(l.id), created_at: l.created_at },
        events: [
          ...by(d.touches, l.id).map(t => ({ ref: `touch:${t.id}`, kind: 'mark', at: t.at, actor: t.who, title: label(labels, t.outcome), body: t.note, meta: { outcome: t.outcome, next_at: t.next_at || undefined } })),
          ...by(d.calls, l.id).map(c => ({ ref: `call:${c.id}`, kind: 'call', dir: 'out', at: c.started_at, actor: c.caller, body: c.transcript, seconds: c.seconds, audio_src: c.audio_key, meta: { ended_at: c.ended_at || undefined } })),
          ...by(d.mail, l.id).map(mailEvent),
        ],
      };
    }));
  }

  // desk mail that names no lead: file it by address, or open a lead for whoever wrote. Its own source id, so a lead's
  // resync (which clears what the desk no longer lists for that lead) never touches it.
  const box = `${src.id}/mailbox`, { mail } = await desk({ op: 'orphan_mail', after: state.cursor.orphan || 0 }), touched = [];
  for (const m of mail) {
    const them = m.dir === 'in' ? m.from_addr : String(m.to_addr || '').split(',')[0].trim();
    const lead = await resolveLead(env, { project: src.project, email: them, name: m.dir === 'in' ? m.from_name : null, create: true }, rules);
    if (!lead) continue;
    await eventStmt(env, { ...mailEvent(m), lead_id: lead.id, project: lead.project, source: box }).run();
    touched.push(lead.id);
  }
  if (touched.length) await rollup(env, touched);

  const left = changed.length - now.length;
  await saveSource(env, { id: src.id, project: src.project, kind: 'desk', cursor: { v: left ? null : v, left, orphan: mail.at(-1)?.id ?? state.cursor.orphan ?? 0 }, stats: { leads: sigs.leads.length } });
  if (now.length || touched.length) await logEvent(env, 'sync.desk', 'system', { source: src.id, leads: now.length, mailbox: touched.length, left });
  return { changed: now.length, left };
}

export default {
  name: 'sync_desks',
  description: 'Pull every lead that changed on the desks, with its marks, calls and emails, into the CRM.',
  input: { source: 'one desk id (optional, default every desk)', force: 'compare every lead even if the desk says nothing moved', limit: 'most leads to pull per desk in one run' },
  output: { desks: '{ <source>: { changed, left } | { error } }' },
  gateways: ['desk'],

  async run(env, { source, force = false, limit = 300 } = {}) {
    const [labels, rules] = [await note(env, 'statuses'), await note(env, 'ingest')], desks = {};
    for (const src of SOURCES.filter(s => s.kind === 'desk' && (!source || s.id === source))) {
      try { desks[src.id] = await one(env, src, { force, limit }, labels, rules); }
      catch (e) { // one desk failing never stops the others; the System page shows the error
        desks[src.id] = { error: e.message };
        await saveSource(env, { id: src.id, project: src.project, kind: 'desk', error: e.message });
        await logEvent(env, 'sync.failed', 'system', { source: src.id, error: e.message });
      }
    }
    return { desks };
  },
};
