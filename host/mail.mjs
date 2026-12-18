// Email here. The cloud desks send with Cloudflare Email Service and get replies through Email Routing; this install sends
// from your own mailbox over SMTP and reads its inbox over IMAP (Gmail: an app password). No extra packages: Node's TLS.
//   mailer(c)          -> env.EMAIL, with the same send({ from, to, cc, replyTo, subject, text, html, headers, attachments })
//   pollInbox(...)     -> hands new mail that belongs to the desk (a lead, a meeting guest, a reply to our mail) to its email()
import tls from 'node:tls';
import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { once } from 'node:events';
import PostalMime from 'postal-mime';

// ---- sending
const b64 = b => Buffer.from(b).toString('base64').replace(/.{76}/g, '$&\r\n');
const word = s => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;
const one = a => typeof a === 'string' ? { email: a } : { email: a.email || a.address, name: a.name };
const list = a => [].concat(a || []).flatMap(x => typeof x === 'string' ? x.split(',') : [x]).map(x => typeof x === 'string' ? x.trim() : x).filter(Boolean).map(one);
const show = a => a.name ? (/^[\x20-\x7e]*$/.test(a.name) ? `"${a.name.replace(/["\\]/g, '')}" <${a.email}>` : `${word(a.name)} <${a.email}>`) : a.email;
const part = (type, body) => `Content-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(body)}`;
function mime(m, from, id) {
  const to = list(m.to), cc = list(m.cc), rt = list(m.replyTo), B = () => 'b' + crypto.randomBytes(12).toString('hex');
  const head = [`From: ${show(from)}`, to.length && `To: ${to.map(show).join(', ')}`, cc.length && `Cc: ${cc.map(show).join(', ')}`, rt.length && `Reply-To: ${rt.map(show).join(', ')}`,
    `Subject: ${word(m.subject || '')}`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${id}>`, 'MIME-Version: 1.0',
    ...Object.entries(m.headers || {}).map(([k, v]) => `${k}: ${v}`)].filter(Boolean);
  let body;
  if (m.text && m.html) { const b = B(); body = `Content-Type: multipart/alternative; boundary="${b}"\r\n\r\n--${b}\r\n${part('text/plain', m.text)}\r\n--${b}\r\n${part('text/html', m.html)}\r\n--${b}--`; }
  else body = part(m.html ? 'text/html' : 'text/plain', m.html || m.text || '');
  const files = [].concat(m.attachments || []);
  if (files.length) {
    const b = B();
    body = `Content-Type: multipart/mixed; boundary="${b}"\r\n\r\n--${b}\r\n${body}\r\n` + files.map(f => {
      const data = typeof f.content === 'string' ? Buffer.from(f.content) : Buffer.from(f.content instanceof ArrayBuffer ? new Uint8Array(f.content) : f.content);
      return `--${b}\r\nContent-Type: ${f.type || 'application/octet-stream'}; name="${f.filename}"\r\nContent-Disposition: ${f.disposition || 'attachment'}; filename="${f.filename}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(data)}\r\n`;
    }).join('') + `--${b}--`;
  }
  return head.join('\r\n') + '\r\n' + body + '\r\n';
}

// a line protocol over a socket: read() gives the next complete SMTP reply (its last line has a space after the code)
function line(sock) {
  let buf = '', waiting = [], failed = null;
  const pump = () => { while (waiting.length) { const m = buf.match(/^(?:\d{3}-[^\r\n]*\r\n)*(\d{3})[ \r][^\n]*\n/); if (!m) return; buf = buf.slice(m[0].length); waiting.shift().ok({ code: +m[1], text: m[0].trim() }); } };
  const onData = d => { buf += d.toString('utf8'); pump(); }, onErr = e => { failed = e; waiting.splice(0).forEach(w => w.no(e)); };
  sock.on('data', onData); sock.on('error', onErr); sock.on('close', () => onErr(new Error('the mail server hung up')));
  const read = () => new Promise((ok, no) => { if (failed) return no(failed); waiting.push({ ok, no }); pump(); });
  return {
    async cmd(text, expect) {
      if (text != null) sock.write(text + '\r\n');
      const r = await read();
      if (expect && Math.floor(r.code / 100) !== expect) throw new Error(`mail server: ${r.text.split('\n').pop()}`);
      return r;
    },
    off() { sock.off('data', onData); sock.off('error', onErr); sock.removeAllListeners('close'); },
  };
}

async function smtp(s, envelopeFrom, rcpts, data) {
  const host = s.host, port = +s.port || 465, secure = port === 465 || s.secure === true;
  let sock = secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
  sock.setTimeout(60_000, () => sock.destroy(new Error('the mail server stopped answering')));
  await once(sock, secure ? 'secureConnect' : 'connect');
  let c = line(sock);
  await c.cmd(null, 2); await c.cmd(`EHLO ${os.hostname() || 'localhost'}`, 2);
  if (!secure) { await c.cmd('STARTTLS', 2); c.off(); sock = tls.connect({ socket: sock, servername: host }); await once(sock, 'secureConnect'); c = line(sock); await c.cmd(`EHLO ${os.hostname() || 'localhost'}`, 2); }
  await c.cmd('AUTH PLAIN ' + Buffer.from(`\0${s.user}\0${s.pass}`).toString('base64'), 2);
  await c.cmd(`MAIL FROM:<${envelopeFrom}>`, 2);
  for (const r of rcpts) await c.cmd(`RCPT TO:<${r}>`, 2);
  await c.cmd('DATA', 3);
  sock.write(data.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..') + '.\r\n');
  await c.cmd(null, 2);
  sock.end('QUIT\r\n');
}

export function mailer(c) {
  const s = c.mail?.smtp;
  if (!s?.host || !s.user || !s.pass) return null;
  return {
    async send(m) {
      const from = one(m.from || { email: c.mail.address, name: c.mail.name }), id = `${crypto.randomUUID()}@${(from.email.split('@')[1] || 'localhost')}`;
      const rcpts = [...list(m.to), ...list(m.cc), ...list(m.bcc)].map(a => a.email);
      if (!rcpts.length) throw new Error('no one to send to');
      await smtp(s, s.user, rcpts, mime(m, from, id));
      return { messageId: id };
    },
  };
}

// ---- reading the inbox
async function imap(s) {
  const host = s.host, sock = tls.connect({ host, port: +s.port || 993, servername: host });
  sock.setTimeout(120_000, () => sock.destroy(new Error('the mailbox stopped answering')));
  await once(sock, 'secureConnect');
  let buf = Buffer.alloc(0), wake = null, failed = null, n = 0;
  sock.on('data', d => { buf = Buffer.concat([buf, d]); wake?.(); });
  sock.on('error', e => { failed = e; wake?.(); }); sock.on('close', () => { failed ||= new Error('the mailbox hung up'); wake?.(); });
  const more = () => new Promise(r => { wake = () => { wake = null; r(); }; });
  // one response: untagged lines (with their {literals}) until the tagged one
  async function until(tag) {
    const items = [];
    for (let line = '', lits = []; ;) {
      if (failed) throw failed;
      const i = buf.indexOf('\r\n');
      if (i < 0) { await more(); continue; }
      const text = buf.subarray(0, i).toString('utf8'), lit = text.match(/\{(\d+)\}$/);
      if (lit) {
        if (buf.length < i + 2 + +lit[1]) { await more(); continue; }
        lits.push(Buffer.from(buf.subarray(i + 2, i + 2 + +lit[1]))); line += text; buf = buf.subarray(i + 2 + +lit[1]); continue;
      }
      buf = buf.subarray(i + 2); line += text;
      if (tag === '*' || line.startsWith(tag + ' ')) { if (!/^\S+ OK/i.test(line)) throw new Error(`mailbox: ${line.slice(0, 200)}`); return items; }
      items.push({ line, lits }); line = ''; lits = [];
    }
  }
  const q = v => `"${String(v).replace(/["\\]/g, '\\$&')}"`;
  await until('*');
  const cmd = text => { const tag = 'n' + ++n; sock.write(`${tag} ${text}\r\n`); return until(tag); };
  await cmd(`LOGIN ${q(s.user)} ${q(s.pass)}`);
  return { cmd, close: () => { sock.end(`n${++n} LOGOUT\r\n`); } };
}

const addrIn = h => (String(h || '').match(/<([^>]+)>/)?.[1] || String(h || '').trim()).toLowerCase();
const header = (raw, name) => (raw.match(new RegExp(`^${name}:([^\\r\\n]*(?:\\r?\\n[ \\t][^\\r\\n]*)*)`, 'im'))?.[1] || '').replace(/\r?\n[ \t]/g, ' ').trim();

let busy = false;
export async function pollInbox(c, db, stateFile, deliver) {
  if (busy) return; busy = true;
  const s = { user: c.mail.smtp?.user, pass: c.mail.smtp?.pass, ...c.mail.imap };
  let box;
  try {
    box = await imap(s);
    const sel = (await box.cmd('SELECT INBOX')).map(i => i.line).join(' ');
    const validity = sel.match(/UIDVALIDITY (\d+)/i)?.[1], next = +(sel.match(/UIDNEXT (\d+)/i)?.[1] || 0);
    let st = {}; try { st = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch {}
    // the first look (or a rebuilt mailbox) starts from now: older mail is not pulled in
    if (st.validity !== validity || !st.last) { fs.writeFileSync(stateFile, JSON.stringify({ validity, last: Math.max(0, next - 1) })); return; }
    const found = (await box.cmd(`UID SEARCH UID ${st.last + 1}:*`)).flatMap(i => (i.line.match(/^\* SEARCH(.*)$/i)?.[1] || '').trim().split(/\s+/)).map(Number).filter(u => u > st.last);
    const me = String(c.mail.address || '').toLowerCase(), all = c.mail.import === 'all';
    for (const uid of found.sort((a, b) => a - b)) {
      const [h] = await box.cmd(`UID FETCH ${uid} (BODY.PEEK[HEADER.FIELDS (FROM IN-REPLY-TO REFERENCES)])`);
      const head = h?.lits[0]?.toString('utf8') || '', from = addrIn(header(head, 'From'));
      const refs = JSON.stringify((header(head, 'In-Reply-To') + ' ' + header(head, 'References')).match(/<[^>]+>/g) || []);
      // only the desk's own mail: a lead or a meeting guest writing, or a reply to something the desk sent
      const ours = from && from !== me && (all || await db.prepare(`SELECT 1 FROM leads WHERE lower(email) = ?1 OR lower(sent_to) = ?1
        UNION ALL SELECT 1 FROM meetings WHERE instr(', ' || lower(guests) || ',', ', ' || ?1 || ',') > 0
        UNION ALL SELECT 1 FROM mail WHERE message_id IN (SELECT value FROM json_each(?2)) LIMIT 1`).bind(from, refs).first());
      if (ours) {
        const [m] = await box.cmd(`UID FETCH ${uid} (BODY.PEEK[])`), raw = m?.lits[0];
        if (raw) {
          const to = me || addrIn((await PostalMime.parse(raw)).to?.[0]?.address);
          await deliver({ from, to, raw: new Response(raw).body, rawSize: raw.length, headers: new Headers(), forward: async () => {}, reply: async () => {}, setReject() {} });
          console.log('mail in from', from);
        }
      }
      fs.writeFileSync(stateFile, JSON.stringify({ validity, last: uid }));
    }
  } finally { busy = false; try { box?.close(); } catch {} }
}
