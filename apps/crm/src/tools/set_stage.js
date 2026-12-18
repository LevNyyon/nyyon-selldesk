// TOOL set_stage: a person moves a lead to a stage by hand, or hands it back to the stage worked out from the desk.
// A stage whose rule in the stages note carries `desk` (Closed does) also marks the lead with that outcome on the desk it
// lives on, the way a rep would there. The desk goes first: if it cannot be marked nothing changes here either, so a
// lead is never closed in the CRM and still open on its desk. Every other stage stays in the CRM alone.
import { GATEWAYS } from '../gateways/index.js';
import { note } from '../lib/knowledge.js';
import { setStage } from '../lib/store.js';
import { logEvent } from '../lib/events.js';
import { sourceById } from '../projects.js';

export default {
  name: 'set_stage',
  description: 'Move a lead to a stage by hand, or back to the automatic stage. Closing also closes it on its desk.',
  input: { lead: 'CRM lead id', stage: 'a stage key from the stages note, or empty for automatic', why: 'optional, a line for the timeline', by: 'who is doing it (a name)', email: 'their email, to find them on the desk' },
  output: { ok: 'true', stage: 'the stage now set by hand, or null', changed: 'false when it already was that', desk: '{ label, already } when the desk was marked too' },
  gateways: ['desk'],

  async run(env, { lead, stage = '', why = '', by = '', email = '' } = {}) {
    const st = (await note(env, 'stages')).find(s => s.key === stage);
    if (stage && !st) return { error: `no such stage: ${stage}` };
    const l = await env.DB.prepare('SELECT id, source, ref, stage_set FROM leads WHERE id = ?').bind(+lead || 0).first();
    if (!l) return { error: 'no such lead' };
    if ((l.stage_set || null) === (st?.key || null)) return { ok: true, stage: st?.key || null, changed: false };

    let desk;
    const src = sourceById(l.source);
    if (st?.desk && src?.kind === 'desk' && src.id === l.source) {
      const label = (await note(env, 'statuses'))[st.desk];
      if (!label) return { error: `Nothing was changed: the stages note sends ${st.label} to a desk outcome nobody knows (${st.desk}).` };
      const r = await GATEWAYS.desk.call(env, { source: src, op: 'mark', id: l.ref, outcome: st.desk, note: `${st.label} in the CRM by ${by || 'someone'}${why ? `: ${why}` : ''}`, email, name: by });
      if (r.error) return { error: `Nothing was changed: ${r.error}.` };
      desk = { label, already: !!r.already };
      if (!r.already) await logEvent(env, 'desk.marked', by, { lead: l.id, source: src.id, ref: l.ref, outcome: st.desk, was: r.was ?? null });
    }
    await setStage(env, l.id, { stage: st?.key || null, label: st ? st.label : 'Back to the automatic stage', why, by });
    await logEvent(env, 'lead.stage', by, { lead: l.id, from: l.stage_set || null, to: st?.key || null });
    return { ok: true, stage: st?.key || null, changed: true, desk };
  },
};
