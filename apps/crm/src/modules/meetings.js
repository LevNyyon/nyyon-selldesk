// MODULE meetings: a calendar of the meetings set on every desk, and canceling one. p (project) filters it.
// The calendar itself is src/lib/calendar.js, the same file the desks use.
import { esc, chip } from '../lib/ui.js';
import { calendar } from '../lib/calendar.js';
import { runTool } from '../tools/index.js';
import { PROJECTS } from '../projects.js';

export default {
  slug: 'meetings',
  name: 'Meetings',
  nav: { label: 'Meetings', href: '/meetings' },

  async handle(req, env, ctx) {
    if (ctx.path === '/meetings/cancel' && ctx.method === 'POST') {
      const f = await req.formData(), g = k => String(f.get(k) || '');
      const r = await runTool(env, 'cancel_meeting', { desk: g('desk'), id: g('id'), note: g('note'), by: ctx.me.name || ctx.me.email });
      return Response.json(r.error ? { msg: `No clear answer from the desk (${r.error}). Reload the page to see if it was canceled.` } : r);
    }
    if (ctx.path !== '/meetings' || ctx.method !== 'GET') return null;
    const { url } = ctx, p = url.searchParams.get('p'), project = Object.hasOwn(PROJECTS, p || '') ? p : '';
    const { meetings = [], failed = [], error } = await runTool(env, 'read_meetings', { project });
    if (error) throw new Error(error);
    return ctx.page({ title: 'Meetings · Nyyon CRM', body: `<h1>Meetings</h1><p class="muted">Every call set on the desks, in your time. Canceling emails everybody on the invite.</p>
<div class="chips" style="margin:16px 0 18px"><span class="micro">Project</span>${chip(url, { p: '' }, 'All', !project)}${Object.entries(PROJECTS).map(([k, v]) => chip(url, { p: k }, v.name, project === k)).join('')}</div>
${failed.length ? `<p class="note bad">${esc(failed.join(', '))}: the desk did not answer, so its meetings are missing here. Reload to try again.</p>` : ''}${calendar(meetings, { action: '/meetings/cancel', fields: m => ({ desk: m.desk, id: m.ref }) })}` });
  },
};
