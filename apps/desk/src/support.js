import { myBox } from './email.js';

// Support view: the team asks for features or reports problems; the owner (a login off the sending domain, see myBox)
// answers and moves each ask along. A new ask emails support_email; an owner's reply or status change emails the asker.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const now = () => new Date().toISOString();
const STATUS = { new: 'New', building: 'Building', done: 'Done', declined: 'Not doing' };
// auto-build (an outside build runner queues every new request; page-only changes ship on their own, the rest wait at ready):
// only a decider (desk.config.json build.deciders) sees the panel and clicks it
const BUILD = { queued: 'Waiting for the builder', building: 'Building now', ready: 'Waiting for your OK', approved: 'Shipping', shipped: 'Live', undo_requested: 'Undoing', undone: 'Undone', discarded: 'Discarded', failed: 'Build failed' };
const STEP = { build: [[undefined, 'failed', 'discarded', 'undone'], 'queued'], approve: [['ready'], 'approved'], discard: [['ready', 'failed'], 'discarded'], undo: [['shipped'], 'undo_requested'] };
const decider = (cfg, me) => (cfg.build?.deciders || []).includes(me.email);
const parse = s => { try { return JSON.parse(s) || {}; } catch { return {}; } };

async function notify(env, cfg, to, subject, text) {
  if (!env.EMAIL || !cfg.email?.from || !to) return;
  try { await env.EMAIL.send({ from: { email: cfg.email.from, name: `${cfg.brand || 'nyyon'} desk` }, to, subject, text }); } catch (e) { console.log('support mail failed', e.message); }
}

// POST /support/post {text, parent?, status?}, POST /support/build {ask, act}, GET /support/shot/:ask/:n; null = not this route
export async function supportRoute(req, env, cfg, me, P, go) {
  const shot = P.match(/^\/support\/shot\/(\d+)\/(\d+)$/);
  if (shot) {
    const o = !myBox(cfg, me) && await env.AUDIO.get(`build/${shot[1]}/${shot[2]}.png`);
    return o ? new Response(o.body, { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } }) : new Response('Not found', { status: 404 });
  }
  if (P === '/support/build' && req.method === 'POST') return build(req, env, cfg, me, go);
  if (P !== '/support/post' || req.method !== 'POST') return null;
  const f = await req.formData(), text = String(f.get('text') || '').trim().slice(0, 5000), parent = +f.get('parent') || null, status = String(f.get('status') || '');
  const owner = !myBox(cfg, me), link = `${new URL(req.url).origin}/support`;
  const ask = parent && await env.DB.prepare('SELECT a.*, u.email FROM asks a JOIN users u ON u.id = a.user_id WHERE a.id = ? AND a.parent_id IS NULL').bind(parent).first();
  if (parent && (!ask || (!owner && ask.user_id !== me.id))) return go('/support?err=That request is not yours.');
  if (ask && owner && STATUS[status] && status !== ask.status) {
    await env.DB.prepare('UPDATE asks SET status = ?, updated_at = ? WHERE id = ?').bind(status, now(), ask.id).run();
    if (ask.user_id !== me.id) await notify(env, cfg, ask.email, `Your desk request is now: ${STATUS[status]}`, `"${ask.text.slice(0, 300)}"\n\nStatus: ${STATUS[status]}${text ? `\n\n${me.name}: ${text}` : ''}\n\n${link}`);
  }
  if (text) {
    await env.DB.prepare('INSERT INTO asks (at, user_id, parent_id, text, status, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?1)').bind(now(), me.id, parent, text, parent ? null : 'new').run();
    if (!owner) await notify(env, cfg, cfg.support_email, `${parent ? 'Reply on a' : 'New'} desk request from ${me.name}`, `${me.name} (${me.email}) ${parent ? 'replied' : 'asked'}:\n\n${text}${parent ? `\n\nOn: "${ask.text.slice(0, 300)}"` : ''}\n\n${link}`);
    else if (ask && ask.user_id !== me.id && !STATUS[status]) await notify(env, cfg, ask.email, `${me.name} replied to your desk request`, `${me.name}: ${text}\n\nOn: "${ask.text.slice(0, 300)}"\n\n${link}`);
  }
  return go(`/support?ok=${encodeURIComponent(text || status ? 'Saved.' : 'Nothing to save.')}${parent ? `#ask-${parent}` : ''}`);
}

async function build(req, env, cfg, me, go) {
  const f = await req.formData(), id = +f.get('ask'), step = STEP[String(f.get('act') || '')];
  const ask = await env.DB.prepare('SELECT a.*, u.email FROM asks a JOIN users u ON u.id = a.user_id WHERE a.id = ? AND a.parent_id IS NULL').bind(id).first();
  const b = ask && await env.DB.prepare('SELECT status FROM builds WHERE ask_id = ?').bind(id).first();
  if (!decider(cfg, me) || !ask || !step || !step[0].includes(b?.status)) return go(`/support?err=${encodeURIComponent('That build step is not available now.')}#ask-${id}`);
  const to = step[1];
  await env.DB.prepare("INSERT INTO builds (ask_id, status, info, updated_at) VALUES (?1, ?2, '{}', ?3) ON CONFLICT(ask_id) DO UPDATE SET status = ?2, updated_at = ?3, info = CASE WHEN ?2 = 'queued' THEN '{}' ELSE builds.info END").bind(id, to, now()).run();
  if (to === 'queued' && ask.status === 'new') await env.DB.prepare("UPDATE asks SET status = 'building', updated_at = ? WHERE id = ?").bind(now(), id).run();
  if (to === 'approved' && ask.user_id !== me.id) await notify(env, cfg, ask.email, 'Your desk request was approved', `"${ask.text.slice(0, 300)}"\n\n${me.name} approved the change. It goes live in about a minute.\n\n${new URL(req.url).origin}/support`);
  return go(`/support?ok=${encodeURIComponent({ queued: 'Queued. The builder picks it up within a minute; a build takes about 5 to 20 minutes.', approved: 'Approved. It goes live within a minute.', discarded: 'Discarded.', undo_requested: 'Undo requested. The desk rolls back within a minute.' }[to])}#ask-${id}`);
}

// the auto-build panel on a request card, for a decider
function buildBox(a, b) {
  const s = b?.status, i = parse(b?.info), btn = (act, label, ghost) => `<button name="act" value="${act}"${ghost ? ' class="ghost"' : ''}>${label}</button>`;
  const acts = !s || ['failed', 'discarded', 'undone'].includes(s) ? btn('build', s ? 'Build again' : 'Build it') + (s === 'failed' ? btn('discard', 'Discard', 1) : '')
    : s === 'ready' ? btn('approve', 'Approve and ship') + btn('discard', 'Discard', 1) : s === 'shipped' ? btn('undo', 'Undo', 1) : '';
  const shots = ['ready', 'approved', 'shipped'].includes(s) && i.shots ? `<div style="display:flex;gap:8px;overflow-x:auto;margin-top:10px">${Array.from({ length: i.shots }, (_, n) => `<a href="/support/shot/${a.id}/${n + 1}" target="_blank"><img src="/support/shot/${a.id}/${n + 1}" alt="Preview ${n + 1}" style="height:180px;border:1px solid var(--line);border-radius:4px"></a>`).join('')}</div>` : '';
  return `<div style="margin-top:12px;padding:10px 12px;border:1px dashed var(--line);border-radius:4px">
    <span class="label">Auto-build</span>${s ? ` <b>${esc(i.skipped ? 'Nothing to build' : s === 'shipped' && i.auto ? 'Live, shipped on its own' : BUILD[s] || s)}</b>` : ''}${i.lines ? ` <span class="meta">· ${i.lines} changed lines in ${esc((i.files || []).join(', '))}</span>` : ''}
    ${s === 'ready' && (i.why || []).length ? `<div style="margin-top:6px"><b>Needs your OK:</b> it ${esc(i.why.join(', '))}.</div>` : ''}
    ${i.error ? `<div style="white-space:pre-wrap;color:var(--bad);margin-top:6px">${esc(i.error)}</div>` : ''}${i.note ? `<div style="white-space:pre-wrap;margin-top:6px">${esc(i.note)}</div>` : ''}
    ${(i.errors || []).length ? `<div class="meta" style="color:var(--bad)">Page errors in the preview: ${esc(i.errors.join('; '))}</div>` : ''}${shots}
    ${i.preview_url && s === 'ready' ? `<div class="meta" style="margin-top:6px"><a href="${esc(i.preview_url)}" target="_blank">Open the preview</a> (a copy on the live data that is not live yet; it asks you to log in once)</div>` : ''}
    ${acts ? `<form class="send" method="post" action="/support/build" style="margin-top:10px"><input type="hidden" name="ask" value="${a.id}">${acts}</form>` : ''}
    ${s ? '' : `<div class="meta" style="margin-top:6px">New requests build on their own within a minute. A page-only change goes live by itself (Undo is here). One that adds a table, writes data, adds a web address or is over 150 lines waits for your OK. Logins, email sending and existing tables are never touched.</div>`}</div>`;
}

export async function supportPage(env, cfg, me) {
  const owner = !myBox(cfg, me), dec = decider(cfg, me);
  const builds = dec ? Object.fromEntries((await env.DB.prepare('SELECT * FROM builds').all()).results.map(b => [b.ask_id, b])) : {};
  const { results } = await env.DB.prepare(`SELECT a.*, u.name who FROM asks a LEFT JOIN users u ON u.id = a.user_id
    WHERE ?1 OR a.user_id = ?2 OR a.parent_id IN (SELECT id FROM asks WHERE user_id = ?2) ORDER BY a.id`).bind(owner ? 1 : 0, me.id).all();
  const replies = {};
  for (const a of results) if (a.parent_id) (replies[a.parent_id] ||= []).push(a);
  const card = a => `<div class="panel" id="ask-${a.id}" style="padding:16px 18px;margin-bottom:10px">
    <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><span><span class="pill ${esc(a.status)}">${esc(STATUS[a.status] || a.status)}</span> <b>${esc(a.who || 'Someone')}</b></span><span class="label">${esc(a.at.slice(0, 10))}</span></div>
    <div style="white-space:pre-wrap;margin-top:8px">${esc(a.text)}</div>
    ${(replies[a.id] || []).map(r => `<div style="margin:10px 0 0 14px;padding-left:12px;border-left:2px solid var(--line)"><span class="meta"><b style="color:var(--ink)">${esc(r.who || 'Someone')}</b> · ${esc(r.at.slice(0, 16).replace('T', ' '))}</span><div style="white-space:pre-wrap">${esc(r.text)}</div></div>`).join('')}
    <form class="send" method="post" action="/support/post" style="margin-top:12px"><input type="hidden" name="parent" value="${a.id}">
      <input name="text" placeholder="${owner ? 'Reply' : 'Add a detail or reply'}" aria-label="Reply" style="flex:1 1 260px"><button>Send</button>
      ${owner ? Object.entries(STATUS).filter(([k]) => k !== a.status).map(([k, v]) => `<button name="status" value="${k}" class="ghost">${v}</button>`).join('') : ''}</form>${dec ? buildBox(a, builds[a.id]) : ''}</div>`;
  const asks = results.filter(a => !a.parent_id).reverse(), open = asks.filter(a => a.status === 'new' || a.status === 'building');
  return `<form class="send panel" method="post" action="/support/post" style="padding:16px 18px;margin-bottom:22px">
      <b style="flex-basis:100%">Ask for a feature or report a problem</b>
      <textarea name="text" required placeholder="What should the desk do, or what went wrong? The more specific, the faster it ships." aria-label="Your request"></textarea>
      <button>Send request</button><span class="meta">${owner ? 'You see everyone\'s requests.' : 'The owner gets it by email and answers here.'}</span></form>
    ${open.map(card).join('')}${asks.length > open.length ? `<p class="label" style="margin:22px 0 10px">Closed</p>${asks.filter(a => !open.includes(a)).map(card).join('')}` : ''}${asks.length ? '' : '<p class="meta">No requests yet.</p>'}`;
}
