// MODULE pipeline: lead status as a board. One column per stage (the stages note decides which lead is where),
// newest activity on top. Leads nobody touched yet are a number, not a column. Filters: p (project), a (agent).
// A card dragged onto another column is a stage set by hand: the same POST the Stage box on a lead's page makes.
// The layout (the cards "look unreadable" with a dozen stages squeezed into the page): a column keeps a
// width a card reads at, the board is as wide as the window and scrolls sideways, and a stage nobody is in is a slim
// strip, still a column to drop on.
// A column shows its newest leads. "All N in X" under it shows the column in full, in place (it "should add
// them to the column not open a separate screen"). all=<stage,stage> in the address names the columns drawn in full, so a
// reload (a drop makes one) keeps them open.
import { esc, when, chip, link, evLabel, agentChips, leadName } from '../lib/ui.js';
import { note, stageSql, agentFilter } from '../lib/knowledge.js';
import { PROJECTS, projectName, sourceById } from '../projects.js';

// ponytail: a column in full is drawn whole, up to FULL cards (past that its foot links to the list); load it in parts as it
// scrolls if a stage ever holds more
const PER_COLUMN = 25, FULL = 2000;
// The drag. A link drags natively; a drop on another column posts the stage, then the page is read again. The answer is
// the redirect to the lead's page, which carries err= when nothing was saved (lead.js). A stage that also marks the desk
// asks first, after the drop is over: only the desk can open such a lead again. The board also remembers how far it was
// scrolled sideways (this tab only), so the reload after a drop, or a look at a lead and back, lands on the same columns.
// ponytail: native drag and drop, so a mouse only; on a phone the Stage box on the lead's page is the way
// "All N in X" and "Show the newest 25 only": the same page is asked for with that column in the other state, and only
// that column is swapped in. The address is kept in step. If the page cannot be read the link is simply followed.
// ponytail: asks for the whole page and keeps one column; give the page a one column answer if it ever gets heavy
const SCRIPT = `let card=null;const cols=document.querySelectorAll('.col'),err=document.getElementById('dragerr'),pipe=document.querySelector('.pipe');
try{pipe.scrollLeft=+sessionStorage.pipeX||0;pipe.onscroll=()=>{sessionStorage.pipeX=pipe.scrollLeft}}catch(x){}
const times=b=>b.querySelectorAll('time').forEach(t=>{const d=new Date(t.dateTime);if(!isNaN(d))t.textContent=d.toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})});
pipe.addEventListener('click',async e=>{const a=e.target.closest('a[data-swap]');if(!a)return;e.preventDefault();const col=a.closest('.col'),u=new URL(location.href),open=new Set((u.searchParams.get('all')||'').split(',').filter(Boolean));
col.hasAttribute('data-full')?open.delete(col.dataset.stage):open.add(col.dataset.stage);open.size?u.searchParams.set('all',[...open].join(',')):u.searchParams.delete('all');a.classList.add('busy');
try{const r=await fetch(u,{credentials:'same-origin'}),neu=r.ok&&!r.redirected&&new DOMParser().parseFromString(await r.text(),'text/html').querySelector('.col[data-stage="'+col.dataset.stage+'"]');if(!neu)throw 0;
col.innerHTML=neu.innerHTML;col.className=neu.className;col.toggleAttribute('data-full',neu.hasAttribute('data-full'));times(col);history.replaceState(null,'',u);if(!neu.hasAttribute('data-full'))pipe.scrollIntoView()}catch(x){location.href=u}});
const move=async(c,col)=>{if(col.dataset.desk&&c.hasAttribute('data-desk')&&!confirm(col.dataset.desk))return;c.classList.add('busy');let bad='';
try{const r=await fetch(c.pathname+'/stage',{method:'POST',body:new URLSearchParams({stage:col.dataset.stage})});bad=r.ok?new URL(r.url).searchParams.get('err')||'':'Not saved, the server answered '+r.status+'.'}catch(x){bad='Not saved. Check the connection and try again.'}
if(bad){c.classList.remove('busy');err.textContent=bad;err.hidden=false}else location.reload()};
pipe.addEventListener('dragstart',e=>{const c=e.target.closest&&e.target.closest('.tcard');if(!c)return;card=c;c.classList.add('drag');e.dataTransfer.effectAllowed='move';e.dataTransfer.setDragImage(c,e.offsetX,e.offsetY)});
pipe.addEventListener('dragend',()=>{if(card)card.classList.remove('drag');card=null;cols.forEach(x=>x.classList.remove('over'))});
cols.forEach(col=>{const can=()=>card&&card.parentNode!==col;
col.ondragover=e=>{if(can()){e.preventDefault();e.dataTransfer.dropEffect='move';col.classList.add('over')}};
col.ondragleave=e=>{if(!col.contains(e.relatedTarget))col.classList.remove('over')};
col.ondrop=e=>{if(!can())return;e.preventDefault();const c=card;setTimeout(()=>move(c,col))}});`;
export const CSS = `.pipe{display:flex;gap:12px;overflow-x:auto;margin:18px calc(50% - 50vw + 16px) 0;padding-bottom:14px;scroll-margin-top:72px}
.col{flex:1 0 min(264px,80vw);max-width:360px;min-width:0;border:1px solid var(--line);border-radius:10px;padding:10px;background:rgba(var(--grid),.02)}
.col:first-child{margin-left:auto}.col:last-child{margin-right:auto}
.colh{display:flex;justify-content:space-between;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;text-transform:uppercase;letter-spacing:.14em;color:var(--mute);padding:2px 4px}
.col.slim{flex:0 0 44px;padding:10px 0;display:flex;justify-content:center}
.col.slim .colh{writing-mode:vertical-rl;justify-content:flex-start;gap:10px;padding:4px 0;white-space:nowrap}
.tcard{display:block;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px;margin-top:8px;text-decoration:none;color:var(--ink)}.tcard:hover{border-color:var(--ink)}
.tcard .micro{margin-bottom:4px}.tt{font-weight:500;font-size:14px;line-height:1.4;margin:0 0 6px;overflow-wrap:anywhere}
.tl{font-size:12.5px;color:var(--mute);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-bottom:8px;overflow-wrap:anywhere}
.more{display:block;font-size:12px;color:var(--mute);padding:10px 4px 2px}
.col.over{border-color:var(--ink);background:rgba(var(--grid),.06)}.tcard.drag{opacity:.4}.tcard.busy,.more.busy{opacity:.5;pointer-events:none}`;

export default {
  slug: 'pipeline',
  name: 'Pipeline',
  nav: { label: 'Pipeline', href: '/pipeline' },

  async handle(req, env, ctx) {
    if (ctx.path !== '/pipeline' || ctx.method !== 'GET') return null;
    const { url } = ctx, project = PROJECTS[url.searchParams.get('p')] ? url.searchParams.get('p') : '';
    // the rules keep their own order (first match wins); only the columns are sorted
    const rules = await note(env, 'stages'), statuses = await note(env, 'statuses'), STAGE = stageSql(rules), stages = [...rules].sort((a, b) => (a.col || 9) - (b.col || 9));
    const who = await agentFilter(env, url, project);
    const scope = (project ? 'l.project = ?' : '1') + who.where, args = [...(project ? [project] : []), ...who.args];
    const counts = Object.fromEntries((await env.DB.prepare(`SELECT ${STAGE} stage, count(*) n FROM leads l WHERE ${scope} GROUP BY 1`).bind(...args).all()).results.map(r => [r.stage, r.n]));
    // the fallback stage (nobody touched them) is the one no lead with activity or a status can be in: shown as a number
    const idle = stages.find(s => !s.status?.length && !s.replied && !s.touched)?.key, cols = stages.filter(s => s.key !== idle);
    // all = the columns drawn in full, each named once and only if it is a column
    const open = [...new Set((url.searchParams.get('all') || '').split(','))].filter(k => cols.some(s => s.key === k));
    const cap = open.length ? `CASE WHEN stage IN (${open.map(() => '?').join(', ')}) THEN ${FULL} ELSE ${PER_COLUMN} END` : PER_COLUMN;
    // ponytail: one window query for every column; fine while the touched leads are in the low thousands
    const cards = (await env.DB.prepare(`SELECT * FROM (SELECT l.id, l.project, l.source, l.name, l.company, l.email, l.last_at, l.last_kind, l.last_dir, l.last_text, l.status_label, l.next_at, l.urgent, ${STAGE} stage,
      row_number() OVER (PARTITION BY ${STAGE} ORDER BY l.last_at DESC NULLS LAST, l.id) rn FROM leads l WHERE ${scope}) WHERE stage != ? AND rn <= ${cap} ORDER BY rn`).bind(...args, idle || '', ...open).all()).results;
    const q = (project ? `&p=${project}` : '') + (who.agent ? `&a=${encodeURIComponent(who.agent)}` : '');
    // a lead that lives on a desk: a drop on a stage whose rule carries desk (Closed) marks it there too, so that drop asks first
    const onDesk = c => { const src = sourceById(c.source); return src?.kind === 'desk' && src.id === c.source; };
    const allUrl = keys => esc(link(url, { all: keys.join(',') }));
    const body = `<h1>Pipeline</h1><p class="muted">Where every lead${who.agent ? ` ${esc(who.agent)} worked` : ''} stands${project ? ` on ${esc(projectName(project))}` : ', all projects'}.${idle && !who.agent ? ` <a href="/?view=all&stage=${idle}${q}">${(counts[idle] || 0).toLocaleString('en-US')} not contacted yet</a>.` : ''} Drag a lead to another column to change its stage.</p>
<div class="chips" style="margin-top:16px"><span class="micro">Project</span>${chip(url, { p: '' }, 'All', !project)}${Object.entries(PROJECTS).map(([k, v]) => chip(url, { p: k }, v.name, project === k)).join('')}</div>
${agentChips(url, who)}
<p class="note bad" id="dragerr" role="alert" hidden></p>
<div class="pipe">${cols.map(s => {
    const mine = cards.filter(c => c.stage === s.key), n = counts[s.key] || 0, full = open.includes(s.key);
    // under the cards: the way to the whole column, or back to its newest; a column past FULL also points at the list
    const foot = full
      ? `${n > PER_COLUMN ? `<a class="more" data-swap href="${allUrl(open.filter(k => k !== s.key))}">Show the newest ${PER_COLUMN} only</a>` : ''}${n > mine.length ? `<a class="more" href="/?view=all&stage=${s.key}${q}">These are the newest ${mine.length.toLocaleString('en-US')}. All ${n.toLocaleString('en-US')} are in the list</a>` : ''}`
      : n > mine.length ? `<a class="more" data-swap href="${allUrl([...open, s.key])}">All ${n} in ${esc(s.label)}</a>` : '';
    const ask = s.desk ? `${s.label} also marks the lead ${statuses[s.desk] || s.desk} on its desk. Only the desk can open it again. Move it?` : '';
    return `<section class="col${n ? '' : ' slim'}" data-stage="${esc(s.key)}"${full ? ' data-full' : ''}${ask ? ` data-desk="${esc(ask)}"` : ''}><div class="colh"><span>${esc(s.label)}</span><span>${n}</span></div>${mine.map(c => `<a class="tcard" href="/l/${c.id}"${onDesk(c) ? ' data-desk' : ''}>
${project ? '' : `<div class="micro">${esc(projectName(c.project))}</div>`}<div class="tt">${esc(leadName(c))}</div>
<div class="tl">${c.last_at ? `${esc(evLabel({ kind: c.last_kind, dir: c.last_dir }))}: ${esc(c.last_text || '')}` : esc(c.status_label || '')}</div>
<div class="row spread"><span class="steps">${when(c.last_at)}</span>${c.urgent ? '<span class="pill hot">Urgent</span>' : c.last_dir === 'in' ? '<span class="pill warm">Needs reply</span>' : c.next_at ? `<span class="steps">next ${esc(c.next_at)}</span>` : ''}</div></a>`).join('')}
${foot}</section>`;
  }).join('')}</div>`;
    return ctx.page({ title: 'Pipeline · Nyyon CRM', css: CSS, script: SCRIPT, body });
  },
};
