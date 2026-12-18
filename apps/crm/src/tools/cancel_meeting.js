// TOOL cancel_meeting: cancel one meeting on the desk that set it. The desk does all of it, the same way as its own Cancel
// button: it emails everybody on the invite, takes the event off their calendars and keeps a copy. The lead's status stays.
import { GATEWAYS } from '../gateways/index.js';
import { logEvent } from '../lib/events.js';
import { SOURCES } from '../projects.js';

export default {
  name: 'cancel_meeting',
  description: 'Cancel a meeting on its desk: everybody on the invite gets an email and the event leaves their calendars.',
  input: { desk: 'a desk source id', id: 'the meeting id on that desk', note: 'optional, a line added to the email', by: 'who is doing it (a name)' },
  output: { ok: 'true when it was canceled', msg: 'what to tell the person' },
  gateways: ['desk'],

  async run(env, { desk, id, note = '', by = '' } = {}) {
    const source = SOURCES.find(s => s.id === desk && s.rpc);
    if (!source) return { msg: 'Not canceled: no such desk.' };
    const r = await GATEWAYS.desk.call(env, { source, op: 'cancel_meeting', id, note, name: by });
    if (r.ok) await logEvent(env, 'meeting.canceled', by, { source: desk, id: +id });
    return r;
  },
};
