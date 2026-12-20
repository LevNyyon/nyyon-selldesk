// Making and changing an install: used by the command line (bin/nyyon.mjs) and the onboarding pages (host/onboard.mjs).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, pbkdf2Sync } from 'node:crypto';
import { ROOT, CONFIG_FILE, saveConfig, dataDir, applySchema, applyMigrations } from './config.mjs';
import { whisperModel } from './ai.mjs';

export const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'sales';
const key = () => randomBytes(24).toString('base64url');
export const newPassword = () => { const A = 'abcdefghjkmnpqrstuvwxyz23456789'; return [...randomBytes(16)].map(b => A[b % A.length]).join('').match(/.{4}/g).join('-'); };
const hash = pw => { const salt = randomBytes(16); return `pbkdf2$20000$${salt.toString('base64')}$${pbkdf2Sync(pw, salt, 20000, 32, 'sha256').toString('base64')}`; };
export const cleanEmail = e => { const m = String(e || '').trim().toLowerCase(); return /^[^@\s']+@[^@\s']+\.[a-z]{2,}$/.test(m) ? m : null; };
export const WIN = process.platform === 'win32';
export const has = cmd => { try { execFileSync(WIN ? 'where' : 'which', [cmd], { stdio: 'ignore' }); return true; } catch { return false; } };
// this Node by a path that outlives an upgrade (Homebrew's /opt/homebrew/bin/node, not its versioned Cellar folder)
const NODE = WIN ? process.execPath : (() => { try { const w = execFileSync('which', ['node'], { encoding: 'utf8' }).trim(); return fs.realpathSync(w) === fs.realpathSync(process.execPath) ? w : process.execPath; } catch { return process.execPath; } })();

// the databases, opened the same way the apps open them (they also create the tables)
export async function dbs(c) {
  const { d1 } = await import('./cf.mjs');
  const crm = d1(path.join(dataDir('crm'), 'crm.db')); applyMigrations(crm.sqlite, path.join(ROOT, 'apps/crm/migrations'));
  const desks = Object.fromEntries(c.desks.map(d => { const db = d1(path.join(dataDir('desks', d.id), 'desk.db')); applySchema(db.sqlite, path.join(ROOT, 'apps/desk/schema.sql')); return [d.id, db.sqlite]; }));
  return { crm: crm.sqlite, desks };
}

// a person on every desk and in the CRM (their old sessions end). Returns the password: the one given, or a new one.
export async function setUser(c, email, name, pw = newPassword()) {
  const h = hash(pw), at = new Date().toISOString(), { crm, desks } = await dbs(c), nm = name || email.split('@')[0];
  for (const db of Object.values(desks)) {
    db.prepare('INSERT INTO users (email, name, pass, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET pass = excluded.pass, name = coalesce(?, name)').run(email, nm, h, at, name || null);
    db.prepare('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = ?)').run(email);
  }
  crm.prepare('INSERT INTO users (email, name, pass, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET pass = excluded.pass, name = coalesce(?, name)').run(email, nm, h, at, name || null);
  return pw;
}

// a desk's own settings (data/desks/<id>/desk.config.json): the default in apps/desk, then this install's mail, texts and Zoom
function deskConfig(c, d) {
  const file = path.join(dataDir('desks', d.id), 'desk.config.json');
  let cfg;
  if (fs.existsSync(file)) cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  else {
    cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps/desk/desk.config.json'), 'utf8'));
    cfg.brand = c.owner.company || 'Sales'; cfg.title = d.name;
    cfg.support_email = c.owner.email; cfg.build = { deciders: [c.owner.email] };
    Object.assign(cfg.meeting, { from_name: c.owner.name, invite: [c.owner.email], title: 'Call with {company}' });
  }
  const mail = c.mail?.address || '';
  Object.assign(cfg.email, { enabled: !!mail, from: mail });
  if (mail) Object.assign(cfg.meeting, { from: mail, organizer: cfg.meeting.organizer || mail, rsvp: mail });
  if (c.zoom) cfg.meeting.zoom ||= c.zoom;
  cfg.sms = { ...cfg.sms, enabled: !!c.sms?.httpsms_key };
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
}
// saves the settings and brings every desk's own settings in line. A running install restarts itself on this (bin start).
export function save(c) { for (const d of c.desks) deskConfig(c, d); saveConfig(c); }

// a new install: nyyon.json, the first desk, the owner's login. Returns the password (the one given, or a new one).
export async function createInstall({ name, email, company, desk, zoom, password, whisper }) {
  if (fs.existsSync(CONFIG_FILE)) throw new Error('This folder is already set up (nyyon.json exists).');
  const owner = { name: String(name || '').trim(), email: cleanEmail(email), company: String(company || '').trim() };
  if (!owner.name || !owner.email) throw new Error('Your name and a valid email are needed.');
  const deskName = String(desk || '').trim() || 'Sales';
  const c = { owner, host: '127.0.0.1', crm: { port: 4400 }, desks: [{ id: slug(deskName), name: deskName, port: 4401 }], brain: { command: 'claude', model: 'haiku' },
    whisper: { model: whisper || 'data/models/ggml-small.en.bin' }, zoom: String(zoom || '').trim(), keys: { sso: key(), local: key(), crm: key() } };
  save(c);
  return setUser(c, owner.email, owner.name, password || undefined);
}

// Whisper's model, once (466 MB). Progress: the .part file's size against the size in .size.
export async function downloadModel(c, log = console.log) {
  const file = whisperModel(c), part = file + '.part';
  if (fs.existsSync(file)) return;
  try { if (Date.now() - fs.statSync(part).mtimeMs < 60e3) return; } catch {} // another process is downloading it
  const free = (() => { try { const s = fs.statfsSync(ROOT); return s.bavail * s.bsize; } catch { return Infinity; } })();
  if (free < 2e9) return log(`Skipped the transcription model (466 MB): only ${(free / 1e9).toFixed(1)} GB free on this disk. Free some space, then run: node bin/nyyon.mjs doctor --fix`);
  const name = path.basename(file);
  log(`Downloading the transcription model ${name} (about 466 MB, once)...`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    const r = await fetch(`https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${name}`);
    if (!r.ok) return log(`Could not download the model (${r.status}). Calls are still recorded; run doctor --fix later for transcripts.`);
    fs.writeFileSync(file + '.size', r.headers.get('content-length') || '0');
    const { Readable } = await import('node:stream'), { pipeline } = await import('node:stream/promises');
    await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(file + '.part'));
    fs.renameSync(file + '.part', file);
    log('Transcription model ready.');
  } catch (e) { fs.rmSync(file + '.part', { force: true }); log(`The model download stopped (${e.message}). It starts again on the next start.`); }
  finally { fs.rmSync(file + '.size', { force: true }); }
}
export function modelState(c) {
  const file = whisperModel(c);
  if (fs.existsSync(file)) return { ready: true };
  try { return { ready: false, pct: Math.floor(100 * fs.statSync(file + '.part').size / +fs.readFileSync(file + '.size', 'utf8')) || 0 }; } catch { return { ready: false }; }
}

// the mailbox: Gmail needs only the address and an app password; any other mailbox gives its SMTP and IMAP servers.
// Sends a test email to the address before anything is saved.
export async function connectMail(c, { address, pass, smtpHost, smtpPort, imapHost, user }) {
  address = cleanEmail(address); pass = String(pass || '').replace(/\s+/g, '');
  if (!address || !pass) throw new Error('The email address and the app password are needed.');
  const gmail = !smtpHost || /^smtp\.gmail\.com$/i.test(smtpHost);
  const mail = { address, name: c.owner.name, smtp: { host: gmail ? 'smtp.gmail.com' : smtpHost, port: +smtpPort || 465, user: user || address, pass }, imap: { host: gmail ? 'imap.gmail.com' : (imapHost || smtpHost.replace(/^smtp\./, 'imap.')), port: 993 } };
  const { mailer } = await import('./mail.mjs');
  await mailer({ ...c, mail }).send({ from: { email: address, name: c.owner.name }, to: address, subject: 'Your sales desk can send email', text: 'This came from your sales desk on your own computer. Replies from your leads will show up in the desk.' });
  c.mail = mail; save(c);
}

export function connectTexts(c, { key: k, from }) {
  if (!k || !/^\+[1-9]\d{7,14}$/.test(String(from || ''))) throw new Error('The httpSMS key and the phone number with its country code (like +13055551234) are needed.');
  c.sms = { httpsms_key: String(k).trim(), from }; save(c);
}

export function addDesk(c, name) {
  const id = slug(name); if (c.desks.some(d => d.id === id)) throw new Error(`There is already a desk "${id}".`);
  const port = Math.max(c.crm.port, ...c.desks.map(d => d.port)) + 1;
  c.desks.push({ id, name, port }); return c.desks.at(-1);
}

// the background service: starts at login (macOS: a LaunchAgent that also restarts it if it stops; Windows: a script in the
// Startup folder that starts it hidden). NYYON_SERVICE tells the install it runs as one.
export const PLIST = path.join(os.homedir(), 'Library/LaunchAgents/com.nyyon.selldesk.plist');
const launchctl = (...a) => { try { execFileSync('launchctl', a, { stdio: 'ignore' }); return true; } catch { return false; } };
const JOB = () => `gui/${process.getuid()}/com.nyyon.selldesk`;
// ponytail: on Windows nothing restarts it if it stops until the next login; a Task Scheduler task with restart-on-failure if that bites
const STARTUP = path.join(process.env.APPDATA || os.homedir(), 'Microsoft/Windows/Start Menu/Programs/Startup/Nyyon Selldesk.vbs');
export const PID = () => path.join(dataDir(), 'service.pid');
export const serviceOn = () => WIN ? fs.existsSync(STARTUP) : process.platform === 'darwin' && launchctl('print', JOB());
export function serviceInstall() {
  if (WIN) return winServiceInstall();
  if (process.platform !== 'darwin') throw new Error('The background service is for macOS and Windows. On Linux, run `node bin/nyyon.mjs start` under systemd or pm2.');
  const log = path.join(dataDir('logs'), 'service.log'), x = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  fs.mkdirSync(path.dirname(PLIST), { recursive: true });
  fs.writeFileSync(PLIST, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>com.nyyon.selldesk</string>
<key>ProgramArguments</key><array><string>${x(NODE)}</string><string>${x(path.join(ROOT, 'bin/nyyon.mjs'))}</string><string>start</string></array>
<key>WorkingDirectory</key><string>${x(ROOT)}</string>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${x(process.env.PATH)}</string><key>NYYON_SERVICE</key><string>1</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>${x(log)}</string><key>StandardErrorPath</key><string>${x(log)}</string>
</dict></plist>\n`);
  launchctl('bootout', JOB());
  // bootout returns before the old one is gone, and bootstrap fails until it is
  for (let i = 0; i < 100 && serviceOn(); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  execFileSync('launchctl', ['bootstrap', `gui/${process.getuid()}`, PLIST]);
}
export function serviceRemove() {
  if (!WIN) { launchctl('bootout', JOB()); fs.rmSync(PLIST, { force: true }); return; }
  winKill(); fs.rmSync(STARTUP, { force: true });
}
// stops the running Windows service (and its servers), checking first that the saved process id is still a node process
function winKill() {
  try { const pid = fs.readFileSync(PID(), 'utf8').trim();
    if (/node\.exe/i.test(execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }))) execFileSync('taskkill', ['/PID', pid, '/T', '/F'], { stdio: 'ignore' }); } catch {}
  fs.rmSync(PID(), { force: true });
}
// a VBScript in the Startup folder runs node with no window; UTF-16 so a folder name in any language survives
function winServiceInstall() {
  const q = s => `""${s}""`;
  const vbs = ['Set sh = CreateObject("WScript.Shell")', `sh.CurrentDirectory = "${ROOT}"`, 'sh.Environment("Process")("NYYON_SERVICE") = "1"',
    `sh.Run "${q(NODE)} ${q(path.join(ROOT, 'bin', 'nyyon.mjs'))} start", 0, False`].join('\r\n') + '\r\n';
  fs.mkdirSync(path.dirname(STARTUP), { recursive: true });
  fs.writeFileSync(STARTUP, Buffer.from('\ufeff' + vbs, 'utf16le'));
  winKill();
  spawn('wscript.exe', [STARTUP], { detached: true, stdio: 'ignore' }).unref();
}
export const zoomInstalled = () => fs.existsSync(WIN ? path.join(process.env.APPDATA || '', 'Zoom/bin/Zoom.exe') : '/Applications/zoom.us.app');

// Claude Code: installed, logged in (it reads the calls), and whether this install is one of its MCP servers
export function claudeState() {
  if (!has('claude')) return { installed: false };
  let loggedIn = false; try { loggedIn = JSON.parse(execFileSync('claude', ['auth', 'status', '--json'], { encoding: 'utf8', timeout: 15000 })).loggedIn === true; } catch {}
  // `claude mcp add --scope user` writes ~/.claude.json (reading it is faster than `claude mcp get`, which starts the server)
  let mcp = false; try { mcp = !!JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8')).mcpServers?.nyyon; } catch {}
  return { installed: true, loggedIn, mcp };
}
export function connectAgent() { execFileSync('claude', ['mcp', 'add', '--scope', 'user', 'nyyon', '--', NODE, path.join(ROOT, 'bin/nyyon.mjs'), 'mcp'], { stdio: 'ignore', timeout: 30000 }); }

// leads from CSV or JSON text into one desk, skipping anyone already there (same phone or email).
// Fields: name, company, phone, email, city, state, category, website. A column mapped to "link" shows as a link on the row,
// "skip" leaves it out. Other columns are kept: URLs become links, the rest go under "More".
const FIELDS = ['name', 'company', 'phone', 'email', 'city', 'state', 'category', 'website'];
const GUESS = [
  ['name', /^(name|fullname|contact|contactname|contactperson|owner|ownername|person|firstname|lastname|first|last|givenname|surname|familyname)$/],
  ['company', /^(company|companyname|business|businessname|organization|organisation|org|account|accountname|employer|brand)$/],
  ['phone', /phone|mobile|cell|^tel|telephone|whatsapp/],
  ['email', /email|^mail$/],
  ['city', /^(city|town|locality)$/],
  ['state', /^(state|province|region|county|stateprovince)$/],
  ['category', /^(category|industry|type|vertical|segment|niche|sector)$/],
  ['website', /^(website|url|site|web|domain|homepage|websiteurl|companywebsite)$/],
];
// a small CSV reader: quotes, commas and newlines inside quotes, "" escapes; the delimiter (, ; or tab) is guessed from the header
function csv(text) {
  text = text.replace(/^﻿/, '');
  const head = text.split('\n')[0], sep = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === sep) { rows.at(-1).push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; rows.at(-1).push(cell); cell = ''; rows.push([]); }
    else cell += ch;
  }
  rows.at(-1).push(cell);
  const [header, ...body] = rows.filter(r => r.some(v => v.trim()));
  return body.map(r => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] || '').trim()])));
}
export async function importLeads(c, deskId, text, { json = false, map: given = '', dry = false } = {}) {
  const d = c.desks.find(x => x.id === deskId); if (!d) throw new Error(`No desk "${deskId}". Desks: ${c.desks.map(x => x.id).join(', ')}`);
  let records = json ? JSON.parse(text) : csv(text);
  if (!Array.isArray(records)) records = records.leads || records.data || records.records;
  if (!Array.isArray(records) || !records.length) throw new Error('No leads found in the file.');
  const explicit = Object.fromEntries(String(given).split(',').filter(Boolean).map(p => p.split('=').map(s => s.trim())).map(([h, f]) => [h.toLowerCase(), f.toLowerCase()]));
  for (const f of Object.values(explicit)) if (![...FIELDS, 'link', 'skip'].includes(f)) throw new Error(`Unknown field "${f}". Use one of: ${FIELDS.join(', ')}, link, skip.`);
  const headers = [...new Set(records.flatMap(r => Object.keys(r)))];
  const map = Object.fromEntries(headers.map(h => [h, explicit[h.toLowerCase()] || GUESS.find(([, re]) => re.test(h.toLowerCase().replace(/[^a-z]/g, '')))?.[0] || '']));
  const leads = records.map(r => {
    const l = { links: [], extra: {} };
    for (const h of headers) {
      const v = r[h] == null ? '' : typeof r[h] === 'object' ? JSON.stringify(r[h]) : String(r[h]).trim(), f = map[h];
      if (!v || f === 'skip') continue;
      if (f === 'name') l.name = l.name ? `${l.name} ${v}` : v; // first + last name columns join
      else if (FIELDS.includes(f)) l[f] ||= v; // several phone or email columns: the first filled one wins
      else if (f === 'link' || /^https?:\/\/\S+$/i.test(v)) l.links.push({ label: h, url: v });
      else l.extra[h] = v;
    }
    return l;
  }).filter(l => l.name || l.company || l.phone || l.email);
  const mapping = headers.map(h => [h, map[h] || (records.some(r => /^https?:\/\//i.test(String(r[h] || ''))) ? 'link' : 'more')]);
  const out = { mapping, count: leads.length, first: leads[0] };
  if (dry) return out;
  const { phone } = await import('../apps/desk/src/phone.js');
  const db = (await dbs({ desks: [d] })).desks[d.id];
  const cc = String(JSON.parse(fs.readFileSync(path.join(dataDir('desks', d.id), 'desk.config.json'), 'utf8')).country_code || '1');
  const keys = l => [phone(l.phone, cc)?.tel, l.email?.toLowerCase()].filter(Boolean);
  const seen = new Set(db.prepare('SELECT phone, email FROM leads').all().flatMap(keys));
  const fresh = leads.filter(l => { const k = keys(l); if (k.some(x => seen.has(x))) return false; k.forEach(x => seen.add(x)); return true; });
  if (fresh.length) {
    const at = new Date().toISOString(), cols = [...FIELDS, 'links', 'extra', 'created_at'];
    const put = db.prepare(`INSERT INTO leads (${cols}) VALUES (${cols.map(() => '?').join(', ')})`);
    db.exec('BEGIN');
    for (const l of fresh) put.run(...FIELDS.map(f => l[f] || null), l.links.length ? JSON.stringify(l.links) : null, Object.keys(l.extra).length ? JSON.stringify(l.extra) : null, at);
    db.exec('COMMIT');
  }
  return { ...out, added: fresh.length, skipped: leads.length - fresh.length };
}
