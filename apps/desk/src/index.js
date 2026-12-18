import CONFIG from '../desk.config.json';
import { phone } from './phone.js';
import { entrance, verify, sso } from './entrance.js';
import { sendLead, receive, mailRoute, mailPage, unread, templates } from './email.js';
import { supportRoute, supportPage } from './support.js';
import { recorderPage } from './recorder.js';
import { smsRoute, smsTick, textPage, textForm, textButton, textScript, textLine, textTemplates, textUnread } from './sms.js';
import { WorkerEntrypoint } from 'cloudflare:workers';
import { meetRoute, meetingsPage, meetings as meetingList, cancelMeeting, meetingEmails, answer, meetingLine, meetingTools, REPLIED, NEWEST } from './meet.js';
import { cancelScript } from './calendar.js';

// nyyon desk: one shared lead list for a sales team. Every rep logs in with their own email and password on any number
// of devices; the phone dials (tel:), the same rep's laptop records the call, Workers AI transcribes it. Everything a rep
// sees follows their own saved filters. Change the brand, outcomes or email template in desk.config.json, then redeploy.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const js = v => JSON.stringify(v).replace(/</g, '\\u003c');
const parse = (s, d) => { try { return JSON.parse(s) ?? d; } catch { return d; } };
const first = n => (n || '').trim().split(/\s+/)[0] || '';
// each lead's local time, from its state. ponytail: one zone per state, so split states (El Paso, the Florida panhandle,
// east Tennessee, west Kentucky) show their main zone; use the phone area code if that matters
const TZ = Object.fromEntries([['America/Los_Angeles', 'CA WA OR NV'], ['America/Phoenix', 'AZ'], ['America/Denver', 'CO UT MT ID NM WY'],
  ['America/Chicago', 'TX IL LA MN MO WI IA KS OK AR AL MS TN ND SD NE'], ['America/Anchorage', 'AK'], ['Pacific/Honolulu', 'HI'], ['America/Puerto_Rico', 'PR VI'], ['Pacific/Guam', 'GU']]
  .flatMap(([z, s]) => s.split(' ').map(k => [k, z])));
const tzOf = st => TZ[st] || (/^[A-Z]{2}$/.test(st || '') ? 'America/New_York' : '');
const localTime = st => { const z = tzOf(st);
  return z ? ` · <span class="lt" data-tz="${z}">${new Date().toLocaleString('en-US', { timeZone: z, weekday: 'short', hour: 'numeric', minute: '2-digit' })} there</span>` : ''; };
const OUTCOMES = CONFIG.outcomes, NEXT_DAYS = CONFIG.next_days || {}, EMAIL = !!CONFIG.email?.enabled, SMS = !!CONFIG.sms?.enabled, CC = String(CONFIG.country_code || '1');
const BRAND = CONFIG.brand || 'nyyon', TITLE = CONFIG.title || 'Sales desk', MEET = CONFIG.meeting?.zoom && CONFIG.meeting.from ? CONFIG.meeting : null;
const now = () => new Date().toISOString();
const minsAgo = m => new Date(Date.now() - m * 60000).toISOString();
const today = () => now().slice(0, 10); // ponytail: UTC day, so a rep's Due list turns over at UTC midnight
// a lead's next touch: the next_at of its latest touch (see schema.sql)
const NEXT = '(SELECT t.next_at FROM touches t WHERE t.lead_id = l.id ORDER BY t.id DESC LIMIT 1)';
const flashOf = url => url.searchParams.get('ok') ? `<p class="panel flash">${esc(url.searchParams.get('ok'))}</p>` : url.searchParams.get('err') ? `<p class="panel flash err">${esc(url.searchParams.get('err'))}</p>` : '';
const go = (location, headers = {}) => new Response(null, { status: 303, headers: { location, ...headers } });
const LOGO = '<svg viewBox="0 0 64 70" width="20" height="22" aria-hidden="true"><path fill="currentColor" d="M33,0 L64,0 L64,66 L33,50 L33,0 Z M0,4 L31,20 L31,70 L0,70 L0,4 Z"/></svg>';

// nyyon design system: paper/ink, hairlines, 2px radii, Inter + JetBrains Mono, 56px blueprint grid,
// mono uppercase labels, purple only as the focal hover
// the views, as small icons in the header: leads (CRM), email, texts, support
const ICON = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const VIEWS = [['crm', '/', 'Leads', ICON('<path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>')],
  ['mail', '/mail', 'Email', ICON('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/>')],
  ['meetings', '/meetings', 'Meetings', ICON('<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>')],
  ['texts', '/texts', 'Texts', ICON('<path d="M4 4.5h16v11.5H10l-5 4v-4H4z"/><path d="M8 8.7h8M8 12h5"/>')],
  ['support', '/support', 'Support: ask for a feature', ICON('<path d="M20.5 11.5a8.5 8.5 0 0 1-12.3 7.6L3.5 20.5l1.4-4.4A8.5 8.5 0 1 1 20.5 11.5z"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.1-2.4 3.3"/><path d="M12 16.2h.01"/>')]];
const views = (me, view) => `<nav class="views">${VIEWS.filter(([k]) => ({ mail: EMAIL, texts: SMS, meetings: MEET })[k] ?? true).map(([k, href, title, icon]) =>
  `<a href="${href}" class="${k === view ? 'on' : ''}" title="${title}" aria-label="${title}">${icon}${me.unread?.[k] ? `<i>${me.unread[k]}</i>` : ''}</a>`).join('')}</nav>`;
const html = (body, me, status = 200, view = 'crm') => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(BRAND)} · ${esc(TITLE)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 70"><path fill="#0A0A0A" d="M33,0 L64,0 L64,66 L33,50 L33,0 Z M0,4 L31,20 L31,70 L0,70 L0,4 Z"/></svg>')}">
<style>
  :root { --paper:#FAFAF9; --ink:#0A0A0A; --line:#E7E5E4; --mute:#78716C; --card-rgb:255,255,255; --grid-rgb:10,10,10; --accent:#6C5CE7; --ok:#15803d; --bad:#b91c1c; color-scheme:light }
  @media (prefers-color-scheme: dark) { :root { --paper:#09090B; --ink:#FAFAF9; --line:#27272A; --mute:#A1A1AA; --card-rgb:24,24,27; --grid-rgb:250,250,250; --ok:#4ade80; --bad:#f87171; color-scheme:dark } }
  * { box-sizing:border-box; margin:0 }
  body { font:14px/1.55 Inter,system-ui,sans-serif; color:var(--ink); background:var(--paper); -webkit-font-smoothing:antialiased; padding:0 20px 64px;
    background-image:linear-gradient(to right, rgba(var(--grid-rgb),.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(var(--grid-rgb),.04) 1px, transparent 1px); background-size:56px 56px }
  main { max-width:1180px; margin:0 auto }
  .mono, .label { font-family:"JetBrains Mono",ui-monospace,monospace }
  .label { font-size:10px; text-transform:uppercase; letter-spacing:.18em; color:var(--mute) } .label a { color:inherit }
  .panel { background:rgba(var(--card-rgb),.7); backdrop-filter:blur(6px); border:1px solid var(--line); border-radius:2px }
  header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:16px; padding:22px 0; border-bottom:1px solid var(--line); margin-bottom:28px }
  .brand { display:flex; align-items:center; gap:12px; font-weight:600; letter-spacing:-.01em }
  .brand .label { margin-left:4px }
  .views { display:flex; gap:4px } .views a { position:relative; display:grid; place-items:center; width:36px; height:36px; border:1px solid transparent; border-radius:8px; color:var(--mute) }
  .views a:hover { color:var(--ink); border-color:var(--line) } .views a.on { color:var(--accent); border-color:var(--line); background:rgba(var(--card-rgb),.9) }
  .views i { position:absolute; top:-5px; right:-5px; min-width:17px; height:17px; padding:0 4px; border-radius:9px; background:var(--accent); color:#fff; font:600 10px/17px Inter,sans-serif; font-style:normal; text-align:center }
  textarea { font:inherit; color:var(--ink); background:rgba(var(--card-rgb),.9); padding:10px; border:1px solid var(--line); border-radius:2px; width:100%; min-height:150px; flex-basis:100% }
  .pill { display:inline-block; padding:1px 9px; border:1px solid var(--line); border-radius:10px; font-size:11.5px } .pill.new { border-color:var(--accent); color:var(--accent) } .pill.building { background:#fff5dd; border-color:#f0d58a } .pill.done { color:var(--ok); border-color:var(--ok) }
  button.ghost { background:transparent; color:var(--ink) }
  h1 { font-size:28px; font-weight:600; letter-spacing:-.02em; margin:6px 0 20px }
  .stats { display:grid; grid-template-columns:repeat(4, minmax(0, 200px)); gap:12px; margin-bottom:24px }
  .stats .panel { padding:14px 16px } .stats b { display:block; font:500 26px/1.2 "JetBrains Mono",monospace; margin-top:4px }
  .flash { padding:10px 14px; margin-bottom:18px; color:var(--ok); border-color:currentColor } .flash.err { color:var(--bad) }
  .tabs { display:flex; flex-wrap:wrap; gap:22px; margin-bottom:14px } .tabs a { color:var(--mute); text-decoration:none } .tabs a.on, .tabs a:hover { color:var(--ink) }
  form.filters { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:14px } form.filters a { font-size:12.5px }
  .row { display:grid; grid-template-columns:1.3fr .9fr 1.7fr; gap:20px; align-items:center; padding:16px 18px; margin-bottom:8px }
  .row:hover { border-color:var(--ink) }
  .biz { font-weight:600; font-size:15px; letter-spacing:-.01em } .meta { color:var(--mute); font-size:12.5px } .lt { color:var(--ink); font-weight:600 }
  .tel { font-family:"JetBrains Mono",monospace; font-size:13px; color:var(--ink); text-decoration:none } .tel:hover { color:var(--accent) }
  .call { display:inline-block; font-size:14px; border-bottom:1px solid var(--line); padding:2px 0 }
  .zoom { font-size:12px; font-weight:600; padding:2px 9px; margin-left:6px; border:1px solid var(--line); border-radius:6px; color:var(--ink); text-decoration:none } .zoom:hover { border-color:var(--accent); color:var(--accent) } button.zoom, button.zoom:hover { background:transparent } .text-box { margin-top:8px }
  .links { display:flex; flex-wrap:wrap; gap:16px } .links a { font-family:"JetBrains Mono",monospace; font-size:11px; text-transform:uppercase; letter-spacing:.14em; color:var(--ink); text-decoration:none; border-bottom:1px solid var(--line); padding-bottom:2px } .links a:hover { color:var(--accent); border-color:var(--accent) }
  .extra summary { cursor:pointer; font-size:12.5px; color:var(--mute) } .extra div { font-size:12.5px }
  form.send { display:flex; gap:8px; flex-wrap:wrap }
  input, select { font:inherit; color:var(--ink); background:rgba(var(--card-rgb),.9); padding:8px 10px; border:1px solid var(--line); border-radius:2px; min-width:0; flex:1 1 140px }
  select { flex:0 1 auto; max-width:220px }
  input:focus, select:focus { outline:none; border-color:var(--ink) }
  button { font:500 13px Inter,sans-serif; padding:8px 14px; border:1px solid var(--ink); border-radius:2px; background:var(--ink); color:var(--paper); cursor:pointer; white-space:nowrap }
  button:hover { background:var(--accent); border-color:var(--accent); color:#fff }
  .sent { margin-top:6px; color:var(--ok) }
  .row[hidden] { display:none }
  .live, .urgent { margin-top:6px; color:var(--bad); font-size:12.5px; font-weight:500 } .urgent { font-weight:600 } .tabs a.hot { color:var(--bad) }
  .toast { position:fixed; right:20px; bottom:20px; z-index:10; display:flex; align-items:center; gap:16px; max-width:calc(100vw - 40px); padding:10px 10px 10px 16px; background:var(--ink); color:var(--paper); border-radius:2px; box-shadow:0 10px 30px rgba(0,0,0,.18);
    opacity:0; transform:translateY(14px) scale(.98); pointer-events:none; transition:opacity .26s ease, transform .34s cubic-bezier(.2,.7,.2,1) }
  .toast.on { opacity:1; transform:none; pointer-events:auto }
  .toast button { background:transparent; color:var(--paper); border-color:color-mix(in srgb, var(--paper) 35%, transparent); padding:5px 12px } .toast button:hover { background:var(--accent); border-color:var(--accent); color:#fff }
  @media (prefers-reduced-motion: reduce) { .toast { transition:none } }
  form.mark { margin-top:10px } form.mark button { background:transparent; color:var(--ink); border-color:var(--line); padding:6px 10px } form.mark button.on { background:var(--ink); color:var(--paper); border-color:var(--ink) }
  .recbar { display:flex; gap:12px; align-items:center; justify-content:space-between; margin:0 0 14px; padding:10px 14px; border:1.5px solid var(--bad); color:var(--bad); font-weight:600; border-radius:2px } .recbar[hidden] { display:none }
  .arm { float:right; margin-top:2px; background:transparent; color:var(--ink); border-color:var(--line) }
  .calls { margin-top:8px } .calls summary { cursor:pointer; font-size:12.5px; color:var(--mute) } .calls audio { width:100%; height:32px; margin:6px 0 }
  .transcript { white-space:pre-wrap; font-size:12.5px; max-height:260px; overflow:auto; padding:8px 10px; margin-bottom:6px; border:1px solid var(--line); border-radius:2px }
  :focus-visible { outline:1.5px solid var(--ink); outline-offset:2px; border-radius:2px }
  @media (max-width:860px) { .row { grid-template-columns:1fr } .stats { grid-template-columns:repeat(2,1fr) } select { max-width:none; flex:1 1 140px } }
</style></head><body><main><header><div class="brand">${LOGO}<span>${esc(BRAND)}</span><span class="label">${esc(TITLE)}</span></div>${me ? `<div style="display:flex;align-items:center;gap:14px">${view === 'rec' ? '' : views(me, view)}<span class="label">${esc(me.name)} · <a href="/logout">Log out</a></span></div>` : ''}</header>${body}</main></body></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url), P = url.pathname, POST = req.method === 'POST';

    // one click in from the Nyyon CRM: a signed 60 second link (entrance.js)
    if (P === '/sso') return sso(env, url, err => entrance({ brand: BRAND, title: TITLE, err, status: 401 }));
    // each rep logs in with email + password; the session cookie ties every request to that rep
    if (P === '/login' && POST) {
      const f = await req.formData(), email = String(f.get('email') || '').trim().toLowerCase();
      const u = await env.DB.prepare('SELECT id, pass FROM users WHERE email = ?').bind(email).first();
      if (!u || !await verify(String(f.get('password') || ''), u.pass)) return entrance({ brand: BRAND, title: TITLE, err: 'Wrong email or password.', status: 401 });
      const token = crypto.randomUUID() + crypto.randomUUID();
      await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
        env.DB.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').bind(token, u.id, new Date(Date.now() + 30 * 864e5).toISOString())]);
      return go('/', { 'set-cookie': `desk=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` });
    }
    const token = (req.headers.get('cookie') || '').match(/(?:^|;\s*)desk=([\w-]+)/)?.[1];
    const me = token && await env.DB.prepare('SELECT u.id, u.email, u.name, u.filters, u.recorder_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ? AND u.pass IS NOT NULL').bind(token, now()).first();
    if (P === '/logout') {
      if (token) await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
      return go('/', { 'set-cookie': 'desk=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' });
    }
    if (!me) return entrance({ brand: BRAND, title: TITLE, status: P === '/' ? 200 : 401 });

    // what every open desk polls to stay in sync: the shared version (moves on any lead, call or reply change, see schema.sql)
    // plus this rep's own filters, so all of a rep's devices show the same view
    const stamp = async () => `${(await env.DB.prepare("SELECT v FROM meta WHERE k = 'v'").first())?.v}|${me.filters || ''}`;
    // a rep who is calling (a call in the last 2 hours) while their laptop recorder is off ('off') or hears only them ('one'):
    // every open desk of theirs shows a red bar until it is fixed
    const recState = async () => {
      if (CONFIG.record_calls === false) return '';
      const r = await env.DB.prepare('SELECT (SELECT v FROM meta WHERE k = ?) setup, (SELECT max(started_at) FROM calls WHERE user_id = ?) last').bind(`rec:${me.id}`, me.id).first();
      if (!r?.last || Date.now() - Date.parse(r.last) > 2 * 3600e3) return '';
      if (!me.recorder_at || Date.now() - Date.parse(me.recorder_at) > 45000) return 'off';
      try { return JSON.parse(r.setup).share === 'audio' ? '' : 'one'; } catch { return 'one'; }
    };
    if (P === '/v') return new Response(await stamp(), { headers: { 'cache-control': 'no-store', 'x-rec': await recState() } });

    // filters and the open tab are saved on the rep, then the page reloads clean at /
    const F = { tab: 'prospects', state: '', city: '', category: '', q: '', ...parse(me.filters, {}) };
    if (P === '/' && (url.searchParams.has('tab') || url.searchParams.has('f'))) {
      const p = url.searchParams, pick = k => (p.get(k) || '').trim().slice(0, 100);
      Object.assign(F, p.has('f') ? { state: pick('state'), city: pick('city'), category: pick('category'), q: pick('q') } : { tab: pick('tab') });
      await env.DB.prepare('UPDATE users SET filters = ? WHERE id = ?').bind(JSON.stringify(F), me.id).run();
      return go('/');
    }

    // the first name typed on the row becomes the lead's name (kept when the stored name already starts with it)
    const saveName = (id, name) => name ? env.DB.prepare("UPDATE leads SET name = ?1 WHERE id = ?2 AND coalesce(name, '') NOT LIKE ?1 || '%'").bind(name, id).run() : null;
    if (EMAIL && P.startsWith('/mail/')) { const r = await mailRoute(req, env, CONFIG, me, P, go); if (r) return r; }
    if (SMS && P.startsWith('/texts/')) { const r = await smsRoute(req, env, CONFIG, me, P, go); if (r) return r; }
    if (P.startsWith('/support/')) { const r = await supportRoute(req, env, CONFIG, me, P, go); if (r) return r; }
    if (EMAIL && P === '/send' && POST) {
      const f = await req.formData(), id = +f.get('lead'), to = String(f.get('to') || '').trim();
      await saveName(id, String(f.get('name') || '').trim());
      // the page sends in place (a page load would cut a recording in progress); without JS it redirects with a flash
      const back = (msg, ok) => req.headers.get('accept') === 'application/json' ? Response.json({ ok: !!ok, msg, to, at: now() })
        : go(`/?${ok ? 'ok' : 'err'}=${encodeURIComponent(msg)}#lead-${id}`);
      if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(to)) return back('That email address does not look right.');
      const lead = await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(id).first();
      if (!lead) return back('Unknown lead.');
      const tpl = +f.get('tpl') ? await env.DB.prepare('SELECT * FROM templates WHERE id = ?').bind(+f.get('tpl')).first() : null;
      try { await sendLead(env, CONFIG, lead, to, String(f.get('name') || '').trim(), me, tpl); } catch (e) { return back(`Sending failed: ${e.message}`); }
      await env.DB.prepare('UPDATE leads SET sent_to = ?, sent_at = ?, sent_by = ? WHERE id = ?').bind(to, now(), me.id, id).run();
      return back(`Sent to ${to}.`, true);
    }

    // Schedule meeting (a calendar invite from the owner's address to the prospect and the team) and Cancel meeting: src/meet.js
    if (MEET && P.startsWith('/meet') && POST) { const r = await meetRoute(req, env, MEET, me, P, tzOf); if (r) return r; }

    // rep controls: the outcome of the call plus an optional note, recorded with who marked it
    const save = (id, outcome, note, at, by) => env.DB.prepare('UPDATE leads SET outcome = ?, note = ?, outcome_at = ?, outcome_by = ? WHERE id = ?').bind(outcome, note, at, by, id);
    if (P === '/mark' && POST) {
      const f = await req.formData(), outcome = f.get('outcome'), id = +f.get('lead');
      const prev = Object.hasOwn(OUTCOMES, outcome) && await env.DB.prepare(`SELECT l.outcome, l.note, l.outcome_at, l.outcome_by, ${NEXT} next_at, ur.at urgent_at, ur.reason urgent_reason FROM leads l LEFT JOIN urgent ur ON ur.lead_id = l.id WHERE l.id = ?`).bind(id).first();
      if (!prev) return go('/');
      // a date the rep picked wins; otherwise the outcome's next_days from the config, and none means no next touch
      const note = String(f.get('note') || '').trim() || null, picked = String(f.get('next') || '');
      const next = /^\d{4}-\d{2}-\d{2}$/.test(picked) ? picked : NEXT_DAYS[outcome] ? new Date(Date.now() + NEXT_DAYS[outcome] * 864e5).toISOString().slice(0, 10) : null;
      const [, , touch] = await env.DB.batch([save(id, outcome, note, now(), me.id),
        env.DB.prepare('UPDATE calls SET ended_at = ? WHERE lead_id = ? AND user_id = ? AND ended_at IS NULL').bind(now(), id, me.id), // marking ends this rep's recording
        env.DB.prepare('INSERT INTO touches (lead_id, user_id, at, outcome, note, next_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, me.id, now(), outcome, note === prev.note ? null : note, next),
        env.DB.prepare('DELETE FROM urgent WHERE lead_id = ?').bind(id)]); // any mark handles an urgent lead
      await saveName(id, String(f.get('name') || '').trim());
      // the page marks in place and keeps prev for its undo button; without JS the form redirects back to the row
      if (req.headers.get('accept') === 'application/json') return Response.json({ prev, outcome, label: OUTCOMES[outcome], touch: touch.meta.last_row_id, due: !!next && next <= today(), wasDue: !!prev.next_at && prev.next_at <= today(), wasUrgent: !!prev.urgent_at, v: await stamp() });
      return go(`/#lead-${id}`);
    }
    if (P === '/undo' && POST) {
      const { lead, prev = {}, touch } = await req.json();
      if ((prev.outcome && !Object.hasOwn(OUTCOMES, prev.outcome)) || (prev.outcome_by != null && !Number.isInteger(prev.outcome_by))) return new Response('Bad undo', { status: 400 });
      await env.DB.batch([save(+lead, prev.outcome || null, prev.note || null, prev.outcome_at || null, prev.outcome_by ?? null),
        env.DB.prepare('DELETE FROM touches WHERE id = ? AND lead_id = ?').bind(+touch || 0, +lead),
        ...(prev.urgent_at ? [env.DB.prepare('INSERT OR REPLACE INTO urgent (lead_id, at, reason) VALUES (?, ?, ?)').bind(+lead, String(prev.urgent_at), String(prev.urgent_reason || ''))] : [])]);
      return Response.json({ v: await stamp() });
    }

    // call recording: a tap to call on a rep's phone opens a call row for that rep; the same rep's laptop with Record on is
    // long polling and starts recording its mic (the call runs on speaker). The call ends when the lead is marked, the rep's
    // next call starts or Stop is pressed; the laptop uploads the audio to R2 and Workers AI transcribes it with speaker labels.
    // Every query below is scoped to this rep, so one rep's tap never starts another rep's recording.
    const latest = () => env.DB.prepare('SELECT c.id, c.lead_id, c.started_at, c.ended_at, coalesce(l.company, l.name) business FROM calls c LEFT JOIN leads l ON l.id = c.lead_id WHERE c.user_id = ? ORDER BY c.id DESC LIMIT 1').bind(me.id).first();
    if (P === '/call' && POST) {
      const id = +(await req.formData()).get('lead');
      await env.DB.batch([env.DB.prepare('UPDATE calls SET ended_at = ? WHERE ended_at IS NULL AND user_id = ?').bind(now(), me.id),
        env.DB.prepare('INSERT INTO calls (lead_id, user_id, started_at) VALUES (?, ?, ?)').bind(id, me.id, now())]);
      return Response.json({ recorder: !!me.recorder_at && Date.now() - Date.parse(me.recorder_at) < 45000, rec: await recState() });
    }
    if (P === '/call/wait') { // answers as soon as this rep starts a new call or the one being recorded ends, else after 25s
      const id = +url.searchParams.get('id'), live = url.searchParams.has('live');
      await env.DB.prepare('UPDATE users SET recorder_at = ? WHERE id = ?').bind(now(), me.id).run();
      // the recorder's setup (OS, Chrome, what was shared), so the owner can see why a rep records one side only
      try { if (url.searchParams.has('setup')) await env.DB.prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)').bind(`rec:${me.id}`, JSON.stringify({ ...JSON.parse(url.searchParams.get('setup')), at: now() }).slice(0, 500)).run(); } catch {}
      for (let i = 0; i < 25; i++) {
        const c = await latest();
        if (c && (c.id !== id || (live && c.ended_at))) return Response.json(c);
        await new Promise(r => setTimeout(r, 1000));
      }
      return Response.json(await latest() || {});
    }
    const call = P.match(/^\/call\/(\d+)\/(stop|audio)$/);
    if (call && POST) {
      const id = +call[1];
      if (!await env.DB.prepare('SELECT 1 FROM calls WHERE id = ? AND user_id = ?').bind(id, me.id).first()) return new Response('Not your call', { status: 404 });
      if (call[2] === 'stop') { await env.DB.prepare('UPDATE calls SET ended_at = coalesce(ended_at, ?) WHERE id = ?').bind(now(), id).run(); return Response.json({ v: await stamp() }); }
      const type = req.headers.get('content-type') || 'audio/webm', key = `calls/${id}.${type.includes('mp4') ? 'm4a' : 'webm'}`, audio = await req.arrayBuffer();
      await env.AUDIO.put(key, audio, { httpMetadata: { contentType: type } });
      let transcript = null, error = null;
      try {
        // the recorder sends the rep's mic on the left channel and the call's other side on the right (x-split), so each line is
        // labeled by channel; a recorder window opened before that change still sends one mixed track, labeled by the model's guess
        const split = req.headers.get('x-split') === '1';
        const r = await env.AI.run('@cf/deepgram/nova-3', { audio: { body: new Response(audio).body, contentType: type }, ...(split ? { multichannel: true } : { diarize: true }), smart_format: true, punctuate: true, language: CONFIG.transcript_language || 'en' });
        const alts = (r.results?.channels || []).map(c => c.alternatives?.[0] || {}), lines = [];
        let words = (alts[0]?.words || []).map(w => ({ ...w, sp: 'Speaker ' + ((w.speaker ?? 0) + 1) }));
        if (split) {
          const who = [(me.name || 'Caller').split(' ')[0], 'Them'], mine = alts[0]?.words || [], them = alts[1]?.words || [], same = (a, b) => a.word === b.word && Math.abs(a.start - b.start) < 0.5;
          // ponytail: on a speakerphone the mic hears the other side too. If a third of their words also turn up on the mic, the mic
          // words said while they talk are that echo and go; with a headset only exact repeats go. A smarter split would compare loudness.
          const echo = them.filter(t => mine.some(w => same(t, w))).length > them.length / 3;
          words = alts.slice(0, 2).flatMap((a, i) => (a.words || []).filter(w => i || !them.some(t => echo ? t.start < w.end && w.start < t.end : same(t, w))).map(w => ({ ...w, sp: who[i] }))).sort((a, b) => a.start - b.start);
        }
        for (const w of words) { const t = w.punctuated_word || w.word; lines.at(-1)?.sp === w.sp ? lines.at(-1).t += ' ' + t : lines.push({ sp: w.sp, t }); }
        transcript = lines.length ? lines.map(l => `${l.sp}: ${l.t}`).join('\n\n') : alts.map(a => a.transcript).filter(Boolean).join('\n\n');
      } catch (e) { error = e.message; }
      await env.DB.prepare('UPDATE calls SET ended_at = coalesce(ended_at, ?), audio_key = ?, seconds = ?, transcript = ? WHERE id = ?').bind(now(), key, +req.headers.get('x-seconds') || null, transcript, id).run();
      return Response.json({ transcript: transcript !== null, error, v: await stamp() });
    }
    const rec = P.match(/^\/rec\/(\d+)$/);
    if (rec) { // any rep can play any call; Range support so phone browsers can seek
      const c = await env.DB.prepare('SELECT audio_key FROM calls WHERE id = ?').bind(rec[1]).first(), obj = c?.audio_key && await env.AUDIO.get(c.audio_key, { range: req.headers });
      if (!obj) return new Response('Not found', { status: 404 });
      const h = new Headers({ 'content-type': obj.httpMetadata?.contentType || 'audio/webm', 'accept-ranges': 'bytes' }), r = obj.range;
      if (!req.headers.has('range') || !r) return new Response(obj.body, { headers: h });
      const off = r.suffix != null ? obj.size - r.suffix : r.offset ?? 0, len = r.suffix ?? r.length ?? obj.size - off;
      h.set('content-range', `bytes ${off}-${off + len - 1}/${obj.size}`);
      return new Response(obj.body, { status: 206, headers: h });
    }

    if (P === '/recorder') return html(recorderPage(CONFIG.consent || ''), me, 200, 'rec');
    // unread email and incoming texts, the small numbers on the header icons
    const unreadAll = async () => ({ mail: EMAIL && await unread(env, CONFIG, me), texts: SMS && await textUnread(env) });
    // the Email, Meetings, Texts and Support views: their own pages, kept in sync like the leads (reload when the stamp moves, unless typing)
    if ((EMAIL && P === '/mail') || (SMS && P === '/texts') || (MEET && P === '/meetings') || P === '/support') {
      const body = P === '/mail' ? await mailPage(env, CONFIG, me, url) : P === '/texts' ? await textPage(env, CONFIG, me, url, tzOf) : P === '/meetings' ? await meetingsPage(env) : await supportPage(env, CONFIG, me);
      me.unread = await unreadAll();
      const sync = `<script>const V = ${js(await stamp())}; setInterval(async () => { if (document.hidden || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName) || [...document.querySelectorAll('input, textarea')].some(i => i.offsetParent && i.value !== i.defaultValue)) return;
        try { if (await (await fetch('/v', { cache: 'no-store' })).text() !== V) location.reload(); } catch {} }, 5000);</script>`;
      return html(`${sync}<p class="label">${esc(BRAND)}</p><h1>${{ '/mail': 'Email', '/texts': 'Texts', '/meetings': 'Meetings' }[P] || 'Support'}</h1>${flashOf(url)}${body}`, me, 200, P.slice(1));
    }

    // the list follows this rep's filters: state, city, category and a free text search
    const where = ['1'], args = [];
    for (const k of ['state', 'city', 'category']) if (F[k]) { where.push(`l.${k} = ?`); args.push(F[k]); }
    if (F.q) { where.push(`(${['name', 'company', 'phone', 'email', 'city', 'state', 'category', 'note', 'extra'].map(c => `coalesce(l.${c}, '')`).join(" || ' ' || ")}) LIKE ?`); args.push(`%${F.q}%`); }
    const W = where.join(' AND ');
    // tabs: Due (next touch is today or earlier, whatever the outcome), Prospects (not marked yet), one per outcome, then the inbox;
    // a marked lead only shows in its outcome's tab, plus Due while it is due
    const counts = Object.fromEntries((await env.DB.prepare(`SELECT coalesce(l.outcome, 'prospects') k, count(*) n FROM leads l WHERE ${W} GROUP BY k`).bind(...args).all()).results.map(r => [r.k, r.n]));
    const due = (await env.DB.prepare(`SELECT count(*) n FROM leads l WHERE ${NEXT} <= ? AND ${W}`).bind(today(), ...args).first()).n;
    const urgent = (await env.DB.prepare(`SELECT count(*) n FROM leads l WHERE l.id IN (SELECT lead_id FROM urgent) AND ${W}`).bind(...args).first()).n;
    const TABS = { ...(urgent ? { urgent: 'Urgent' } : {}), due: 'Due', prospects: 'Prospects', ...OUTCOMES };
    for (const k in counts) TABS[k] ||= k.replace(/_/g, ' '); // an outcome taken out of the config keeps its tab, so no lead disappears
    me.unread = await unreadAll();
    const TEXTS = SMS ? await textTemplates(env) : [];
    const TPLS = EMAIL ? await templates(env, CONFIG) : [];
    const tab = Object.hasOwn(TABS, F.tab) ? F.tab : 'prospects';
    const st = await env.DB.prepare('SELECT count(*) n, coalesce(sum(user_id = ?), 0) mine, count(audio_key) rec FROM calls').bind(me.id).first();
    const opts = { state: [], city: [], category: [] };
    for (const r of (await env.DB.prepare(Object.keys(opts).map(k => `SELECT '${k}' k, ${k} v FROM leads WHERE coalesce(${k}, '') != '' GROUP BY ${k}`).join(' UNION ALL ') + ' ORDER BY k, v').all()).results) opts[r.k].push(r.v);
    const sel = (k, all) => { const o = F[k] && !opts[k].includes(F[k]) ? [F[k], ...opts[k]] : opts[k];
      return o.length ? `<select name="${k}" onchange="this.form.requestSubmit()" aria-label="${k}"><option value="">${all}</option>${o.map(v => `<option${v === F[k] ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>` : ''; };
    const flash = flashOf(url);
    // phone and laptop see the same desk: reload when the stamp moves, unless someone is mid typing
    const top = `${SMS ? textScript(TEXTS) : ''}${MEET ? cancelScript('/meet/cancel') : ''}<script>let V = ${js(await stamp())}; const TAB = ${js(tab)}, CONSENT = ${js(CONFIG.consent || 'Recording on the laptop. Tell them the call is recorded.')}, REC0 = ${js(await recState())};
      const sync = async () => {
        if (document.hidden || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName) || document.querySelector('.toast.on') || [...document.querySelectorAll('input, textarea')].some(i => i.offsetParent && i.value !== i.defaultValue)) return;
        try { const r = await fetch('/v', { cache: 'no-store' }); recBar(r.headers.get('x-rec')); if (await r.text() !== V) location.reload(); } catch {}
      };
      // the red bar: the recorder is off or records only this rep; on a laptop its button opens (or brings up) the recorder window
      const PHONE = matchMedia('(pointer: coarse)').matches;
      const openRec = () => { const w = window.open('', 'desk-recorder', 'popup,width=520,height=640'); if (!w) return; if (w.location.href === 'about:blank') w.location = '/recorder'; w.focus(); };
      const recBar = s => {
        const b = document.querySelector('.recbar'); if (!b) return;
        b.hidden = !s; b.querySelector('button').hidden = PHONE;
        b.querySelector('span').textContent = s === 'off' ? (PHONE ? 'Your laptop is not recording your calls. On the laptop, open the desk and click Call recorder.' : 'The call recorder is off, so your calls are not recorded.')
          : PHONE ? 'Only your side of the calls is recorded. On the laptop, click Share computer audio in the recorder window.' : 'Only your side of the calls is recorded, not the other person.';
        b.querySelector('button').textContent = s === 'off' ? 'Open the recorder' : 'Fix it';
      };
      setInterval(sync, 4000); document.addEventListener('visibilitychange', sync);
      setInterval(() => document.querySelectorAll('.lt').forEach(e => e.textContent = new Date().toLocaleString('en-US', { timeZone: e.dataset.tz, weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' there'), 30000);
      // marking happens in place: the row slides out of a tab it no longer belongs to, the tab counts move, and a toast offers undo for 2s
      const ease = { duration: 340, easing: 'cubic-bezier(.2,.7,.2,1)' };
      const fold = row => [{ opacity: 1, transform: 'none', height: row.offsetHeight + 'px', marginBottom: '8px', paddingTop: '16px', paddingBottom: '16px' }, { opacity: 0, transform: 'translateX(28px)', height: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px' }];
      const out = row => { row.style.overflow = 'hidden'; row.animate(fold(row), ease).finished.then(() => { row.hidden = true; row.style.overflow = ''; }); };
      const back = row => { row.hidden = false; row.style.overflow = 'hidden'; row.animate(fold(row).reverse(), ease).finished.then(() => row.style.overflow = ''); };
      const bump = (k, d) => document.querySelectorAll('.tabs a[href="/?tab=' + k + '"]').forEach(a => a.textContent = a.textContent.replace(/\\((\\d+)\\)/, (_, n) => '(' + (+n + d) + ')'));
      let timer;
      const toast = (text, undo, ms = 2000) => {
        const t = document.querySelector('.toast');
        t.querySelector('span').textContent = text; t.querySelector('button').hidden = !undo; t.querySelector('button').onclick = undo;
        t.classList.add('on'); clearTimeout(timer); timer = setTimeout(() => t.classList.remove('on'), ms);
      };
      // the picked meeting time as the prospect reads it (the row's local time zone)
      document.addEventListener('input', e => {
        if (!e.target.matches('form.meet [name=when]')) return;
        const tz = e.target.closest('.row').querySelector('.lt')?.dataset.tz, d = new Date(e.target.value);
        e.target.form.querySelector('.mt').textContent = tz && !isNaN(d) ? 'Your time. For them: ' + d.toLocaleString('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : '';
      });
      document.addEventListener('submit', async e => {
        const f = e.target, row = f.closest('.row');
        if (f.matches('form.meet')) {
          e.preventDefault(); f.querySelector('button').disabled = true;
          const fd = new FormData(f); fd.set('at', new Date(f.when.value).toISOString());
          let r;
          try { r = await (await fetch('/meet', { method: 'POST', body: fd })).json(); }
          catch { r = { msg: 'Could not send, check the connection' }; }
          f.querySelector('button').disabled = false; toast(r.msg, null, 5000);
          if (r.ok) {
            // the invite is the booking: mark the row Call booked, with the time as the note when there is none
            f.querySelector('.mt').textContent = '✓ ' + r.msg;
            const m = row.querySelector('form.mark'), b = m.querySelector('[name=outcome][value=booked]');
            if (b) { if (!m.note.value.trim()) m.note.value = 'Meeting ' + r.when; m.dataset.invited = '1'; m.requestSubmit(b); }
          }
          return;
        }
        if (f.matches('form.send:not(.mark):not(.mail-form):not(.text-form)')) {
          e.preventDefault(); f.querySelector('button').disabled = true;
          let r;
          try { r = await (await fetch('/send', { method: 'POST', body: new FormData(f), headers: { accept: 'application/json' } })).json(); }
          catch { r = { msg: 'Could not send, check the connection' }; }
          f.querySelector('button').disabled = false; toast(r.msg);
          if (r.ok) { const d = row.querySelector('.sent') || f.insertAdjacentElement('afterend', Object.assign(document.createElement('div'), { className: 'sent label' })); d.textContent = 'Sent to ' + r.to + ' · ' + r.at.slice(0, 10); }
          return;
        }
        if (!f.matches('form.mark') || !e.submitter) return;
        e.preventDefault();
        // Call booked goes through the invite, so every booked call lands in the calendars
        const meet = row.querySelector('details.meet');
        if (meet && e.submitter.value === 'booked' && !f.dataset.invited) {
          const mf = meet.querySelector('form.meet');
          if (mf.when.value) return mf.requestSubmit(); // sends the invite, then marks the row booked (above)
          meet.open = true; mf.when.focus();
          return toast('Pick the call time, then press Call booked again: it sends the invite to all the calendars.', null, 6000);
        }
        delete f.dataset.invited;
        const note = f.querySelector('[name=note]'), next = f.querySelector('[name=next]'), buttons = f.querySelectorAll('[name=outcome]');
        let r;
        const fd = new FormData(f, e.submitter); fd.set('name', row.querySelector('form.send [name=name]')?.value.trim() || '');
        try { r = await (await fetch('/mark', { method: 'POST', body: fd, headers: { accept: 'application/json' } })).json(); }
        catch { return toast('Could not save, check the connection'); }
        const was = r.prev.outcome || 'prospects', leaves = TAB === 'due' ? !r.due : TAB === 'urgent' || r.outcome !== TAB, dueMove = r.due - r.wasDue;
        V = leaves ? r.v : ''; note.defaultValue = note.value; next.value = ''; // a row that stays reloads on the next sync, to show its new history
        bump(was, -1); bump(r.outcome, 1); bump('due', dueMove); if (r.wasUrgent) bump('urgent', -1);
        if (leaves) out(row); else buttons.forEach(b => b.classList.toggle('on', b.value === r.outcome));
        toast(row.querySelector('.biz').textContent + ': ' + r.label, async () => {
          clearTimeout(timer); document.querySelector('.toast').classList.remove('on');
          const u = await (await fetch('/undo', { method: 'POST', body: JSON.stringify({ lead: f.elements.lead.value, prev: r.prev, touch: r.touch }), headers: { 'content-type': 'application/json' } })).json();
          V = leaves ? u.v : ''; note.value = note.defaultValue = r.prev.note || '';
          bump(r.outcome, -1); bump(was, 1); bump('due', -dueMove); if (r.wasUrgent) bump('urgent', 1);
          if (leaves) back(row);
          setTimeout(() => toast('Undone'), 200);
        });
      });
      // tap to call (on the phone) tells the desk which lead this rep is calling; the toast says whether their laptop records it
      document.addEventListener('click', e => {
        const a = e.target.closest('a.call'); if (!a) return;
        fetch('/call', { method: 'POST', body: new URLSearchParams({ lead: a.closest('.row').dataset.id }), keepalive: true }).then(r => r.json())
          .then(r => { recBar(r.rec); r.rec === 'one' ? toast('Only your side of this call is recorded') : r.recorder ? toast(CONSENT, null, 5000) : toast('No laptop is recording this call'); }).catch(() => {});
      });
      // calls are recorded in the call recorder window (src/recorder.js); the desk reloads freely
      document.addEventListener('DOMContentLoaded', () => {
        document.querySelectorAll('time[datetime]').forEach(t => t.textContent = new Date(t.dateTime).toLocaleString([], { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }));
        recBar(REC0); document.querySelector('.recbar button')?.addEventListener('click', openRec);
        const arm = document.querySelector('.arm'); if (!arm) return;
        if (PHONE) return arm.remove(); // phones dial, they do not record
        arm.onclick = openRec; // never reopens /recorder in a window that is already recording, that would drop its audio
      });</script>
      <div class="toast" role="status" aria-live="polite"><span></span><button type="button">Undo</button></div>
      ${CONFIG.record_calls === false ? '' : '<button type="button" class="arm">● Call recorder</button>'}
      <p class="label">${esc(BRAND)}</p><h1>${esc(TITLE)}</h1>
      <div class="recbar" role="alert" hidden><span></span><button type="button"></button></div>
      <div class="stats"><div class="panel"><span class="label">Leads</span><b>${Object.values(counts).reduce((a, b) => a + b, 0)}</b></div><div class="panel"><span class="label">To call</span><b>${counts.prospects || 0}</b></div><div class="panel"><span class="label">Your calls</span><b>${st.mine}</b></div><div class="panel"><span class="label">Recorded</span><b>${st.rec}</b></div></div>${flash}
      <div class="tabs label">${Object.entries(TABS).map(([t, v]) => `<a href="/?tab=${esc(t)}" class="${t === tab ? 'on' : ''}${t === 'urgent' ? ' hot' : ''}">${esc(v)} (${t === 'due' ? due : t === 'urgent' ? urgent : counts[t] || 0})</a>`).join('')}</div>
      <form class="filters" method="get" action="/"><input type="hidden" name="f" value="1">${sel('state', 'All states')}${sel('city', 'All cities')}${sel('category', 'All categories')}
        <input name="q" type="search" placeholder="Search name, phone, note" value="${esc(F.q)}" aria-label="Search"><button>Filter</button>${F.state || F.city || F.category || F.q ? '<a class="tel" href="/?f=1">Clear</a>' : ''}</form>`;

    // each tab filter takes one bound value; urgent's is a stamp later than any ISO date, so it keeps every urgent row
    const inTab = tab === 'due' ? `${NEXT} <= ?` : tab === 'urgent' ? 'l.id IN (SELECT lead_id FROM urgent WHERE at <= ?)' : "coalesce(l.outcome, 'prospects') = ?", key = tab === 'due' ? today() : tab === 'urgent' ? '9' : tab;
    const { results } = await env.DB.prepare(`SELECT l.*, ${NEXT} next_at, u.name by_name, s.name sent_by_name, ur.reason urgent_reason, ur.at urgent_at FROM leads l LEFT JOIN users u ON u.id = l.outcome_by LEFT JOIN users s ON s.id = l.sent_by LEFT JOIN urgent ur ON ur.lead_id = l.id
      WHERE ${inTab} AND ${W} ORDER BY ${tab === 'due' ? 'next_at, l.id' : tab === 'urgent' ? 'urgent_at, l.id' : tab === 'prospects' ? 'l.created_at, l.id' : 'l.outcome_at DESC'} LIMIT 500`).bind(key, ...args).all(); // ponytail: first 500 rows, page it if a tab ever holds more
    // every call to the lead, newest first: when, who called, how long, the recording and its transcript
    const calls = {};
    for (const c of (await env.DB.prepare(`SELECT c.id, c.lead_id, c.user_id, c.started_at, c.ended_at, c.seconds, c.audio_key, c.transcript, u.name caller FROM calls c LEFT JOIN users u ON u.id = c.user_id
      WHERE c.lead_id IN (SELECT l.id FROM leads l WHERE ${inTab} AND ${W}) ORDER BY c.id DESC`).bind(key, ...args).all()).results) (calls[c.lead_id] ||= []).push(c);
    // every touch on the lead, newest first
    const touches = {};
    for (const t of (await env.DB.prepare(`SELECT t.lead_id, t.at, t.outcome, t.note, t.next_at, u.name who FROM touches t LEFT JOIN users u ON u.id = t.user_id
      WHERE t.lead_id IN (SELECT l.id FROM leads l WHERE ${inTab} AND ${W}) ORDER BY t.id DESC`).bind(key, ...args).all()).results) (touches[t.lead_id] ||= []).push(t);
    const meetings = {}; // each lead's meeting (NEWEST, src/meet.js)
    for (const m of (await env.DB.prepare(`SELECT m.*, ${REPLIED} replied FROM meetings m WHERE ${NEWEST} AND m.lead_id IN (SELECT l.id FROM leads l WHERE ${inTab} AND ${W})`).bind(key, ...args).all()).results) meetings[m.lead_id] = m;
    const texts = {}; // each lead's newest text
    if (SMS) for (const t of (await env.DB.prepare(`SELECT t.* FROM texts t WHERE t.id IN (SELECT max(id) FROM texts WHERE status != 'canceled' GROUP BY lead_id) AND t.lead_id IN (SELECT l.id FROM leads l WHERE ${inTab} AND ${W})`).bind(key, ...args).all()).results) texts[t.lead_id] = t;
    const touchLog = list => list ? `<details class="extra" style="margin-top:6px"><summary>History (${list.length})</summary>${list.map(t => `<div><span class="meta">${esc(t.at.slice(0, 10))}${t.who ? ` · ${esc(t.who)}` : ''}:</span> ${esc(TABS[t.outcome] || t.outcome)}${t.note ? `, ${esc(t.note)}` : ''}${t.next_at ? ` <span class="meta">· next ${esc(t.next_at)}</span>` : ''}</div>`).join('')}</details>` : '';
    const callLog = list => list ? `<div class="calls">${list.map(c => `<details><summary>☎ <time datetime="${esc(c.started_at)}">${esc(c.started_at.slice(0, 16).replace('T', ' '))}</time>${c.caller ? ` · ${esc(c.caller)}` : ''}${c.seconds ? ` · ${Math.floor(c.seconds / 60)}:${String(c.seconds % 60).padStart(2, '0')}` : ''}${c.audio_key ? '' : c.ended_at ? ' · not recorded' : ' · on the call'}</summary>
      ${c.audio_key ? `<audio controls preload="none" src="/rec/${c.id}"></audio><div class="transcript">${esc(c.transcript ?? 'No transcript (transcription failed).') || 'No speech heard.'}</div>` : ''}</details>`).join('')}</div>` : '';
    const rows = results.map(s => {
      const p = phone(s.phone, CC), live = (calls[s.id] || []).find(c => !c.ended_at && c.user_id !== me.id && c.started_at > minsAgo(45));
      const links = [...(s.website ? [{ label: 'Website', url: /^https?:\/\//i.test(s.website) ? s.website : `https://${s.website}` }] : []), ...parse(s.links, [])].filter(l => /^https?:\/\//i.test(l?.url || ''));
      const extra = Object.entries(parse(s.extra, {}) || {});
      return `<div class="row panel" id="lead-${s.id}" data-id="${s.id}">
      <div><div class="biz">${esc(s.company || s.name || 'No name')}</div><div class="meta">${esc([s.category, s.city, s.state].filter(Boolean).join(' · '))}${localTime(s.state)}</div>
        <div style="margin-top:6px">${p ? `<a class="tel call" href="tel:${esc(p.tel)}">☎ ${esc(p.show)}</a> <a class="call zoom" href="zoomphonecall://${esc(p.tel)}" title="Call with Zoom Phone">Zoom call</a>${SMS ? textButton : ''} <span class="meta">·</span> <a class="tel" href="https://wa.me/${esc(p.tel.slice(1))}" target="_blank" rel="noopener">WhatsApp</a>` : '<span class="meta">no phone</span>' + (SMS ? textButton : '')}${s.company && s.name ? ` <span class="meta">· ${esc(s.name)}</span>` : ''}</div>
        ${SMS ? `<div class="text-box" hidden>${textForm({ lead: s.id, to: p?.show, tz: tzOf(s.state), list: TEXTS })}</div>${texts[s.id] ? `<div class="meta" style="margin-top:4px">${textLine(texts[s.id])}</div>` : ''}` : ''}
        ${s.email && !EMAIL ? `<div class="meta" style="margin-top:4px"><a class="tel" href="mailto:${esc(s.email)}">${esc(s.email)}</a></div>` : ''}
        ${s.urgent_at ? `<div class="urgent">Urgent: ${esc(s.urgent_reason || 'call first')}</div>` : ''}${live ? `<div class="live">${esc(live.caller || 'Someone')} is on the call</div>` : ''}${callLog(calls[s.id])}</div>
      <div><div class="links">${links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label || 'Link')}</a>`).join('')}</div>
        ${extra.length ? `<details class="extra" style="margin-top:8px"><summary>More</summary>${extra.map(([k, v]) => `<div><span class="meta">${esc(k)}:</span> ${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</div>`).join('')}</details>` : ''}</div>
      <div>${EMAIL ? `<form class="send" method="post" action="/send"><input type="hidden" name="lead" value="${s.id}">
        <input name="to" type="email" placeholder="lead@email.com" value="${esc(s.sent_to || s.email || '')}" required><input name="name" placeholder="First name" value="${esc(first(s.name))}" style="flex-basis:110px">
        ${TPLS.length > 1 ? `<select name="tpl" aria-label="Template" style="flex:1 1 140px">${TPLS.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>` : `<input type="hidden" name="tpl" value="${TPLS[0]?.id || ''}">`}<button>Send email</button></form>${s.sent_at ? `<div class="sent label">Sent to ${esc(s.sent_to)}${s.sent_by_name ? ` by ${esc(s.sent_by_name)}` : ''} · ${esc(s.sent_at.slice(0, 10))}</div>` : ''}` : ''}
        ${MEET ? `<details class="extra meet" style="margin:8px 0"><summary>Schedule meeting</summary><form class="send meet" method="post" action="/meet" style="margin-top:8px"><input type="hidden" name="lead" value="${s.id}">
          <input name="to" type="email" placeholder="prospect@email.com (if you have it)" value="${esc(s.sent_to || s.email || '')}" aria-label="Prospect email">
          <input name="when" type="datetime-local" required aria-label="Date and time, your time" title="Your time">
          <input name="also" value="${esc((MEET.invite || []).join(', '))}" aria-label="Also invite" title="Also invited (separate with commas)" style="flex-basis:100%">
          <button>Call booked: send invite</button><span class="meta mt" style="align-self:center"></span></form></details>` : ''}
        <form class="send mark" method="post" action="/mark"><button disabled hidden></button><input type="hidden" name="lead" value="${s.id}">
          <input name="note" placeholder="Note (optional)" value="${esc(s.note || '')}" style="flex-basis:100%">
          <label class="meta" style="flex-basis:100%;display:flex;align-items:center;gap:8px">Next touch <input type="date" name="next" aria-label="Next touch" style="flex:0 1 170px"></label>
          ${Object.entries(OUTCOMES).map(([k, v]) => `<button name="outcome" value="${esc(k)}" class="${s.outcome === k ? 'on' : ''}">${esc(v)}</button>`).join('')}</form>
        ${meetings[s.id] ? `<div class="meta" style="margin-top:6px"><a href="/meetings#m${meetings[s.id].id}" style="color:inherit" title="Open it in the calendar">${esc(meetingLine(meetings[s.id]))}</a>${meetingTools(meetings[s.id])}</div>` : ''}
        ${s.outcome ? `<div class="label" style="margin-top:6px">${esc(TABS[s.outcome] || s.outcome)}${s.by_name ? ` · by ${esc(s.by_name)}` : ''} · ${esc((s.outcome_at || '').slice(0, 10))}${s.next_at ? ` · next ${esc(s.next_at)}` : ''}</div>` : ''}${touchLog(touches[s.id])}</div>
    </div>`;
    }).join('');
    return html(top + (rows || '<p class="meta">Nothing here yet.</p>'), me);
  },

  // replies to the reply address (an Email Routing rule sends them to this worker): see src/email.js
  async email(message, env) {
    if (!MEET?.rsvp || String(message.to).toLowerCase() !== MEET.rsvp.toLowerCase()) { if (EMAIL) await receive(message, env, CONFIG); return; }
    // the meetings address (src/meet.js): the owner gets a copy first, then a calendar answer goes on its meeting, a reply in the Inbox
    const raw = await new Response(message.raw).arrayBuffer();
    try { await message.forward(MEET.from); } catch (e) { console.log('copy to the owner failed', e.message); }
    if (!await answer(env, raw)) await receive({ raw, to: message.to, from: message.from }, env, CONFIG);
  },

  // every minute (wrangler.template.jsonc): texts that are due, the reminder an hour before a meeting, the follow up when nobody answered
  async scheduled(event, env) {
    if (SMS) await smsTick(env, TITLE).catch(e => console.log('texts failed', e.message)); // never in the way of the meeting emails
    if (MEET) await meetingEmails(env, MEET);
  },
};

// the CRM's way in (a service binding, no web address): this desk's meetings, and canceling one the way a rep does here
export class Meetings extends WorkerEntrypoint {
  list() { return MEET ? meetingList(this.env) : []; }
  cancel({ id, note, by }) { return MEET ? cancelMeeting(this.env, MEET, { id, note, by }) : { msg: 'This desk sends no invites.' }; }
}
