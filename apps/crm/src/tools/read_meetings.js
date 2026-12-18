// TOOL read_meetings: the meetings set on the desks (the ones ahead and the last 90 days), read live from each desk and put in
// one list by time. A desk that does not answer is named in `failed`; the others still show.
import { GATEWAYS } from '../gateways/index.js';
import { SOURCES, projectName } from '../projects.js';

export default {
  name: 'read_meetings',
  description: 'Every meeting set on the desks, in one list by time, each with its CRM lead.',
  input: { project: 'optional, a project key' },
  output: { meetings: 'the list src/lib/calendar.js draws', failed: 'names of desks that did not answer' },
  gateways: ['desk'],

  async run(env, { project = '' } = {}) {
    const desks = SOURCES.filter(s => s.kind === 'desk' && s.rpc && (!project || s.project === project)), failed = [];
    const lists = await Promise.all(desks.map(async s => {
      try {
        const { meetings } = await GATEWAYS.desk.call(env, { source: s, op: 'meetings' });
        const ids = Object.fromEntries((await env.DB.prepare('SELECT ref, id FROM leads WHERE source = ?1 AND ref IN (SELECT CAST(value AS TEXT) FROM json_each(?2))').bind(s.id, JSON.stringify(meetings.map(m => m.lead))).all()).results.map(l => [l.ref, l.id]));
        return meetings.map(m => ({ ...m, desk: s.id, ref: m.id, id: `${s.id}-${m.id}`, tag: projectName(s.project), href: ids[m.lead] ? `/l/${ids[m.lead]}` : `${s.url}/meetings#m${m.id}` }));
      } catch (e) { console.log('meetings not read', s.id, e.message); failed.push(projectName(s.project)); return []; }
    }));
    return { meetings: lists.flat().sort((a, b) => a.at < b.at ? -1 : 1), failed };
  },
};
