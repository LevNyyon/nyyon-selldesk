// MODULE devdesk: the dev agent's desk, the same board as support.nyyon.com, pointed at this product itself.
// Someone writes what they want changed; the dev agent (dev/ in this repo, run by a Claude session) builds it, ships it
// and answers here. Small changes go straight to live. A change to the database, to who can log in, to what the product
// sends out or to a guardrail first waits here as "Needs your approval" with the plan. Every shipped request can be put
// back as it was with one button.
//
// Made to be copied into another product (a sales desk, any Worker): take this file, migrations/0002_devdesk.sql and the
// dev/ folder. It needs env.DB, the files gateway (screenshots), and ctx { path, method, url, me, page, notify, base }.
// me = { email, admin }: anyone logged in may ask, answer and put a change back; only an admin (an owner) may approve.
import { esc, when, go } from '../lib/ui.js';
import { now } from '../lib/util.js';
import { GATEWAYS } from '../gateways/index.js';
import { logEvent } from '../lib/events.js';

const ROOT = '/requests';
// what the person sees for each status: [label, the line under "Updates"]
const STATUS = {
  new: ['Received', 'In the queue. The dev agent picks it up within a few minutes.'],
  approval: ['Needs approval', 'This one changes more than the screen. An owner reads the plan, then approves it or answers below to change it.'],
  approved: ['Approved', 'Approved. It is built next.'],
  working: ['Building', 'Being built right now.'],
  question: ['Question for you', 'One detail is missing. Answer below.'],
  held: ['Held', 'A guardrail stopped this one. The last update says why.'],
  live: ['Live', 'Done and live.'],
  undo: ['Putting it back', 'Restoring the version from before this change.'],
  undone: ['Put back', 'The product is back to how it was before this change.'],
  closed: ['Closed', ''],
};
const STAGES = [['Requested', ['new', 'question', 'held', 'approval']], ['Building', ['working', 'undo', 'approved']], ['Complete', ['live', 'undone', 'closed']]];
const TONE = { live: 'good', undone: 'good', working: 'warm', question: 'warm', undo: 'warm', approval: 'warm', held: 'hot' };
const SHOT_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const rand = () => [...crypto.getRandomValues(new Uint8Array(9))].map(b => b.toString(36).padStart(2, '0')).join('');

export const CSS = `.pipe{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;align-items:start}
.col{border:1px solid var(--line);border-radius:10px;padding:10px;background:rgba(var(--grid),.02)}
.colh{display:flex;justify-content:space-between;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;text-transform:uppercase;letter-spacing:.14em;color:var(--mute);padding:2px 4px}
.tcard{display:block;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px;margin-top:8px;text-decoration:none;color:var(--ink)}.tcard:hover{border-color:var(--ink)}
.tt{font-weight:500;font-size:14px;line-height:1.4;margin:0 0 10px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.card.text{white-space:pre-wrap;font-size:14px}
.stages{display:flex;list-style:none;padding:0;margin:28px 0 8px}
.stages li{flex:1;position:relative;padding-top:22px;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;text-transform:uppercase;letter-spacing:.1em;color:var(--mute)}
.stages li::before{content:'';position:absolute;top:6px;left:0;right:0;height:2px;background:var(--line)}
.stages li::after{content:'';position:absolute;top:0;left:0;width:14px;height:14px;border-radius:50%;background:var(--card);border:2px solid var(--line);box-sizing:border-box}
.stages li.done,.stages li.on{color:var(--ink)}.stages li.done::before{background:var(--ink)}.stages li.done::after{background:var(--ink);border-color:var(--ink)}.stages li.on::after{border-color:var(--ink)}
.msg{white-space:pre-wrap;margin:14px 0;padding-left:12px;border-left:2px solid var(--line);font-size:14px;overflow-wrap:anywhere}.msg.agent{border-color:var(--ink)}
.msg b{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:var(--mute);font-weight:500;display:block;margin-bottom:3px}
form.inline{display:inline}
.attach{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--mute);cursor:pointer;border:1px dashed var(--line);border-radius:8px;padding:6px 11px;background:var(--card)}
.attach:hover,.attach.has{color:var(--ink);border-color:var(--ink)}
.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px}.shots img{width:100%;height:120px;object-fit:cover;display:block;border:1px solid var(--line);border-radius:8px;background:var(--card)}
@media (max-width:760px){.pipe{grid-template-columns:1fr}}`;
// a screenshot can be pasted straight into the box
const SCRIPT = `document.querySelectorAll('form').forEach(f=>{const i=f.querySelector('input[type=file]'),t=f.querySelector('textarea'),l=f.querySelector('.attach');if(!i)return;
const show=()=>{const n=i.files.length;l.classList.toggle('has',n>0);l.querySelector('span').textContent=n?n+(n>1?' screenshots':' screenshot')+' added':'Add screenshots'};i.onchange=show;
t&&t.addEventListener('paste',e=>{const imgs=[...(e.clipboardData?.files||[])].filter(x=>x.type.startsWith('image/'));if(!imgs.length)return;e.preventDefault();const d=new DataTransfer();[...i.files,...imgs].slice(0,4).forEach(x=>d.items.add(x));i.files=d.files;show()})});`;
const CLIP = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15.5 7"/></svg>';
const SHOTS = `<label class="attach">${CLIP}<span>Add screenshots</span><input type="file" name="shots" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden></label>`;

const say = (env, id, who, text) => env.DB.prepare('INSERT INTO dev_messages (request_id, who, text, at) VALUES (?, ?, ?, ?)').bind(id, who, String(text).slice(0, 8000), now()).run();
const setStatus = (env, id, status) => env.DB.prepare('UPDATE dev_requests SET status = ?, updated_at = ? WHERE id = ?').bind(status, now(), id).run();

// up to 4 images per post, 8 MB each
async function saveShots(env, id, form) {
  const files = form.getAll('shots').filter(f => f && typeof f === 'object' && f.size > 0 && f.size <= 8 << 20 && SHOT_TYPES[f.type]).slice(0, 4);
  for (const f of files) {
    const key = `dev/${id}/${rand()}.${SHOT_TYPES[f.type]}`;
    await GATEWAYS.files.call(env, { op: 'put', key, body: await f.arrayBuffer(), type: f.type });
    await env.DB.prepare('INSERT INTO dev_files (request_id, key, name, type, size, at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, key, String(f.name || 'screenshot').slice(0, 120), f.type, f.size, now()).run();
  }
}

async function create(env, email, text) {
  const [first, ...rest] = text.split('\n'), t = now();
  const title = first.slice(0, 120), body = ((first.length > 120 ? first.slice(120) + '\n' : '') + rest.join('\n')).trim() || null;
  const r = await env.DB.prepare("INSERT INTO dev_requests (email, title, body, status, created_at, updated_at) VALUES (?, ?, ?, 'new', ?, ?) RETURNING id").bind(email, title, body, t, t).first();
  await logEvent(env, 'dev.requested', email, { id: r.id, title });
  return r.id;
}

function board(ctx, rows, flash) {
  const pipe = `<div class="pipe">${STAGES.map(([label, list]) => {
    const items = rows.filter(r => list.includes(r.status));
    return `<section class="col"><div class="colh"><span>${label}</span><span>${items.length}</span></div>${items.map(r => `<a class="tcard" href="${ROOT}/${r.id}"><div class="tt">${esc(r.title)}</div>
<div class="row spread"><span class="pill ${TONE[r.status] || ''}">${esc((STATUS[r.status] || [r.status])[0])}</span><span class="steps">${when(r.live_at || r.updated_at)}</span></div></a>`).join('') || '<div class="none">Nothing here</div>'}</section>`;
  }).join('')}</div>`;
  return ctx.page({ title: 'Requests · Nyyon CRM', css: CSS, script: SCRIPT, body: `<h1>Requests</h1>
<p class="muted">Ask for anything you want changed, added or fixed in the CRM. The dev agent builds it and answers here.</p>
<div class="sech">Ask the dev agent</div><div class="card"><form method="post" action="${ROOT}" enctype="multipart/form-data">
<textarea name="text" required maxlength="8000" placeholder="For example: show the caller's name on every row, or add a filter for leads with a call back due this week"></textarea>
<div class="row spread" style="margin-top:10px">${SHOTS}<button>Send to the dev agent</button></div>
<div class="muted small" style="margin-top:10px">Paste a screenshot straight into the box, or attach one. Screen changes and fixes go live on their own. Anything that changes the database, who can log in or what gets sent out waits for your approval first. Every change can be put back.</div></form>
${flash ? `<p class="note ok">${esc(flash)}</p>` : ''}</div>
<div class="sech">All requests</div>${pipe}` });
}

async function task(env, ctx, r) {
  const msgs = (await env.DB.prepare('SELECT * FROM dev_messages WHERE request_id = ? ORDER BY id').bind(r.id).all()).results;
  const shots = (await env.DB.prepare('SELECT id, name FROM dev_files WHERE request_id = ? ORDER BY id').bind(r.id).all()).results;
  const [label, hint] = STATUS[r.status] || [r.status, ''], at = STAGES.findIndex(([, list]) => list.includes(r.status)), done = r.status === 'live' || r.status === 'undone';
  const stages = STAGES.map(([name], i) => `<li class="${i < at || (done && i === at) ? 'done' : i === at ? 'on' : ''}">${name}</li>`).join('');
  const thread = msgs.map(m => `<div class="msg ${m.who === 'agent' ? 'agent' : ''}"><b>${m.who === 'agent' ? 'Dev agent' : esc(m.who.split('@')[0])} · ${when(m.at)}</b>${esc(m.text)}</div>`).join('');
  const placeholder = r.status === 'question' ? 'Your answer' : r.status === 'live' ? 'Not quite right? Say what to change' : 'Add a note for the dev agent';
  return ctx.page({ title: `${r.title} · Requests`, css: CSS, script: SCRIPT, body: `<p class="small"><a href="${ROOT}">&larr; Requests</a></p>
<h1>${esc(r.title)}</h1><div class="row" style="margin-top:10px"><span class="pill ${TONE[r.status] || ''}">${esc(label)}</span><span class="steps">#${r.id} · ${esc(r.email)} · ${when(r.created_at)}${r.live_at ? ` · Live ${when(r.live_at)}` : ''}</span></div>
<ol class="stages">${stages}</ol>
${r.body ? `<div class="sech">The request</div><div class="card text">${esc(r.body)}</div>` : ''}
${shots.length ? `<div class="sech">Screenshots</div><div class="shots">${shots.map(f => `<a href="${ROOT}/f/${f.id}" target="_blank" rel="noopener"><img src="${ROOT}/f/${f.id}" alt="${esc(f.name)}" loading="lazy"></a>`).join('')}</div>` : ''}
${r.status === 'approval' || r.status === 'held' ? `<div class="sech">${r.status === 'held' ? 'Held: approve to build it anyway' : 'Needs approval'}</div><div class="card">${r.spec ? `<div class="muted small">The plan</div><div style="white-space:pre-wrap;font-size:14px;margin:6px 0 14px">${esc(r.spec)}</div>` : ''}
${ctx.me.admin ? `<form method="post" action="${ROOT}/${r.id}/approve"><textarea class="short" name="context" maxlength="5000" placeholder="Anything to add or change in the plan (optional)"></textarea><div class="row" style="margin-top:8px"><button>Approve and build</button></div></form>`
    : '<div class="muted small">Only an owner can approve this one.</div>'}</div>` : ''}
${r.approved_at ? `<div class="sech">Approved · ${when(r.approved_at)}</div><div class="card text">${esc(r.context || 'No extra context.')}</div>` : ''}
<div class="sech">Updates</div><div class="card">${hint ? `<div class="muted small">${hint}</div>` : ''}${thread}
${r.commit_sha ? `<div class="steps" style="margin-top:12px">commit ${esc(r.commit_sha.split(' ').map(s => s.slice(0, 8)).join(' '))}${r.version_after ? ` · version ${esc(r.version_after.slice(0, 8))}` : ''}${r.version_before ? ` · before it ${esc(r.version_before.slice(0, 8))}` : ''}${r.bookmark ? ' · database bookmark kept' : ''}</div>` : ''}
${r.status === 'live' && r.commit_sha ? `<form class="inline" method="post" action="${ROOT}/${r.id}/undo"><button class="ghost" style="margin-top:12px">Put it back as it was</button></form>` : ''}
${r.status !== 'closed' ? `<form method="post" action="${ROOT}/${r.id}/reply" enctype="multipart/form-data" style="margin-top:16px"><textarea class="short" name="text" required placeholder="${placeholder}"></textarea>
<div class="row" style="margin-top:8px">${SHOTS}<button class="ghost">Send</button><button class="ghost" formaction="${ROOT}/${r.id}/close" formnovalidate>Close</button></div></form>` : ''}</div>` });
}

export default {
  slug: 'devdesk',
  name: 'Requests',
  nav: { label: 'Requests', href: ROOT },

  async handle(req, env, ctx) {
    const { path } = ctx, post = ctx.method === 'POST';
    if (path !== ROOT && !path.startsWith(`${ROOT}/`)) return null;
    const list = () => env.DB.prepare('SELECT * FROM dev_requests ORDER BY updated_at DESC LIMIT 300').all().then(r => r.results);
    if (path === ROOT && !post) return board(ctx, await list());
    if (path === ROOT && post) {
      const form = await req.formData(), text = String(form.get('text') || '').trim().slice(0, 8000);
      if (!text) return go(ROOT);
      await saveShots(env, await create(env, ctx.me.email, text), form);
      return board(ctx, await list(), 'Got it. The dev agent has your request and answers on its page.');
    }
    let m = path.match(/^\/requests\/f\/(\d+)$/);
    if (m) {
      const f = await env.DB.prepare('SELECT key, type FROM dev_files WHERE id = ?').bind(+m[1]).first(), obj = f && (await GATEWAYS.files.call(env, { op: 'get', key: f.key })).object;
      return obj ? new Response(obj.body, { headers: { 'content-type': f.type, 'cache-control': 'private, max-age=86400' } }) : new Response('not found', { status: 404 });
    }
    m = path.match(/^\/requests\/(\d+)(?:\/(reply|undo|approve|close))?$/);
    const r = m && await env.DB.prepare('SELECT * FROM dev_requests WHERE id = ?').bind(+m[1]).first();
    if (!r) return go(ROOT);
    if (!m[2]) return task(env, ctx, r);
    if (!post) return go(`${ROOT}/${r.id}`);
    const form = await req.formData();
    if (m[2] === 'undo' && r.status === 'live' && r.commit_sha) { await setStatus(env, r.id, 'undo'); await logEvent(env, 'dev.undo_asked', ctx.me.email, { id: r.id }); }
    if (m[2] === 'close' && r.status !== 'working') { await setStatus(env, r.id, 'closed'); await logEvent(env, 'dev.closed', ctx.me.email, { id: r.id }); }
    if (m[2] === 'approve' && ctx.me.admin && (r.status === 'approval' || r.status === 'held')) { // owners only: the approval is theirs to give
      await env.DB.prepare("UPDATE dev_requests SET status = 'approved', context = ?, approved_at = ?, updated_at = ? WHERE id = ?").bind(String(form.get('context') || '').trim().slice(0, 5000) || null, now(), now(), r.id).run();
      await logEvent(env, 'dev.approved', ctx.me.email, { id: r.id });
    }
    if (m[2] === 'reply') {
      const text = String(form.get('text') || '').trim();
      if (text) {
        await say(env, r.id, ctx.me.email, text);
        await saveShots(env, r.id, form);
        // an answer, or a note on something finished or held, goes back to the agent as new work
        await setStatus(env, r.id, ['question', 'live', 'undone', 'held'].includes(r.status) ? 'new' : r.status);
      }
    }
    return go(`${ROOT}/${r.id}`);
  },

  // for the dev agent (dev/ in the repo), with the key
  async api(req, env, ctx) {
    const { path } = ctx, post = ctx.method === 'POST';
    if (!path.startsWith('/api/dev/')) return null;
    const full = async r => ({ ...r,
      messages: (await env.DB.prepare('SELECT who, text, at FROM dev_messages WHERE request_id = ? ORDER BY id').bind(r.id).all()).results,
      files: (await env.DB.prepare('SELECT id, name, type FROM dev_files WHERE request_id = ? ORDER BY id').bind(r.id).all()).results });
    if (path === '/api/dev/queue' && !post) {
      const jobs = (await env.DB.prepare("SELECT * FROM dev_requests WHERE status IN ('new', 'approved', 'undo') ORDER BY id LIMIT 20").all()).results;
      return Response.json({ jobs: await Promise.all(jobs.map(full)) });
    }
    if (path === '/api/dev/requests' && post) { // file a request that was made somewhere else (in a chat with the agent)
      const b = await req.json(), text = String(b.text || '').trim().slice(0, 8000);
      if (!text) return Response.json({ error: 'text required' }, { status: 400 });
      return Response.json({ ok: true, id: await create(env, String(b.email || 'agent').toLowerCase(), text) });
    }
    let m = path.match(/^\/api\/dev\/files\/(\d+)$/);
    if (m && !post) {
      const f = await env.DB.prepare('SELECT key, type FROM dev_files WHERE id = ?').bind(+m[1]).first(), obj = f && (await GATEWAYS.files.call(env, { op: 'get', key: f.key })).object;
      return obj ? new Response(obj.body, { headers: { 'content-type': f.type } }) : Response.json({ error: 'not found' }, { status: 404 });
    }
    m = path.match(/^\/api\/dev\/requests\/(\d+)$/);
    const r = m && await env.DB.prepare('SELECT * FROM dev_requests WHERE id = ?').bind(+m[1]).first();
    if (!r) return Response.json({ error: 'not found' }, { status: 404 });
    if (!post) return Response.json(await full(r));
    // the agent reports: a status, a message for the thread, the plan, and what "Put it back" will need
    const b = await req.json();
    if (b.status && !STATUS[b.status]) return Response.json({ error: 'bad status' }, { status: 400 });
    const t = now(), s = v => v ? String(v).slice(0, 8000) : null;
    // once a request is put back its commits are spent: a later ship starts a fresh list, so the next undo only reverts what is live
    await env.DB.prepare(`UPDATE dev_requests SET status = coalesce(?1, status), spec = coalesce(?2, spec), commit_sha = CASE WHEN ?1 = 'undone' THEN NULL ELSE coalesce(?3, commit_sha) END, version_before = coalesce(?4, version_before),
      version_after = coalesce(?5, version_after), bookmark = coalesce(?6, bookmark), updated_at = ?7, live_at = CASE WHEN ?1 = 'live' THEN ?7 ELSE live_at END WHERE id = ?8`)
      .bind(b.status || null, s(b.spec), s(b.commit_sha), s(b.version_before), s(b.version_after), s(b.bookmark), t, r.id).run();
    if (b.message) await say(env, r.id, 'agent', b.message);
    if (b.status) await logEvent(env, `dev.${b.status}`, 'agent', { id: r.id, title: r.title, commit: b.commit_sha, version: b.version_after });
    const url = `${ctx.base}${ROOT}/${r.id}`;
    if (b.status === 'approval') await ctx.notify(`Needs your approval: ${r.title.slice(0, 70)}`, { label: `Request #${r.id}`, heading: r.title, paras: [`The plan: ${b.spec || r.spec || '(no plan written)'}`, 'Approve it on the board, with anything you want to add.'], button: { label: 'Read and approve', url } });
    if (b.status === 'question') await ctx.notify(`A question about: ${r.title.slice(0, 70)}`, { label: `Request #${r.id}`, heading: 'One question before it is built', paras: [b.message || ''], button: { label: 'Answer on the board', url } });
    return Response.json({ ok: true });
  },
};
