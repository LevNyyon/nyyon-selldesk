// MODULE stats: what the work turned into. Connection rate, the funnel, how calls ended, and the same numbers by agent,
// by project and by day. Filters: p (project), a (agent), d (today | yesterday | 7d | 30d | all).
// The funnel is an accordion: a click on a step opens, right under it, the leads in that step, each with the call, email
// or mark that put it there. The list is fetched when the step opens (the same URL with part=<step>, o=<offset>).
// Everything is counted from events when the page is read. What counts as connected or interested, and whose days these
// are, is the stats note (System, Rules). A desk keeps no outcome on a call: a call takes the mark made right after it.
import { esc, chip, link, pill, when, dur, evLabel, agentChips, leadName } from '../lib/ui.js';
import { tzMinutes } from '../lib/util.js';
import { note, agentFilter, agentSql } from '../lib/knowledge.js';
import { PROJECTS, projectName } from '../projects.js';

const DAY = 86400000, AGAIN = '_again', LIST = 200, COLS = ['Leads', 'Calls', 'Connected', 'Rate', 'Talk time', 'Emails', 'Replied', 'Booked'];
const list = v => Array.isArray(v) ? v : [];
const keys = v => `(${list(v).filter(k => /^[a-z0-9_]+$/.test(k)).map(k => `'${k}'`).join(',') || "''"})`; // checked: this is SQL
const num = v => (v || 0).toLocaleString('en-US'), pct = (a, b) => b ? `${Math.round(100 * a / b)}%` : '';
const span = s => s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round(s % 3600 / 60)}m` : `${Math.round((s || 0) / 60)}m`;
const bar = (v, of) => `<div class="track">${v > 0 ? `<i style="width:max(3px,${(100 * v / (of || 1)).toFixed(1)}%)"></i>` : ''}</div>`;

export const CSS = `.stat .steps{display:block;margin-top:2px}.hint{display:block;font-size:12px;line-height:1.35;color:var(--mute);margin-top:6px}.fun .hint{grid-column:1/-1;margin:-6px 0 0 14px}
.fun{display:grid;grid-template-columns:minmax(120px,190px) minmax(0,1fr) 56px minmax(0,170px);gap:12px 14px;align-items:center;font-size:14px}
.fun b{font:500 14px 'JetBrains Mono',ui-monospace,monospace;text-align:right}.fun .pill{margin-left:6px}
.acc{padding:8px 20px 16px}.step{border-bottom:1px solid var(--line)}.step summary{list-style:none;cursor:pointer;padding:13px 0}.step summary::-webkit-details-marker{display:none}
.step .nm::before{content:'';display:inline-block;border-left:5px solid var(--mute);border-top:4px solid transparent;border-bottom:4px solid transparent;margin-right:9px}
.step[open] .nm{font-weight:600}.step[open] .nm::before{transform:rotate(90deg);border-left-color:var(--ink)}.step summary:hover .nm{text-decoration:underline;text-underline-offset:3px}
.step .in{max-height:460px;overflow-y:auto;border:1px solid var(--line);border-radius:8px;margin:0 0 14px;background:var(--paper)}.step .in .none{padding:14px}.step .in .more{margin:12px 14px}
.track{height:10px;border-radius:5px;background:rgba(var(--grid),.07);overflow:hidden}.track i{display:block;height:100%;border-radius:5px;background:var(--ink)}
.tbl{padding:4px 16px;overflow-x:auto}.tbl table{width:100%;border-collapse:collapse;font-size:14px}
.tbl th{font:500 10px 'JetBrains Mono',ui-monospace,monospace;text-transform:uppercase;letter-spacing:.08em;color:var(--mute);text-align:right;padding:12px 8px 10px;white-space:nowrap}
.tbl td{padding:10px 8px;border-top:1px solid var(--line);text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.tbl th:first-child,.tbl td:first-child{text-align:left}
.rule{margin:14px 0 0}
.lrow{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.8fr) auto;gap:18px;align-items:center;border-top:1px solid var(--line);padding:12px 14px;text-decoration:none;color:var(--ink)}
.lrow:first-child{border-top:0}.lrow:hover{background:var(--card)}.lrow .said{font-size:14px;margin-top:3px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.lrow .tags{display:flex;gap:8px;align-items:center}
@media (max-width:760px){.lrow{grid-template-columns:1fr;gap:8px}}
@media (max-width:640px){.fun{grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) 40px;gap:12px 10px}.fun>.steps{display:none}}`;

// a step's leads are fetched the first time it opens; Show more fetches the next page into the same list
const SCRIPT = `const times=b=>b.querySelectorAll('time').forEach(t=>{const d=new Date(t.dateTime);if(!isNaN(d))t.textContent=d.toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})});
const part=async src=>{try{const r=await fetch(src,{credentials:'same-origin'});if(!r.ok||r.redirected)throw 0;return await r.text()}catch(e){return '<p class="none fail">Could not load this. Reload the page and try again.</p>'}};
document.querySelectorAll('details.step').forEach(d=>d.addEventListener('toggle',async()=>{const box=d.querySelector('.in');if(!d.open||box.dataset.on)return;box.dataset.on=1;box.innerHTML='<p class="none">Loading...</p>';box.innerHTML=await part(d.dataset.src);times(box);if(box.querySelector('.fail'))delete box.dataset.on}));
document.addEventListener('click',async e=>{const m=e.target.closest('button.more');if(!m)return;m.disabled=true;const t=document.createElement('div');t.innerHTML=await part(m.dataset.src);times(t);m.replaceWith(...t.childNodes)});`;

export default {
  slug: 'stats',
  name: 'Stats',
  nav: { label: 'Stats', href: '/stats' },

  async handle(req, env, ctx) {
    if (ctx.path !== '/stats' || ctx.method !== 'GET') return null;
    const { url } = ctx, p = url.searchParams, project = PROJECTS[p.get('p')] ? p.get('p') : '';
    const rules = await note(env, 'stats'), who = await agentFilter(env, url, project);
    // what a mark is called: a desk outcome, or a stage someone set by hand
    const labels = { ...Object.fromEntries((await note(env, 'stages')).map(s => [s.key, s.label])), ...await note(env, 'statuses') };
    // days are the days of the note's timezone; today = the instant today began there
    const off = tzMinutes(rules.timezone), today = Math.floor((Date.now() + off * 60000) / DAY) * DAY - off * 60000;
    const PERIODS = { today: ['Today', today], yesterday: ['Yesterday', today - DAY, today], '7d': ['7 days', today - 6 * DAY], '30d': ['30 days', today - 29 * DAY], all: ['All time'] };
    const d = PERIODS[p.get('d')] ? p.get('d') : '30d', [, since, until] = PERIODS[d];
    const where = ['1'], args = [];
    if (since) { where.push('e.at >= ?'); args.push(new Date(since).toISOString()); }
    if (until) { where.push('e.at < ?'); args.push(new Date(until).toISOString()); }
    if (project) { where.push('e.project = ?'); args.push(project); }

    // x = the events in scope, each with whose it is on our side (a reply is theirs whom the lead answered) and, for a call,
    // how it ended: the first desk mark its caller made on that lead after the call began, inside the window, with no later
    // call before it (a close made from the CRM is someone else's mark, never a call's outcome).
    // A call that was dialed again before anyone marked it is AGAIN; one with neither a mark nor a redial stays unmarked.
    // ponytail: paired at read time, a few index reads per call; store the outcome on the call at sync if All time gets slow
    const C = keys(rules.connected), B = keys(rules.booked), P = keys([...list(rules.interested), ...list(rules.booked)]);
    const mins = Math.min(1440, Math.max(1, Math.round(+rules.mark_within_minutes) || 120));
    const X = `WITH x AS MATERIALIZED (SELECT e.id, e.lead_id, e.project, e.kind, e.dir, e.auto, e.at, e.seconds,
      CASE WHEN e.dir = 'in' THEN (SELECT ${agentSql(who.agents, 'o')} FROM events o WHERE o.lead_id = e.lead_id AND o.dir IS NOT 'in' AND o.actor IS NOT NULL AND o.at <= e.at ORDER BY o.at DESC LIMIT 1) ELSE ${who.AGENT} END agent,
      CASE e.kind WHEN 'mark' THEN json_extract(e.meta, '$.outcome') WHEN 'call' THEN coalesce((SELECT json_extract(m.meta, '$.outcome') FROM events m WHERE m.lead_id = e.lead_id AND m.kind = 'mark' AND m.source != 'crm' AND m.actor IS e.actor AND m.at >= e.at
        AND julianday(m.at) - julianday(e.at) <= ${mins} / 1440.0 AND NOT EXISTS (SELECT 1 FROM events n WHERE n.lead_id = e.lead_id AND n.kind = 'call' AND n.at > e.at AND n.at <= m.at) ORDER BY m.at LIMIT 1),
        (SELECT '${AGAIN}' FROM events n WHERE n.lead_id = e.lead_id AND n.kind = 'call' AND n.at > e.at AND julianday(n.at) - julianday(e.at) <= ${mins} / 1440.0 LIMIT 1)) END outcome
      FROM events e WHERE ${where.join(' AND ')}) `;
    // The funnel, each step inside the one before it. One place says what puts a lead in a step: the counts use it, and so
    // does the list a click on the step opens.
    const STEPS = {
      worked: ['Leads worked', "dir IS NOT 'in'"],
      reached: ['Reached', `(kind = 'call' AND outcome IN ${C}) OR (dir = 'in' AND auto = 0) OR (kind = 'mark' AND outcome IN ${P})`],
      interested: ['Interested', `kind = 'mark' AND outcome IN ${P}`],
      booked: ['Call booked', `kind = 'mark' AND outcome IN ${B}`],
    };
    const M = `${Object.entries(STEPS).map(([k, [, hit]]) => `count(DISTINCT CASE WHEN ${hit} THEN lead_id END) ${k}`).join(', ')}, coalesce(sum(kind = 'call'), 0) calls,
      coalesce(sum(kind = 'call' AND outcome IN ${C}), 0) connected, coalesce(sum(CASE WHEN kind = 'call' AND outcome IN ${C} THEN seconds END), 0) talk,
      coalesce(sum(kind = 'email' AND dir = 'out'), 0) emails, count(DISTINCT CASE WHEN kind = 'email' AND dir = 'out' THEN lead_id END) emailed,
      count(DISTINCT CASE WHEN kind = 'email' AND dir = 'in' AND auto = 0 THEN lead_id END) replied`;
    const mine = who.agent ? 'agent = ?' : '1', run = (sql, ...more) => env.DB.prepare(X + sql).bind(...args, ...more), name = k => labels[k] || String(k).replace(/_/g, ' ');

    // one open step of the accordion: its leads, newest first, each with the latest thing that put it there (a call or an
    // email before a bare mark). A page of them, and a Show more button while there are more.
    const part = STEPS[p.get('part')] ? p.get('part') : '';
    if (part) {
      const skip = Math.max(0, +p.get('o') || 0);
      const rows = (await run(`SELECT q.n, q.kind, q.dir, q.at, q.seconds, q.outcome, e.actor, e.auto, e.title, substr(coalesce(e.body, ''), 1, 320) body, e.audio_src IS NOT NULL rec, l.id lead, l.company, l.name, l.email, l.project, l.category, l.city, l.state
        FROM (SELECT x.*, count(*) OVER (PARTITION BY lead_id) n, row_number() OVER (PARTITION BY lead_id ORDER BY (kind = 'mark'), at DESC) rn FROM x WHERE (${STEPS[part][1]}) AND ${mine}) q
        JOIN events e ON e.id = q.id JOIN leads l ON l.id = q.lead_id WHERE q.rn = 1 ORDER BY q.at DESC, q.lead_id LIMIT ${LIST + 1} OFFSET ?`, ...who.args, skip).all()).results;
      const said = r => r.kind === 'call' && !r.body ? (r.rec ? 'Recorded, no speech heard' : 'Not recorded') : r.body.replace(/\s+/g, ' ');
      const html = rows.slice(0, LIST).map(r => `<a class="lrow" href="/l/${r.lead}"><div><div class="t">${esc(leadName(r))}</div><div class="muted small">${esc([r.company && r.name, r.category, [r.city, r.state].filter(Boolean).join(', ')].filter(Boolean).join(' · '))}</div></div>
<div><div class="micro">${esc([evLabel(r), r.actor, dur(r.seconds), r.kind === 'call' && r.outcome && r.outcome !== AGAIN ? name(r.outcome) : ''].filter(Boolean).join(' · '))} · ${when(r.at)}</div><div class="said">${r.title ? `<b>${esc(r.title)}</b> ` : ''}${esc(said(r))}</div></div>
<div class="tags">${r.n > 1 ? `<span class="steps">+${r.n - 1} more</span>` : ''}${pill(projectName(r.project))}</div></a>`).join('');
      return new Response((html || (skip ? '' : '<p class="none">Nobody in this step.</p>')) + (rows.length > LIST ? `<button class="ghost more" data-src="${esc(link(url, { o: String(skip + LIST) }))}">Show more</button>` : ''),
        { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }

    const [[t], ends, agents, projects, days] = (await env.DB.batch([
      run(`SELECT ${M} FROM x WHERE ${mine}`, ...who.args),
      run(`SELECT coalesce(outcome, '') k, count(*) n FROM x WHERE kind = 'call' AND ${mine} GROUP BY 1 ORDER BY 2 DESC`, ...who.args),
      run(`SELECT agent g, ${M} FROM x WHERE agent IS NOT NULL GROUP BY 1 ORDER BY worked DESC`), // every agent, whoever is picked: the table is also the way to switch
      run(`SELECT project g, ${M} FROM x WHERE ${mine} GROUP BY 1 ORDER BY worked DESC`, ...who.args),
      run(`SELECT date(at, '${off} minutes') g, ${M} FROM x WHERE ${mine} GROUP BY 1 ORDER BY 1 DESC LIMIT 31`, ...who.args),
    ])).map(r => r.results);

    // a hint on every number: what exactly is counted, and what it tells. The Interested one names the marks in the stats note.
    const HINT = { worked: 'Leads we called, emailed or marked: ground covered.', reached: 'Leads who picked up or wrote back: real contact.',
      interested: `Leads marked ${esc(new Intl.ListFormat('en', { type: 'disjunction' }).format(list(rules.interested).map(name)))}: real demand.`, booked: 'Leads who booked a call: the end of the funnel.' };
    const tile = (label, value, hint, sub = '') => `<div class="stat"><span class="micro">${label}</span><b>${value}</b>${sub ? `<span class="steps">${sub}</span>` : ''}<span class="hint">${hint}</span></div>`;
    const steps = Object.entries(STEPS).map(([k, [label]]) => [k, label, t[k]]);
    const top = Math.max(1, ...ends.map(e => e.n)), connected = new Set(list(rules.connected));
    const table = (first, rows, cell) => rows.length ? `<div class="card tbl"><table><thead><tr><th>${first}</th>${COLS.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr><td>${cell(r.g)}</td>${
      [num(r.worked), num(r.calls), num(r.connected), pct(r.connected, r.calls), r.talk ? span(r.talk) : '', num(r.emails), num(r.replied), num(r.booked)].map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="none">Nothing in this period.</p>';

    const body = `<h1>Stats</h1><p class="muted">What the calls and emails turned into${project ? ` on ${esc(projectName(project))}` : ''}${who.agent ? `, ${esc(who.agent)} only` : ''}. Days are ${esc(off ? String(rules.timezone).split('/').pop().replace(/_/g, ' ') : 'UTC')} days.</p>
<div class="chips" style="margin-top:16px"><span class="micro">Project</span>${chip(url, { p: '' }, 'All', !project)}${Object.entries(PROJECTS).map(([k, v]) => chip(url, { p: k }, v.name, project === k)).join('')}</div>
${agentChips(url, who, false)}
<div class="chips"><span class="micro">Period</span>${Object.entries(PERIODS).map(([k, [label]]) => chip(url, { d: k === '30d' ? '' : k }, label, d === k)).join('')}</div>
<div class="stats">${tile('Calls', num(t.calls), 'Every call dialed: how much outreach was done.')}${tile('Connected', num(t.connected), 'Calls where a person picked up: real conversations.')}${tile('Connection rate', pct(t.connected, t.calls) || 'n/a', 'Connected out of all calls: how reachable the list is.', t.calls ? `${num(t.connected)} of ${num(t.calls)} calls` : 'no calls')}
${tile('Talk time', span(t.talk), 'Time spent on connected calls: depth of conversations.')}${tile('Emails sent', num(t.emails), 'Every email we sent: written outreach done.', t.emailed ? `to ${num(t.emailed)} leads` : '')}${tile('Replied', num(t.replied), 'Leads who wrote back by email: how the message lands.', t.emailed ? `${pct(t.replied, t.emailed)} of leads emailed` : '')}${tile('Call booked', num(t.booked), 'Leads who booked a call: the goal of the work.')}</div>
<div class="sech">Funnel</div><div class="card acc">${steps.map(([k, label, v], i) => `<details class="step" data-src="${esc(link(url, { part: k }))}"><summary class="fun"><span class="nm">${label}</span>${bar(v, t.worked)}<b>${num(v)}</b><span class="steps">${i && steps[i - 1][2] ? `${pct(v, steps[i - 1][2])} of ${steps[i - 1][1].toLowerCase()}` : ''}</span><span class="hint">${HINT[k]}</span></summary><div class="in"></div></details>`).join('')}
<p class="steps rule">Click a step to open its leads under it.</p></div>
<div class="sech">How calls ended</div>${t.calls ? `<div class="card"><div class="fun">${ends.map(e => `<span>${esc(e.k === AGAIN ? 'Called again right away' : e.k ? name(e.k) : 'Not marked')}${connected.has(e.k) ? '<span class="pill good">Connected</span>' : ''}</span>${bar(e.n, top)}<b>${num(e.n)}</b><span class="steps">${pct(e.n, t.calls)} of calls</span>`).join('')}</div>
<p class="steps rule">A call ends the way its caller marked the lead right after it. Which marks count as connected is a rule on <a href="/system#rules">System</a>.</p></div>` : '<p class="none">No calls in this period.</p>'}
<div class="sech">By agent</div>${table('Agent', agents, g => `<a href="${esc(link(url, { a: g }))}">${esc(g)}</a>`)}
${project ? '' : `<div class="sech">By project</div>${table('Project', projects, g => `<a href="${esc(link(url, { p: g }))}">${esc(projectName(g))}</a>`)}`}
<div class="sech">By day${days.length === 31 ? ' · the latest 31' : ''}</div>${table('Day', days, g => g ? new Date(`${g}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '')}`;
    return ctx.page({ title: 'Stats · Nyyon CRM', css: CSS, script: SCRIPT, body });
  },
};
