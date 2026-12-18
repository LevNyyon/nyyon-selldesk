// MODULE recordings: every recorded call across the desks, newest first, playable in place, with its transcript and what
// the model read in it (tools/read_calls.js).
// Filters: p (project), who (caller), said=1 (only calls where someone spoke), reach=<n> (calls the model read as getting
// at least as far as step n of the call_read note: 1 = a live person, and so on), q (a word in the transcript or the lead).
import { esc, when, pill, chip, dur, leadName, player, ticks } from '../lib/ui.js';
import { note } from '../lib/knowledge.js';
import { PROJECTS, projectName } from '../projects.js';

export const CSS = `.rec .evb{white-space:pre-wrap;font-size:14px;margin-top:8px;overflow-wrap:anywhere}.rec summary{cursor:pointer;font-size:13px;color:var(--mute);margin-top:8px}
.find{display:flex;gap:8px;margin:14px 0 18px}.find input{flex:1}`;

export default {
  slug: 'recordings',
  name: 'Recordings',
  nav: { label: 'Recordings', href: '/recordings' },

  async handle(req, env, ctx) {
    if (ctx.path !== '/recordings' || ctx.method !== 'GET') return null;
    const { url } = ctx, p = url.searchParams, project = PROJECTS[p.get('p')] ? p.get('p') : '', who = (p.get('who') || '').slice(0, 60), said = p.get('said') === '1', q = (p.get('q') || '').trim().slice(0, 40);
    const { steps } = await note(env, 'call_read'), reach = Math.min(Math.max(parseInt(p.get('reach'), 10) || 0, 0), steps.length);
    const FROM = 'FROM events e JOIN leads l ON l.id = e.lead_id LEFT JOIN call_reads r ON r.event_id = e.id';
    const where = ['e.audio_src IS NOT NULL'], args = [];
    if (project) { where.push('e.project = ?'); args.push(project); }
    const callers = (await env.DB.prepare(`SELECT e.actor, count(*) n, coalesce(sum(e.seconds), 0) secs FROM events e WHERE ${where.join(' AND ')} GROUP BY e.actor ORDER BY n DESC`).bind(...args).all()).results;
    if (who) { where.push('e.actor = ?'); args.push(who); }
    if (said) where.push("length(coalesce(e.body, '')) > 0");
    if (q) { where.push('(e.body LIKE ? OR l.company LIKE ? OR l.name LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    // the Reached chips: of the recordings picked so far, how many the model read as getting at least to each step
    const got = (await env.DB.prepare(`SELECT r.step s, count(*) n ${FROM} WHERE ${where.join(' AND ')} AND r.step > 0 GROUP BY r.step`).bind(...args).all()).results;
    if (reach) { where.push('r.step >= ?'); args.push(reach); }
    const rows = (await env.DB.prepare(`SELECT e.id, e.lead_id, e.project, e.at, e.actor, e.seconds, e.body, e.audio_key, l.name, l.company, l.email, r.step read_step, r.reason read_reason ${FROM}
      WHERE ${where.join(' AND ')} ORDER BY e.at DESC, e.id DESC LIMIT 200`).bind(...args).all()).results; // ponytail: the newest 200, page it when a filter returns more
    // how many recordings match everything picked (project, caller, show, reached, the search word), however many are listed
    const found = await env.DB.prepare(`SELECT count(*) n, coalesce(sum(e.seconds), 0) secs ${FROM} WHERE ${where.join(' AND ')}`).bind(...args).first();
    const total = callers.reduce((a, c) => a + c.n, 0), secs = callers.reduce((a, c) => a + c.secs, 0);
    const body = `<h1>Recordings</h1><p class="muted">${total} recorded call${total === 1 ? '' : 's'}, ${Math.round(secs / 60)} minutes${project ? ` on ${esc(projectName(project))}` : ''}. Kept in the CRM's own storage.</p>
<div class="chips" style="margin-top:16px"><span class="micro">Project</span>${chip(url, { p: '' }, 'All', !project)}${Object.entries(PROJECTS).map(([k, v]) => chip(url, { p: k }, v.name, project === k)).join('')}</div>
<div class="chips"><span class="micro">Caller</span>${chip(url, { who: '' }, 'Anyone', !who)}${callers.filter(c => c.actor).map(c => chip(url, { who: c.actor }, `${c.actor} ${c.n}`, who === c.actor)).join('')}</div>
<div class="chips"><span class="micro">Show</span>${chip(url, { said: '' }, 'Every recording', !said)}${chip(url, { said: '1' }, 'Someone spoke', said)}</div>
<div class="chips"><span class="micro">Reached</span>${chip(url, { reach: '' }, 'Any', !reach)}${steps.map((s, i) => chip(url, { reach: String(i + 1) }, `${s.label} ${got.reduce((a, x) => a + (x.s > i ? x.n : 0), 0)}`, reach === i + 1)).join('')}</div>
<div class="chips"><span class="micro">Found</span><span class="t">${found.n} recording${found.n === 1 ? '' : 's'}</span><span class="steps">${Math.round(found.secs / 60)} minutes${q ? ` · with "${esc(q)}"` : ''}${found.n > rows.length ? ` · the newest ${rows.length} are listed` : ''}</span></div>
<form class="find" method="get" action="/recordings">${['p', 'who', 'said', 'reach'].map(k => p.get(k) ? `<input type="hidden" name="${k}" value="${esc(p.get(k))}">` : '').join('')}
<input type="search" name="q" value="${esc(q)}" placeholder="Search a word said in a call, or a company" aria-label="Search"><button>Search</button></form>
${rows.map(r => `<div class="card rec"><div class="row spread"><a class="t" href="/l/${r.lead_id}">${esc(leadName(r))}</a><span class="row">${pill(projectName(r.project))}<span class="steps">${esc([r.actor, dur(r.seconds)].filter(Boolean).join(' · '))} · ${when(r.at)}</span></span></div>
${r.audio_key === 'missing' ? '<div class="muted small" style="margin-top:8px">The recording is no longer on the desk.</div>' : player(r.id, r.seconds, `${leadName(r)} ${String(r.at).slice(0, 10)}`)}
${r.body ? ticks(steps, r.read_step, r.read_reason) : ''}${r.body ? (r.body.length > 280 ? `<details><summary>Transcript · ${esc(r.body.slice(0, 110).replace(/\s+/g, ' '))}...</summary><div class="evb">${esc(r.body)}</div></details>` : `<div class="evb">${esc(r.body)}</div>`) : '<div class="muted small" style="margin-top:6px">No speech heard.</div>'}</div>`).join('') || '<p class="none">No recordings here yet.</p>'}`;
    return ctx.page({ title: 'Recordings · Nyyon CRM', css: CSS, body });
  },
};
