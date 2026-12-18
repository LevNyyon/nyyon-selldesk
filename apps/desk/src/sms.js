import { phone } from './phone.js';

// Texts, on when desk.config.json has "sms": { "enabled": true }: the hub (/texts), "Send a text" on every lead's row and the
// scheduler. Every text in or out is a row in the texts table. A scheduled one waits there until the cron (every minute)
// hands it to the SMS gateway (the sms-gateway worker, service binding SMS), which holds the key and our number.
// out: scheduled, sending, queued (the gateway took it), sent, delivered, failed, canceled. in: received.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const js = v => JSON.stringify(v).replace(/</g, '\\u003c');
const fill = (t, v) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m);
const now = () => new Date().toISOString();
const MIN = 60000, MAX = 800;
const HELP = 'Fill ins: {hi} (Hi Dana, or Hi,), {first}, {company}, {city}, {rep_name}.';
const show = p => phone(p)?.show || p;
const local = at => `<time data-at="${esc(at)}">${esc(String(at || '').slice(0, 16).replace('T', ' '))} UTC</time>`; // the page turns it into the reader's own time
const digits = p => String(p || '').replace(/\D/g, '');

const SAY = { scheduled: 'scheduled for', sending: 'on its way', queued: 'on its way', sent: 'sent', delivered: 'delivered', failed: 'not sent', canceled: 'canceled' };
export const textLine = t => t.dir === 'in' ? `<a class="tel" href="/texts#t${digits(t.phone)}">They texted back</a> · ${local(t.at)}`
  : `Text ${SAY[t.status] || esc(t.status)}${t.status === 'failed' ? `: ${esc(t.error)}` : t.status === 'scheduled' ? ` ${local(t.send_at)}` : ` · ${local(t.sent_at || t.at)}`} · <a class="tel" href="${t.status === 'scheduled' ? '/texts?box=later' : `/texts#t${digits(t.phone)}`}">open</a>`;

export const textTemplates = env => env.DB.prepare('SELECT t.*, u.name by_name FROM text_templates t LEFT JOIN users u ON u.id = t.updated_by ORDER BY t.id').all().then(r => r.results);
export const textUnread = async env => (await env.DB.prepare("SELECT count(*) n FROM texts WHERE dir = 'in' AND read_at IS NULL").first()).n;

// one text to the gateway. Claimed first, so the scheduler and a click can never send it twice
async function dispatch(env, desk, id) {
  if (!(await env.DB.prepare("UPDATE texts SET status = 'sending', sent_at = ?, error = NULL WHERE id = ? AND status = 'scheduled'").bind(now(), id).run()).meta.changes) return null;
  const t = await env.DB.prepare('SELECT * FROM texts WHERE id = ?').bind(id).first();
  try {
    if (!env.SMS) throw new Error('texting is not set up on this desk (no SMS binding)');
    const r = await env.SMS.send({ to: t.phone, content: t.text, ref: `${desk}:${id}`.slice(0, 100) });
    await env.DB.prepare("UPDATE texts SET status = 'queued', ref = ? WHERE id = ?").bind(r.id, id).run();
    return null;
  } catch (e) {
    await env.DB.prepare("UPDATE texts SET status = 'failed', error = ? WHERE id = ?").bind(String(e.message).slice(0, 300), id).run();
    return e.message;
  }
}

// run by the cron every minute: send what is due, then ask the gateway how the recent ones did
export async function smsTick(env, desk, t = Date.now()) {
  const ago = m => new Date(t - m * MIN).toISOString(), list = (sql, ...a) => env.DB.prepare(sql).bind(...a).all().then(r => r.results);
  for (const { id } of await list("SELECT id FROM texts WHERE status = 'scheduled' AND send_at <= ? ORDER BY send_at LIMIT 20", new Date(t).toISOString())) await dispatch(env, desk, id); // ponytail: 20 a minute, plenty for texts people write by hand
  await env.DB.prepare("UPDATE texts SET status = 'failed', error = 'no answer from the gateway, check with them before you send it again' WHERE status = 'sending' AND sent_at < ?").bind(ago(10)).run();
  // queued: every minute for a day. sent: every 10 minutes for 6 hours, to see it delivered (landlines never are)
  const slow = Math.floor(t / MIN) % 10 === 0;
  for (const x of await list(`SELECT id, ref, status FROM texts WHERE ref IS NOT NULL AND ((status = 'queued' AND sent_at > ?) ${slow ? "OR (status = 'sent' AND sent_at > ?)" : ''}) ORDER BY id DESC LIMIT 20`, ago(1440), ...(slow ? [ago(360)] : []))) {
    try {
      const r = await env.SMS.status(x.ref), s = { sent: 'sent', delivered: 'delivered', failed: 'failed', expired: 'failed' }[r.status];
      const why = r.status === 'expired' ? 'our phone did not pick it up in time, check that it is on and online' : s === 'failed' ? `the phone could not send it${r.reason ? ` (${r.reason})` : ''}` : null;
      if (s && s !== x.status) await env.DB.prepare('UPDATE texts SET status = ?, error = ? WHERE id = ?').bind(s, why, x.id).run();
    } catch (e) { console.log('text status failed', x.id, e.message); }
  }
}

// the lead behind a number: the last 9 digits (a local 050... and +97250... match), whatever format the list has it in
const leadFor = (env, tel) => env.DB.prepare(`SELECT * FROM leads WHERE ${['\' \'', "'-'", "'('", "')'", "'.'"].reduce((x, c) => `replace(${x}, ${c}, '')`, 'phone')} LIKE '%' || ? LIMIT 1`).bind(digits(tel).slice(-9)).first();

// /texts/send (now or scheduled), /texts/cancel, /texts/again, /texts/read, /texts/templates; null = not a texts route
export async function smsRoute(req, env, cfg, me, P, go) {
  if (req.method !== 'POST') return null;
  const f = await req.formData(), g = k => String(f.get(k) || '').trim(), id = +g('id');
  if (P === '/texts/send') {
    const bad = msg => Response.json({ msg }), p = phone(g('to'), String(cfg.country_code || '1')), at = g('at') ? Date.parse(g('at')) : 0;
    if (!p || !/^\+[1-9]\d{7,14}$/.test(p.tel)) return bad('That phone number does not look right.');
    if (!g('text')) return bad('The text is empty.');
    if (g('at') && !(at > Date.now())) return bad('Pick a time that is still ahead, or leave it empty to send now.');
    const lead = +g('lead') ? await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(+g('lead')).first() : await leadFor(env, p.tel);
    const first = (lead?.name || '').trim().split(/\s+/)[0] || '';
    const text = fill(g('text'), { hi: first ? `Hi ${first},` : 'Hi,', first, company: lead?.company || lead?.name || '', city: lead?.city || '', rep_name: me.name || '' });
    if (text.length > MAX) return bad(`That is ${text.length} characters, the limit is ${MAX}.`);
    const t = await env.DB.prepare("INSERT INTO texts (at, dir, phone, text, lead_id, user_id, send_at, status) VALUES (?, 'out', ?, ?, ?, ?, ?, 'scheduled') RETURNING id")
      .bind(now(), p.tel, text, lead?.id || null, me.id, new Date(at || Date.now()).toISOString()).first();
    const err = at ? null : await dispatch(env, cfg.title, t.id);
    return Response.json(err ? { msg: `Not sent: ${err}.` } : { ok: true, tel: digits(p.tel), later: !!at, msg: at ? `Text to ${p.show} is scheduled.` : `Text to ${p.show} is on its way.` });
  }
  if (P === '/texts/cancel') {
    const r = await env.DB.prepare("UPDATE texts SET status = 'canceled' WHERE id = ? AND status = 'scheduled'").bind(id).run();
    return go(`/texts?box=later&${r.meta.changes ? 'ok=Canceled, it will not be sent.' : 'err=Too late, that text already went out.'}`);
  }
  if (P === '/texts/again') { // a failed text, as it was
    const t = await env.DB.prepare("UPDATE texts SET status = 'scheduled', send_at = ? WHERE id = ? AND status = 'failed' RETURNING phone").bind(now(), id).first();
    const err = t && await dispatch(env, cfg.title, id);
    return go(`/texts?${err ? `err=${encodeURIComponent(`Not sent: ${err}.`)}` : 'ok=On its way.'}${t ? `#t${digits(t.phone)}` : ''}`);
  }
  if (P === '/texts/read') { await env.DB.prepare("UPDATE texts SET read_at = ? WHERE dir = 'in' AND read_at IS NULL AND phone = ?").bind(now(), g('phone')).run(); return Response.json({}); }
  if (P === '/texts/templates') {
    if (f.get('del') && id) await env.DB.prepare('DELETE FROM text_templates WHERE id = ?').bind(id).run();
    else if (!g('name') || !g('body')) return go('/texts?box=templates&err=A template needs a name and a text.');
    else if (id) await env.DB.prepare('UPDATE text_templates SET name = ?, body = ?, updated_at = ?, updated_by = ? WHERE id = ?').bind(g('name'), g('body'), now(), me.id, id).run();
    else await env.DB.prepare('INSERT INTO text_templates (name, body, updated_at, updated_by) VALUES (?, ?, ?, ?)').bind(g('name'), g('body'), now(), me.id).run();
    return go(`/texts?box=templates&ok=${f.get('del') ? 'Template deleted.' : 'Template saved.'}`);
  }
  return null;
}

// the text box: on a lead's row, in a conversation (to = the number, fixed) and in New text (to = null, typed). tz: the lead's zone
export const textForm = ({ lead, to, fixed, tz, list }) => `<form class="send text-form" style="margin-top:8px"${tz ? ` data-tz="${esc(tz)}"` : ''}>${lead ? `<input type="hidden" name="lead" value="${lead}">` : ''}
  ${fixed ? `<input type="hidden" name="to" value="${esc(to)}">` : `<input name="to" type="tel" placeholder="${lead ? 'Mobile number' : 'Mobile number, or type a lead\'s name'}" value="${esc(to || '')}" required aria-label="Mobile number"${lead ? '' : ' list="leads" autocomplete="off"'}>`}
  ${list.length ? `<select aria-label="Use a template" onchange="if (TEXTS[this.value]) this.form.text.value = TEXTS[this.value]"><option value="">Use a template</option>${list.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>` : ''}
  <textarea name="text" required maxlength="${MAX}" placeholder="Your text" aria-label="Your text" style="min-height:76px"></textarea>
  <label class="meta" style="display:flex;align-items:center;gap:8px;flex:1 1 260px">Send at <input type="datetime-local" name="when" aria-label="Send at, your time. Empty sends it now"></label>
  <button>Send now</button><span class="meta tt" role="status" style="flex-basis:100%"></span></form>`;

// the Text button on a lead's card, next to its phone number; it opens the card's .text-box in place
export const textButton = `<button type="button" class="zoom" aria-expanded="false" onclick="const b = this.closest('.row').querySelector('.text-box'); b.hidden = !b.hidden; this.setAttribute('aria-expanded', !b.hidden); if (!b.hidden) [...b.querySelectorAll('[name=to], textarea')].find(x => !x.value)?.focus()">Text</button>`;

// what the text boxes need on a page: sending in place (a page load would cut a recording), the time as the lead reads it, and a
// question first when it is before 8 in the morning or after 9 in the evening for them
export const textScript = list => `<script>const TEXTS = ${js(Object.fromEntries(list.map(t => [t.id, t.body])))};
  const theirs = (d, tz, o) => d.toLocaleString('en-US', { timeZone: tz, ...o }), LONG = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' };
  const zone = f => f.dataset.tz || [...document.querySelectorAll('#leads option')].find(o => o.value === f.to.value)?.dataset.tz; // New text: the picked lead's
  document.addEventListener('DOMContentLoaded', () => document.querySelectorAll('time[data-at]').forEach(t => { t.textContent = new Date(t.dataset.at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); }));
  document.addEventListener('input', e => {
    const f = e.target.form; if (!f?.matches('.text-form') || e.target.name !== 'when') return;
    const d = new Date(e.target.value), ok = !isNaN(d), tz = zone(f);
    f.querySelector('button').textContent = ok ? 'Schedule' : 'Send now';
    f.querySelector('.tt').textContent = ok ? 'Your time.' + (tz ? ' For them: ' + theirs(d, tz, LONG) : '') : '';
  });
  document.addEventListener('submit', async e => {
    const f = e.target; if (!f.matches('form.text-form')) return;
    e.preventDefault();
    const say = m => { f.querySelector('.tt').textContent = m; }, b = f.querySelector('button'), at = f.when.value ? new Date(f.when.value) : null, tz = zone(f);
    if (at && at < Date.now()) return say('That time has passed. Pick a later one, or empty it to send now.');
    const h = tz ? +theirs(at || new Date(), tz, { hour: 'numeric', hourCycle: 'h23' }) : 12;
    if ((h < 8 || h >= 21) && !confirm('For them it ' + (at ? 'will be ' : 'is ') + theirs(at || new Date(), tz, { hour: 'numeric', minute: '2-digit', weekday: 'long' }) + '. Send anyway?')) return;
    b.disabled = true; say('Sending');
    const fd = new FormData(f); fd.set('at', at ? at.toISOString() : '');
    let r; try { r = await (await fetch('/texts/send', { method: 'POST', body: fd })).json(); } catch { r = { msg: 'Could not send, check the connection.' }; }
    b.disabled = false;
    if (!r.ok) return say(r.msg);
    f.reset(); b.textContent = 'Send now'; say('✓ ' + r.msg);
    if (f.closest('.texts')) { history.replaceState(null, '', '/texts?' + (r.later ? 'box=later&' : '') + 'ok=' + encodeURIComponent(r.msg) + (r.later ? '' : '#t' + r.tel)); location.reload(); }
  });</script>`;

const gateway = async env => { try { return await env.SMS.info(); } catch { return null; } }; // { from, ready }, null when it is out of reach

// the Texts view: conversations (one row per number, opens in place), ?box=later (scheduled), ?box=new, ?box=templates
export async function textPage(env, cfg, me, url, tzOf) {
  const box = url.searchParams.get('box') || '', list = await textTemplates(env), gw = await gateway(env);
  const later = (await env.DB.prepare("SELECT t.*, coalesce(l.company, l.name) business, l.name person, l.state, u.name by_name FROM texts t LEFT JOIN leads l ON l.id = t.lead_id LEFT JOIN users u ON u.id = t.user_id WHERE t.status = 'scheduled' ORDER BY t.send_at").all()).results;
  const tab = (k, label) => `<a href="/texts${k ? `?box=${k}` : ''}" class="${box === k ? 'on' : ''}">${label}</a>`;
  const nav = `<style>.mbx a.on{color:var(--accent)} .label time{white-space:nowrap} .chat{margin-bottom:6px} .chat summary{cursor:pointer;padding:12px 16px;list-style:none} .chat summary::-webkit-details-marker{display:none} .chat.new summary b{font-weight:700} .chat .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--accent);margin-right:6px}
    .chat .in{padding:4px 16px 16px} .log{display:flex;flex-direction:column;gap:8px;max-height:420px;overflow:auto;padding:4px 0 8px} .msg{max-width:min(78%,520px)} .msg p{white-space:pre-wrap;overflow-wrap:anywhere;padding:8px 12px;border:1px solid var(--line);border-radius:12px 12px 12px 3px} .msg.out{align-self:flex-end;text-align:right} .msg.out p{text-align:left;background:var(--ink);color:var(--paper);border-radius:12px 12px 3px 12px} .msg form{display:inline} .link{background:none;border:0;padding:0;color:var(--accent);font:inherit;text-decoration:underline} .link:hover{background:none;color:var(--ink)} .bad{color:var(--bad)}</style>
    <div class="links mbx" style="margin:4px 0 14px">${tab('', 'Conversations')}${tab('later', `Scheduled${later.length ? ` (${later.length})` : ''}`)}${tab('new', 'New text')}${tab('templates', 'Templates')}
    <span class="meta" style="text-transform:none;letter-spacing:0">${gw ? `Texts go out from ${esc(show(gw.from))}` : ''}</span></div>
    ${gw?.ready ? '' : '<p class="panel flash err">Texting is not connected yet, so nothing can be sent. The desk owner has to connect the SMS gateway.</p>'}${textScript(list)}`;
  const wrap = inner => `${nav}<div class="texts">${inner}</div>`;

  if (box === 'templates') {
    const one = t => `<form class="send panel" method="post" action="/texts/templates" style="padding:14px 16px;margin-bottom:10px">${t.id ? `<input type="hidden" name="id" value="${t.id}">` : ''}
      <input name="name" placeholder="Template name, e.g. Missed you" value="${esc(t.name || '')}" required aria-label="Template name" style="flex-basis:100%"><textarea name="body" placeholder="Text" required maxlength="${MAX}" aria-label="Text" style="min-height:90px">${esc(t.body || '')}</textarea>
      <button>${t.id ? 'Save' : 'Add template'}</button>${t.id ? `<button name="del" value="1" class="ghost" formnovalidate onclick="return confirm('Delete this template?')">Delete</button>${t.by_name ? `<span class="meta" style="align-self:center">Last edited by ${esc(t.by_name)}</span>` : ''}` : ''}</form>`;
    return wrap(`<p class="meta" style="margin-bottom:12px">${HELP} Templates show up wherever you write a text.</p>${list.map(one).join('')}<p class="label" style="margin:22px 0 10px">New template</p>${one({})}`);
  }
  if (box === 'new') {
    const { results } = await env.DB.prepare("SELECT name, company, phone, city, state FROM leads WHERE coalesce(phone, '') != '' ORDER BY coalesce(company, name) LIMIT 3000").all();
    return wrap(`<datalist id="leads">${results.map(l => { const p = phone(l.phone, String(cfg.country_code || '1')); return p ? `<option value="${esc(p.show)}" data-tz="${esc(tzOf(l.state))}">${esc([l.company, l.name, l.city].filter(Boolean).join(', '))}</option>` : ''; }).join('')}</datalist>
      <div class="panel" style="padding:16px 18px"><b>New text</b>${textForm({ to: url.searchParams.get('to') || '', list })}<p class="meta" style="margin-top:8px">${HELP} Leave the time empty to send now.</p></div>`);
  }
  if (box === 'later') return wrap(later.map(t => { const tz = tzOf(t.state); return `<div class="panel" style="padding:12px 16px;margin-bottom:6px">
      <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><span><b>${esc(t.business || show(t.phone))}</b> <span class="meta">· ${esc(show(t.phone))}${t.by_name ? ` · by ${esc(t.by_name)}` : ''}</span></span><span class="label">${local(t.send_at)}</span></div>
      ${tz ? `<div class="meta">For them: ${esc(new Date(t.send_at).toLocaleString('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }))}</div>` : ''}
      <div style="white-space:pre-wrap;margin:6px 0 8px">${esc(t.text)}</div><form method="post" action="/texts/cancel"><input type="hidden" name="id" value="${t.id}"><button class="ghost">Cancel</button></form></div>`; }).join('') || '<p class="meta">Nothing is scheduled. Pick a time under any text to send it later.</p>');

  // ponytail: the newest 1000 texts make the conversations, page it when a desk outgrows that
  const chats = new Map();
  for (const t of (await env.DB.prepare(`SELECT t.*, coalesce(l.company, l.name) business, l.name person, l.state, u.name by_name FROM texts t LEFT JOIN leads l ON l.id = t.lead_id LEFT JOIN users u ON u.id = t.user_id
    WHERE t.status NOT IN ('scheduled', 'canceled') ORDER BY t.id DESC LIMIT 1000`).all()).results) chats.has(t.phone) ? chats.get(t.phone).push(t) : chats.set(t.phone, [t]);
  const rows = [...chats].map(([tel, msgs]) => {
    const last = msgs[0], who = msgs.find(m => m.business) || last, fresh = msgs.some(m => m.dir === 'in' && !m.read_at);
    return `<details class="panel chat${fresh ? ' new' : ''}" id="t${digits(tel)}" data-phone="${esc(tel)}"><summary><div style="display:flex;justify-content:space-between;gap:12px"><span>${fresh ? '<span class="dot"></span>' : ''}<b>${esc(who.business || show(tel))}</b> <span class="meta">· ${esc([who.person !== who.business && who.person, show(tel)].filter(Boolean).join(' · '))}</span></span><span class="label">${local(last.sent_at || last.at)}</span></div>
      <div class="meta" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${last.dir === 'out' ? (last.status === 'failed' ? '<span class="bad">Not sent:</span> ' : 'You: ') : ''}${esc(last.text.replace(/\s+/g, ' ').slice(0, 160))}</div></summary>
      <div class="in"><div class="log">${msgs.toReversed().map(m => `<div class="msg ${m.dir}"><p>${esc(m.text)}</p><span class="meta">${local(m.sent_at || m.at)}${m.dir === 'out' ? `${m.by_name ? ` · ${esc(m.by_name)}` : ''} · ${m.status === 'failed' ? `<span class="bad">not sent: ${esc(m.error)}</span> <form method="post" action="/texts/again"><input type="hidden" name="id" value="${m.id}"><button class="link">Send again</button></form>` : esc(SAY[m.status] || m.status)}` : ''}</span></div>`).join('')}</div>
      ${textForm({ to: tel, fixed: true, lead: who.lead_id, tz: tzOf(who.state), list })}</div></details>`;
  }).join('');
  return wrap((rows || '<p class="meta">No texts yet. Open New text, or Send a text on a lead.</p>') + `<script>
    // one conversation open at a time, kept open when the page refreshes; opening it marks it read
    document.querySelectorAll('.chat').forEach(c => c.addEventListener('toggle', () => {
      if (!c.open) { if (location.hash === '#' + c.id) history.replaceState(null, '', location.pathname + location.search); return; }
      document.querySelectorAll('.chat[open]').forEach(o => { if (o !== c) o.open = false; });
      history.replaceState(null, '', '#' + c.id); const l = c.querySelector('.log'); l.scrollTop = l.scrollHeight;
      if (c.classList.contains('new')) { c.classList.remove('new'); c.querySelector('.dot').remove(); fetch('/texts/read', { method: 'POST', body: new URLSearchParams({ phone: c.dataset.phone }) }); }
    }));
    const opened = location.hash && document.getElementById(location.hash.slice(1)); if (opened) opened.open = true;</script>`);
}
