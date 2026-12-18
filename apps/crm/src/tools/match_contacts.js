// TOOL match_contacts: which of these addresses and numbers are leads? A pusher asks first, so it only fetches and sends
// the threads that belong to a lead and everything else in a mailbox never leaves it.
import { resolveLead } from '../lib/store.js';
import { note } from '../lib/knowledge.js';

export default {
  name: 'match_contacts',
  description: 'Say which emails and phones belong to a lead.',
  input: { emails: ['string'], phones: ['string'], project: 'optional' },
  output: { matches: '{ <email or phone>: { lead, project } }' },
  gateways: [],

  async run(env, { emails = [], phones = [], project } = {}) {
    const rules = await note(env, 'ingest'), matches = {};
    for (const email of [...new Set(emails)].slice(0, 300)) { const l = await resolveLead(env, { email, project }, rules); if (l) matches[email] = { lead: l.id, project: l.project }; }
    for (const phone of [...new Set(phones)].slice(0, 300)) { const l = await resolveLead(env, { phone, project }, rules); if (l) matches[phone] = { lead: l.id, project: l.project }; }
    return { matches };
  },
};
