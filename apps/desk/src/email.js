import PostalMime from 'postal-mime';

// Optional email module, on when desk.config.json has "email": { "enabled": true }.
// Sending: Cloudflare Email Sending (send_email binding). A rep whose login is on the sending domain (e.g. a rep logged in as dana@<that domain>)
// sends as that address; everyone else sends as email.from. Receiving: an Email Routing rule sends a rep's address to this
// worker. Every email in or out is kept in the mail table (attachments in R2 under mail/), and the Mailbox tab is a small
// client over it: Inbox, Sent, open, reply, compose.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fill = (t, v) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m);
const firstName = n => (n || '').trim().split(/\s+/)[0] || '';
const leadVars = (lead, first) => ({ hi: first ? `Hi ${first},` : 'Hi,', first: first || '', name: lead?.name || '', company: lead?.company || lead?.name || '', city: lead?.city || '' });
const js = v => JSON.stringify(v).replace(/</g, '\\u003c');
const domainOf = a => String(a || '').split('@')[1]?.toLowerCase() || '';
const now = () => new Date().toISOString();
const when = at => String(at || '').slice(0, 16).replace('T', ' ');
const EMAILS = /^([^@\s,]+@[^@\s,]+\.[a-z]{2,})(\s*,\s*[^@\s,]+@[^@\s,]+\.[a-z]{2,})*$/i;

// the rep's own mailbox (their login on the sending domain); null = the owner, who sees every mailbox
export const myBox = (cfg, me) => domainOf(me.email) === domainOf(cfg.email.from) ? me.email : null;
const sigVars = (cfg, me) => ({ rep_name: me.name || '', rep_email: myBox(cfg, me) || cfg.email.from, rep_phone: cfg.email.phone || '' });

// a plain looking email (paragraphs, simple links), the rep's signature, then the quoted message when replying
const FONT = 'font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif';
const linkify = t => t.replace(/https?:\/\/[^\s<]+|[\w.+-]+@[\w-]+(\.[\w-]+)+/g, u => `<a href="${u.startsWith('http') ? u : 'mailto:' + u}" style="color:#1d4ed8;text-decoration:none">${u}</a>`);
function render(cfg, me, body, quote) {
  const sig = fill(cfg.email.signature || '{rep_name}', sigVars(cfg, me)).split('\n').map(s => s.trim()).filter(Boolean);
  const paras = String(body || '').trim().split(/\n{2,}/).map(p => `<p style="margin:0 0 16px">${linkify(esc(p)).replace(/\n/g, '<br>')}</p>`).join('');
  const site = t => t.replace(/(^|\s)([a-z0-9-]+\.[a-z]{2,})(?=\s|$)/gi, (_, s, d) => `${s}<a href="https://${d}" style="color:#1d4ed8;text-decoration:none">${d}</a>`);
  const sigHtml = `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 0;border-collapse:collapse"><tr><td style="border-left:2px solid #2563eb;padding:1px 0 1px 12px;${FONT};font-size:13px;line-height:1.6;color:#5b6170">`
    + sig.map((l, i) => i ? `<div>${site(linkify(esc(l)))}</div>` : `<div style="font-weight:600;font-size:14px;color:#16181d">${esc(l)}</div>`).join('') + '</td></tr></table>';
  const q = quote ? `<blockquote style="margin:24px 0 0;padding:0 0 0 12px;border-left:2px solid #d7dbe2;color:#5b6170;white-space:pre-wrap">${esc(quote)}</blockquote>` : '';
  return {
    text: [String(body || '').trim(), sig.join('\n')].join('\n\n') + (quote ? `\n\n${quote}` : ''),
    html: `<div style="${FONT};font-size:15px;line-height:1.6;color:#16181d">${paras}${sigHtml}${q}</div>`,
  };
}

// send from the rep's mailbox and keep a copy in Sent. reply = the mail row being answered (threads it in the other inbox)
export async function sendMail(env, cfg, me, { to, cc, subject, body, leadId, reply }) {
  if (!env.EMAIL || !cfg.email?.from) throw new Error('email is not set up yet (no send_email binding or no "from" address)');
  const box = myBox(cfg, me), from = box || cfg.email.from, list = s => String(s || '').split(',').map(a => a.trim()).filter(Boolean);
  const quote = reply ? `On ${when(reply.at)}, ${reply.from_name || reply.from_addr} wrote:\n${String(reply.text || '').split('\n').map(l => '> ' + l).join('\n')}` : '';
  const refs = reply?.message_id ? [reply.refs, reply.message_id].filter(Boolean).join(' ').slice(-1800) : '';
  const { text, html } = render(cfg, me, body, quote);
  const r = await env.EMAIL.send({ from: { email: from, name: fill(cfg.email.from_name || '{rep_name}', sigVars(cfg, me)) }, to: list(to), ...(cc ? { cc: list(cc) } : {}),
    ...(!box && cfg.email.reply_to ? { replyTo: cfg.email.reply_to } : {}), subject, text, html,
    ...(refs ? { headers: { 'In-Reply-To': reply.message_id, References: refs } } : {}) });
  const id = r?.messageId ? `<${String(r.messageId).replace(/^<|>$/g, '')}>` : null;
  await env.DB.prepare("INSERT INTO mail (at, dir, box, from_addr, from_name, to_addr, cc, subject, text, message_id, refs, lead_id, user_id, read_at) VALUES (?1, 'out', ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?1)")
    .bind(now(), from, me.name || '', to, cc || null, subject, text, id, refs || null, leadId || null, me.id).run();
}

// editable templates (Email view, Templates); the first time they are seeded from desk.config.json's email template
export async function templates(env, cfg) {
  const all = () => env.DB.prepare('SELECT t.*, u.name by_name FROM templates t LEFT JOIN users u ON u.id = t.updated_by ORDER BY t.id').all().then(r => r.results);
  let list = await all();
  if (!list.length && cfg.email?.body) { await env.DB.prepare('INSERT INTO templates (name, subject, body, updated_at) VALUES (?, ?, ?, ?)').bind('After the call', cfg.email.subject || '', cfg.email.body, now()).run(); list = await all(); }
  return list;
}

// a template email from a lead's row (tpl = a templates row; none = the config template)
export async function sendLead(env, cfg, lead, to, first, me, tpl) {
  const t = tpl || cfg.email, v = { ...leadVars(lead, first), ...sigVars(cfg, me) };
  await sendMail(env, cfg, me, { to, subject: fill(t.subject, v), body: fill(t.body, v), leadId: lead.id });
}

export async function receive(message, env, cfg) {
  const mail = await PostalMime.parse(await new Response(message.raw).arrayBuffer());
  const from = (mail.from?.address || message.from || '').toLowerCase(), subject = mail.subject || '', box = String(message.to || '').toLowerCase();
  const lead = await env.DB.prepare('SELECT l.id, coalesce(l.company, l.name) business, u.email rep FROM leads l LEFT JOIN users u ON u.id = l.sent_by WHERE lower(l.sent_to) = ?1 OR lower(l.email) = ?1 ORDER BY l.sent_at DESC LIMIT 1').bind(from).first()
    || await env.DB.prepare("SELECT l.id, coalesce(l.company, l.name) business, NULL rep FROM meetings m JOIN leads l ON l.id = m.lead_id WHERE instr(', ' || m.guests || ',', ', ' || ? || ',') > 0 ORDER BY m.id DESC LIMIT 1").bind(from).first() // somebody we invited to a meeting
    || await env.DB.prepare("SELECT id, company business, NULL rep FROM leads WHERE length(company) >= 5 AND ? LIKE '%' || company || '%' ORDER BY length(company) DESC LIMIT 1").bind(subject).first(); // a company named in the subject (a person's first name matches too much)
  const text = (mail.text || (mail.html || '').replace(/<br\s*\/?>|<\/(p|div|tr)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')).trim();
  const refs = [].concat(mail.references || []).join(' ') || null;
  const { id } = await env.DB.prepare('INSERT INTO mail (at, dir, box, from_addr, from_name, to_addr, cc, reply_to, subject, text, message_id, refs, lead_id) VALUES (?, \'in\', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(now(), box, from, mail.from?.name || '', (mail.to || []).map(a => a.address).join(', ') || box, (mail.cc || []).map(a => a.address).join(', ') || null,
      (mail.replyTo || []).map(r => r.address).join(', ') || null, subject, text, mail.messageId || null, refs, lead?.id || null).first();
  const files = [];
  for (const [i, a] of (mail.attachments || []).entries()) {
    if (a.disposition === 'inline' && a.related) continue; // images inside the signature
    await env.AUDIO.put(`mail/${id}/${i}`, a.content, { httpMetadata: { contentType: a.mimeType || 'application/octet-stream' } });
    files.push({ n: i, name: a.filename || `attachment-${i + 1}`, type: a.mimeType, size: a.content.byteLength ?? a.content.length });
  }
  if (files.length) await env.DB.prepare('UPDATE mail SET files = ? WHERE id = ?').bind(JSON.stringify(files), id).run();
  // a copy to the rep who emailed the lead when their login is somewhere else (an address on this domain routes back here: a loop)
  const copyTo = lead?.rep && domainOf(lead.rep) !== domainOf(box) ? lead.rep : null;
  if (copyTo && env.EMAIL && cfg.email?.from) {
    const who = mail.from?.name ? `${mail.from.name} <${from}>` : from;
    try {
      await env.EMAIL.send({ from: { email: cfg.email.from, name: `${cfg.brand || 'nyyon'} desk` }, to: copyTo, replyTo: from, subject: `Reply from ${who}: ${subject}`,
        text: `${who} replied${lead ? ` about ${lead.business}` : ''}:\n\n${text.replace(/\n>.*$/s, '')}\n\nReply to this email to answer them. Everything is in the Mailbox tab of your desk.` });
    } catch (e) { console.log('copy failed', e.message); }
  }
}

export async function unread(env, cfg, me) {
  return (await env.DB.prepare("SELECT count(*) n FROM mail m WHERE m.dir = 'in' AND m.read_at IS NULL AND (?1 IS NULL OR m.box = ?1)").bind(myBox(cfg, me)).first()).n;
}

// /mail/send (compose or reply) and /mail/file/<id>/<n> (an attachment); null = not a mailbox route
export async function mailRoute(req, env, cfg, me, P, go) {
  const row = id => env.DB.prepare('SELECT m.* FROM mail m WHERE m.id = ?1 AND (?2 IS NULL OR m.box = ?2)').bind(id, myBox(cfg, me)).first();
  if (P === '/mail/send' && req.method === 'POST') {
    const f = await req.formData(), g = k => String(f.get(k) || '').trim(), to = g('to'), cc = g('cc'), reply = f.get('reply') ? await row(+f.get('reply')) : null;
    const back = msg => go(`/mail?${reply ? `m=${reply.id}&` : 'new=1&'}err=${encodeURIComponent(msg)}`);
    if (!EMAILS.test(to) || (cc && !EMAILS.test(cc))) return back('Check the email addresses (separate several with commas).');
    if (!g('body')) return back('The message is empty.');
    const lead = reply?.lead_id || (await env.DB.prepare('SELECT id FROM leads WHERE lower(email) = ? OR lower(sent_to) = ?1 LIMIT 1').bind(to.split(',')[0].trim().toLowerCase()).first())?.id;
    const L = lead && await env.DB.prepare('SELECT name, company, city FROM leads WHERE id = ?').bind(lead).first(), v = { ...leadVars(L, firstName(L?.name)), ...sigVars(cfg, me) };
    try { await sendMail(env, cfg, me, { to, cc, subject: fill(g('subject'), v) || '(no subject)', body: fill(g('body'), v), leadId: lead, reply }); } catch (e) { return back(`Sending failed: ${e.message}`); }
    return go(`/mail?box=out&ok=${encodeURIComponent(`Sent to ${to}.`)}`);
  }
  if (P === '/mail/templates' && req.method === 'POST') {
    const f = await req.formData(), g = k => String(f.get(k) || '').trim(), id = +f.get('id');
    if (f.get('del') && id) await env.DB.prepare('DELETE FROM templates WHERE id = ?').bind(id).run();
    else if (!g('name') || !g('body')) return go('/mail?templates=1&err=A template needs a name and a body.');
    else if (id) await env.DB.prepare('UPDATE templates SET name = ?, subject = ?, body = ?, updated_at = ?, updated_by = ? WHERE id = ?').bind(g('name'), g('subject'), g('body'), now(), me.id, id).run();
    else await env.DB.prepare('INSERT INTO templates (name, subject, body, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)').bind(g('name'), g('subject'), g('body'), now(), me.id).run();
    return go(`/mail?templates=1&ok=${f.get('del') ? 'Template deleted.' : 'Template saved.'}`);
  }
  const file = P.match(/^\/mail\/file\/(\d+)\/(\d+)$/);
  if (file) {
    const m = await row(+file[1]), info = m && JSON.parse(m.files || '[]').find(x => x.n === +file[2]), obj = info && await env.AUDIO.get(`mail/${m.id}/${info.n}`);
    if (!obj) return new Response('Not found', { status: 404 });
    return new Response(obj.body, { headers: { 'content-type': info.type || 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(info.name)}`, 'x-content-type-options': 'nosniff' } });
  }
  return null;
}

// the Email view: /mail (Inbox), ?box=out (Sent), ?m=<id> (one email + reply), ?new=1 (compose), ?templates=1 (edit templates)
export async function mailPage(env, cfg, me, url) {
  const p = url.searchParams, box = myBox(cfg, me), folder = p.get('box') === 'out' ? 'out' : 'in', list = await templates(env, cfg);
  const HELP = 'Fill ins: {hi} (Hi Dana, or Hi,), {first}, {company}, {city}, {rep_name}. Your signature is added at the bottom.';
  const nav = `<style>.mbx a.on{color:var(--accent)} .mrow{display:block;color:inherit;text-decoration:none;padding:12px 16px;margin-bottom:6px} .mrow.new b{font-weight:700} .mrow.new .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--accent);margin-right:6px}
    .mail form.send input, .mail form.send select{flex-basis:100%;max-width:none}</style><script>const TPL = ${js(Object.fromEntries(list.map(t => [t.id, { subject: t.subject, body: t.body }])))};</script>
    <div class="links mbx" style="margin:4px 0 14px"><a href="/mail" class="${folder === 'in' && !p.get('m') && !p.get('new') && !p.get('templates') ? 'on' : ''}">Inbox</a><a href="/mail?box=out" class="${folder === 'out' ? 'on' : ''}">Sent</a><a href="/mail?new=1" class="${p.get('new') ? 'on' : ''}">Compose</a><a href="/mail?templates=1" class="${p.get('templates') ? 'on' : ''}">Templates</a>
    <span class="meta" style="text-transform:none;letter-spacing:0">${esc(box ? `Your mailbox: ${box}` : 'All desk mailboxes')}</span></div>`;
  const picker = list.length ? `<select aria-label="Use a template" onchange="const t = TPL[this.value]; if (t) { if (!this.form.reply) this.form.subject.value = t.subject; this.form.body.value = t.body; }"><option value="">Use a template</option>${list.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>` : '';
  const form = (v = {}) => `<form class="send mail-form" method="post" action="/mail/send" style="margin-top:14px">${v.reply ? `<input type="hidden" name="reply" value="${v.reply}">` : ''}${picker}
    <input name="to" placeholder="To (several: separate with commas)" value="${esc(v.to || '')}" required aria-label="To"><input name="cc" placeholder="Cc" value="${esc(v.cc || '')}" aria-label="Cc">
    <input name="subject" placeholder="Subject" value="${esc(v.subject || '')}" aria-label="Subject"><textarea name="body" placeholder="${v.reply ? 'Your reply. The email you are answering is quoted below it.' : 'Message'}" required aria-label="Message"></textarea>
    <button>Send</button><span class="meta">${HELP}</span></form>`;

  if (p.get('templates')) {
    const one = t => `<form class="send mail-form panel" method="post" action="/mail/templates" style="padding:14px 16px;margin-bottom:10px">${t.id ? `<input type="hidden" name="id" value="${t.id}">` : ''}
      <input name="name" placeholder="Template name, e.g. After the call" value="${esc(t.name || '')}" required aria-label="Template name"><input name="subject" placeholder="Subject" value="${esc(t.subject || '')}" aria-label="Subject">
      <textarea name="body" placeholder="Body" required aria-label="Body" style="min-height:240px">${esc(t.body || '')}</textarea>
      <button>${t.id ? 'Save' : 'Add template'}</button>${t.id ? `<button name="del" value="1" class="ghost" formnovalidate onclick="return confirm('Delete this template?')">Delete</button><span class="meta">${t.by_name ? `Last edited by ${esc(t.by_name)} · ` : ''}${esc(String(t.updated_at || '').slice(0, 10))}</span>` : ''}</form>`;
    return nav + `<p class="meta" style="margin-bottom:12px">${HELP} Templates show up under Use a template in Compose and Reply, and on every lead's Send email.</p>`
      + `<div class="mail">${list.map(one).join('')}<p class="label" style="margin:22px 0 10px">New template</p>${one({})}</div>`;
  }

  if (p.get('new')) return nav + `<div class="panel mail" style="padding:16px 18px"><b>New email</b>${form({ to: p.get('to') || '' })}</div>`;

  const id = +p.get('m');
  if (id) {
    const m = await env.DB.prepare(`SELECT m.*, coalesce(l.company, l.name) business FROM mail m LEFT JOIN leads l ON l.id = m.lead_id WHERE m.id = ?1 AND (?2 IS NULL OR m.box = ?2)`).bind(id, box).first();
    if (!m) return nav + '<p class="meta">That email is not in your mailbox.</p>';
    if (m.dir === 'in' && !m.read_at) await env.DB.prepare('UPDATE mail SET read_at = ? WHERE id = ?').bind(now(), id).run();
    const files = JSON.parse(m.files || '[]'), re = 'Re: ' + String(m.subject || '').replace(/^(re|aw|fwd?):\s*/i, '');
    const to = m.dir === 'in' ? (m.reply_to || m.from_addr) : m.to_addr;
    return nav + `<div class="panel mail" style="padding:18px 20px">
      <div style="font-weight:600;font-size:17px;margin-bottom:6px">${esc(m.subject || '(no subject)')}</div>
      <div class="meta">From <b style="color:var(--ink)">${esc(m.from_name || m.from_addr)}</b> ${esc(m.from_addr)}</div>
      <div class="meta">To ${esc(m.to_addr)}${m.cc ? ` · Cc ${esc(m.cc)}` : ''} · ${esc(when(m.at))} UTC</div>
      ${m.business ? `<div class="label" style="margin-top:6px">Lead: ${esc(m.business)}</div>` : ''}
      <div style="white-space:pre-wrap;margin-top:14px;line-height:1.6">${esc(m.text || '')}</div>
      ${files.length ? `<div class="links" style="margin-top:12px">${files.map(x => `<a href="/mail/file/${m.id}/${x.n}">📎 ${esc(x.name)} (${Math.max(1, Math.round((x.size || 0) / 1024))} KB)</a>`).join('')}</div>` : ''}
      ${form({ reply: m.id, to, cc: m.dir === 'in' ? '' : m.cc || '', subject: re })}</div>`;
  }

  const { results } = await env.DB.prepare(`SELECT m.id, m.at, m.box, m.from_addr, m.from_name, m.to_addr, m.subject, substr(m.text, 1, 160) snippet, m.read_at, m.files, coalesce(l.company, l.name) business
    FROM mail m LEFT JOIN leads l ON l.id = m.lead_id WHERE m.dir = ?1 AND (?2 IS NULL OR m.box = ?2) ORDER BY m.id DESC LIMIT 100`).bind(folder, box).all();
  const rows = results.map(m => `<a class="panel mrow${folder === 'in' && !m.read_at ? ' new' : ''}" href="/mail?m=${m.id}">
    <div style="display:flex;justify-content:space-between;gap:12px"><span><span class="dot"></span><b>${esc(folder === 'in' ? m.from_name || m.from_addr : `To ${m.to_addr}`)}</b>${m.business ? ` <span class="meta">· ${esc(m.business)}</span>` : ''}${!box ? ` <span class="meta">· ${esc(m.box)}</span>` : ''}</span><span class="label">${esc(when(m.at))}</span></div>
    <div style="margin-top:2px">${esc(m.subject || '(no subject)')}${m.files ? ' 📎' : ''}</div><div class="meta" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc((m.snippet || '').replace(/\s+/g, ' '))}</div></a>`).join('');
  return nav + (rows || `<p class="meta">${folder === 'in' ? 'No email yet.' : 'Nothing sent yet.'}</p>`);
}
