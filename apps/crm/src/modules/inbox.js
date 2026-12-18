// MODULE inbox: Conversations, the landing page. Every lead anything happened with, across all projects, latest first.
// Filters live in the query string, so any view is a link: p (project), a (agent), view (active | reply | due | all), stage,
// ch (call | rec | email | message), q (search in the lead and in every transcript and email), o (offset).
import { esc, when, pill, chip, link, evLabel, agentChips, leadName } from '../lib/ui.js';
import { note, stageSql, agentFilter } from '../lib/knowledge.js';
import { PROJECTS, projectName } from '../projects.js';

const PAGE = 100;
const VIEWS = { active: ['With activity', 'l.n_events > 0'], reply: ['Needs reply', "l.last_dir = 'in'"], due: ['Due', "l.next_at <= date('now')"], all: ['Every lead', '1'] };
const CHANNELS = { call: ['Calls', 'l.n_calls > 0'], rec: ['Recordings', 'l.n_rec > 0'], email: ['Emails', 'l.n_emails > 0'], message: ['WhatsApp', 'l.n_msgs > 0'] };
const SEARCH = ['name', 'company', 'email', 'email2', 'phone', 'city', 'category', 'note'];
const plural = (n, word) => n ? `${n} ${word}${n === 1 ? '' : 's'}` : '';

export const CSS = `.lrow{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr) auto;gap:18px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:0 0 8px;text-decoration:none;color:var(--ink)}
.lrow:hover{border-color:var(--ink)}.lrow .last{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.lrow .tags{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;max-width:240px}
.find{display:flex;gap:8px;margin:14px 0 18px}.find input{flex:1}
@media (max-width:760px){.lrow{grid-template-columns:1fr;gap:8px}.lrow .tags{justify-content:flex-start;max-width:none}}`;

export const leadRow = (l, stages) => {
  const st = stages.find(s => s.key === l.stage) || { label: l.stage };
  const counts = [plural(l.n_calls, 'call'), plural(l.n_rec, 'recording'), plural(l.n_emails, 'email'), plural(l.n_msgs, 'message')].filter(Boolean).join(' · ');
  return `<a class="lrow" href="/l/${l.id}">
<div><div class="t">${esc(leadName(l))}</div><div class="muted small">${esc([l.company && l.name, l.category, [l.city, l.state].filter(Boolean).join(', ')].filter(Boolean).join(' · '))}</div></div>
<div>${l.last_at ? `<div class="last"><span class="micro">${esc(evLabel({ kind: l.last_kind, dir: l.last_dir }))}${l.last_actor ? ` · ${esc(l.last_actor)}` : ''}</span> ${esc(l.last_text || '')}</div>` : '<div class="muted small">Nothing yet</div>'}
<div class="steps">${[when(l.last_at), esc(counts), l.status_label && l.status_label !== st.label ? `desk: ${esc(l.status_label)}` : '', l.next_at ? `next touch ${esc(l.next_at)}` : ''].filter(Boolean).join(' · ')}</div></div>
<div class="tags">${l.urgent ? pill('Urgent', 'hot') : ''}${l.last_dir === 'in' ? pill('Needs reply', 'warm') : ''}${pill(projectName(l.project))}${pill(st.label, st.tone || '')}</div></a>`;
};

export default {
  slug: 'inbox',
  name: 'Conversations',
  nav: { label: 'Conversations', href: '/' },

  async handle(req, env, ctx) {
    if (ctx.path !== '/' || ctx.method !== 'GET') return null;
    const { url } = ctx, p = url.searchParams, stages = await note(env, 'stages'), STAGE = stageSql(stages);
    const project = PROJECTS[p.get('p')] ? p.get('p') : '', view = VIEWS[p.get('view')] ? p.get('view') : 'active';
    const stage = stages.some(s => s.key === p.get('stage')) ? p.get('stage') : '', ch = CHANNELS[p.get('ch')] ? p.get('ch') : '';
    const q = (p.get('q') || '').trim().slice(0, 40), off = Math.max(0, +p.get('o') || 0); // D1 caps a LIKE pattern at 50 bytes

    // the scope every number on the page shares: the project, and the leads one agent worked when an agent is picked
    const who = await agentFilter(env, url, project);
    const scope = (project ? 'l.project = ?' : '1') + who.where, scopeArgs = [...(project ? [project] : []), ...who.args];
    const sums = (await env.DB.prepare(`SELECT ${STAGE} stage, count(*) n, sum(l.n_events > 0) active, sum(l.last_dir = 'in') reply, sum(l.next_at <= date('now')) due,
      sum(l.n_calls) calls, sum(l.n_rec) rec, sum(l.n_emails) emails, sum(l.n_msgs) msgs FROM leads l WHERE ${scope} GROUP BY 1`).bind(...scopeArgs).all()).results;
    const total = k => sums.reduce((a, r) => a + (r[k] || 0), 0), inStage = k => sums.find(r => r.stage === k)?.n || 0;

    const where = [scope, VIEWS[view][1]], args = [...scopeArgs];
    if (stage) { where.push(`${STAGE} = ?`); args.push(stage); }
    if (ch) where.push(CHANNELS[ch][1]);
    // ponytail: LIKE scans, fine for a few thousand leads and events; move to FTS5 when a search takes a second
    if (q) { where.push(`(${SEARCH.map(c => `l.${c} LIKE ?`).join(' OR ')} OR EXISTS (SELECT 1 FROM events e WHERE e.lead_id = l.id AND (e.title LIKE ? OR e.body LIKE ?)))`); args.push(...Array(SEARCH.length + 2).fill(`%${q}%`)); }
    const rows = (await env.DB.prepare(`SELECT l.*, ${STAGE} stage FROM leads l WHERE ${where.join(' AND ')} ORDER BY l.last_at DESC NULLS LAST, l.id LIMIT ${PAGE + 1} OFFSET ?`).bind(...args, off).all()).results;

    const stat = (label, n, href) => `<a class="stat" href="${esc(href)}"><span class="micro">${label}</span><b>${n.toLocaleString('en-US')}</b></a>`;
    const synced = (await env.DB.prepare("SELECT max(synced_at) t FROM sources WHERE kind = 'desk'").first())?.t;
    const body = `<h1>Conversations</h1><p class="muted">Everything said, written and marked on the sales desks${project ? `, ${esc(projectName(project))} only` : ''}${who.agent ? `, the leads ${esc(who.agent)} worked` : ''}.${synced ? ` <a class="steps" href="/system">Desks synced ${when(synced)}</a>` : ''}</p>
<div class="stats">${stat('With activity', total('active'), link(url, { view: '', stage: '', ch: '' }))}${stat('Needs reply', total('reply'), link(url, { view: 'reply', stage: '', ch: '' }))}${stat('Calls', total('calls'), link(url, { ch: 'call', view: '', stage: '' }))}
${stat('Recordings', total('rec'), '/recordings' + (project ? `?p=${project}` : ''))}${stat('Emails', total('emails'), link(url, { ch: 'email', view: '', stage: '' }))}${stat('Call booked', inStage('booked'), link(url, { stage: 'booked', view: 'all', ch: '' }))}</div>
<div class="chips"><span class="micro">Project</span>${chip(url, { p: '' }, 'All', !project)}${Object.entries(PROJECTS).map(([k, v]) => chip(url, { p: k }, v.name, project === k)).join('')}</div>
${agentChips(url, who)}
<div class="chips"><span class="micro">Show</span>${Object.entries(VIEWS).map(([k, [label]]) => chip(url, { view: k === 'active' ? '' : k }, `${label} ${k === 'all' ? total('n') : total(k)}`, view === k)).join('')}</div>
<div class="chips"><span class="micro">Stage</span>${chip(url, { stage: '' }, 'Any', !stage)}${[...stages].sort((a, b) => (a.col || 9) - (b.col || 9)).map(s => chip(url, { stage: s.key, view: 'all' }, `${s.label} ${inStage(s.key)}`, stage === s.key)).join('')}</div>
<div class="chips"><span class="micro">Channel</span>${chip(url, { ch: '' }, 'Any', !ch)}${Object.entries(CHANNELS).map(([k, [label]]) => chip(url, { ch: k }, label, ch === k)).join('')}</div>
<form class="find" method="get" action="/">${['p', 'a', 'view', 'stage', 'ch'].map(k => p.get(k) ? `<input type="hidden" name="${k}" value="${esc(p.get(k))}">` : '').join('')}
<input type="search" name="q" value="${esc(q)}" placeholder="Search a name, a company, a phone, or any word said in a call or an email" aria-label="Search"><button>Search</button></form>
${rows.slice(0, PAGE).map(l => leadRow(l, stages)).join('') || '<p class="none">Nothing here yet.</p>'}
<div class="row" style="margin-top:14px">${off ? `<a class="pill" href="${esc(link(url, { o: String(Math.max(0, off - PAGE) || '') }))}">Newer</a>` : ''}${rows.length > PAGE ? `<a class="pill" href="${esc(link(url, { o: String(off + PAGE) }))}">Older</a>` : ''}</div>`;
    return ctx.page({ title: 'Conversations · Nyyon CRM', css: CSS, body });
  },
};
