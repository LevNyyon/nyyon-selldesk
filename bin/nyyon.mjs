#!/usr/bin/env node
// nyyon: your sales desk and CRM on this computer.
//   onboard                    first install in the browser: your details, a password, your first desk, then the next steps
//   setup                      the same in this terminal (or with --name --email --company --desk [--zoom] --yes)
//   start                      runs the CRM and every desk (Ctrl+C stops them); a settings change restarts them
//   service install|remove     keeps them running in the background, also after a restart (macOS, Windows)
//   desk add "<name>"          another desk (another product or market), its own leads and call list
//   import <desk> <file>       leads from a CSV or JSON file  [--map "Header=field,..."] [--dry]
//   users add <email> [--name "..."] | remove <email> | list      who can log in (desks and CRM)
//   mail                       connect your mailbox (send from the desk, replies come in)
//   texts                      connect httpSMS (texts from your own Android phone's number)
//   doctor                     checks everything this needs
//   phones on|off              lets phones on the same Wi-Fi open the desks (tap to call)
//   mcp                        the MCP server your AI agent talks to (Claude Code, Claude desktop, Codex)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { ROOT, CONFIG_FILE, config, dataDir, crmUrl, deskUrl } from '../host/config.mjs';
import { whisperModel } from '../host/ai.mjs';
import * as S from '../host/setup.mjs';

const argv = process.argv.slice(2), [cmd, sub] = argv;
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i > 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const flag = n => argv.includes(`--${n}`);
const fail = m => { console.error(`\n${m}\n`); process.exit(1); };
const email = e => S.cleanEmail(e) || fail(`"${e}" does not look like an email address.`);
// --import takes a URL: a bare Windows path (C:\...) would read as a URL scheme
const HOOKS = pathToFileURL(path.join(ROOT, 'host/hooks.mjs')).href, SERVE = path.join(ROOT, 'host/serve.mjs');
const openUrl = u => { try { execFileSync({ darwin: 'open', win32: 'explorer' }[process.platform] || 'xdg-open', [u], { stdio: 'ignore' }); } catch {} };

// questions in this terminal; secret ones are not shown while typed
let rl;
async function ask(q, { def = '', secret = false } = {}) {
  rl ||= createInterface({ input: process.stdin, output: process.stdout });
  if (secret) { const w = rl._writeToOutput; rl._writeToOutput = s => w.call(rl, s.includes(q) ? s : ''); const a = await rl.question(q); rl._writeToOutput = w; process.stdout.write('\n'); return a.trim(); }
  const a = await rl.question(def ? `${q} (${def}) ` : `${q} `); return a.trim() || def;
}
const yes = async q => /^y/i.test(await ask(`${q} [y/N]`));

async function connectMail(c) {
  console.log('\nEmail: the desk sends from your mailbox and shows the replies. Gmail works with an app password');
  console.log('(https://myaccount.google.com/apppasswords, 2-Step Verification on). It stays in nyyon.json on this computer only.\n');
  const address = email(await ask('Your email address:', { def: c.mail?.address || c.owner.email }));
  const gmail = /@(gmail|googlemail)\.com$/.test(address) || await yes('Is it a Google Workspace (Gmail) mailbox?');
  const smtpHost = gmail ? '' : await ask('SMTP server:', { def: c.mail?.smtp?.host || '' }), smtpPort = gmail ? 465 : await ask('SMTP port:', { def: '465' });
  const imapHost = gmail ? '' : await ask('IMAP server:', { def: c.mail?.imap?.host || '' }), user = gmail ? '' : await ask('Login name:', { def: address });
  const pass = await ask('App password (not shown): ', { secret: true });
  console.log(`Sending a test email to ${address}...`);
  try { await S.connectMail(c, { address, pass, smtpHost, smtpPort, imapHost, user }); console.log('Sent and connected. Check your inbox.'); }
  catch (e) { fail(`Not connected: ${e.message}\nCheck the app password and try again: node bin/nyyon.mjs mail`); }
}

async function setup() {
  if (fs.existsSync(CONFIG_FILE)) fail('Already set up (nyyon.json exists). Start it with: node bin/nyyon.mjs start');
  console.log('\nYour sales desk and CRM, on this computer. A few questions:\n');
  const name = arg('name') || await ask('Your name:'), mail = email(arg('email') || await ask('Your email (your login):')), company = arg('company') || await ask('Your company:');
  const desk = arg('desk') || await ask('What do you sell, to whom? Name your first desk (like "Dental practices"):', { def: 'Sales' });
  const zoom = arg('zoom') || (flag('yes') ? '' : await ask('Your Zoom meeting link for invites (Enter to skip):'));
  const pw = await S.createInstall({ name, email: mail, company, desk, zoom, whisper: arg('whisper') });
  fs.writeFileSync(path.join(dataDir(), 'first-login.txt'), `${mail}\n${pw}\n`, { mode: 0o600 });
  const c = config();
  if (!flag('yes') && await yes('Connect your mailbox now (send from the desk, see replies)?')) await connectMail(c);
  await S.downloadModel(c);
  console.log(`\nDone. Your login: ${mail}  password: ${pw}\n(also saved in data/first-login.txt, only on this computer)\n`);
  console.log(`Start it:   node bin/nyyon.mjs start\nThen open:  ${crmUrl(c)}/welcome for the next steps\n`);
}

// the browser onboarding: /setup on the CRM's port until the install is made, then the install starts and /welcome takes over
async function onboard() {
  if (fs.existsSync(CONFIG_FILE)) {
    const c = config(); let up = false; try { up = (await fetch(`http://127.0.0.1:${c.crm.port}/welcome/api/ping`, { signal: AbortSignal.timeout(2000) })).ok; } catch {}
    if (up) { console.log(`Already set up and running: ${crmUrl(c)}/welcome`); return flag('no-open') || openUrl(`http://localhost:${c.crm.port}/welcome`); }
    if (!flag('no-open')) setTimeout(() => openUrl(`http://localhost:${c.crm.port}/welcome`), 4000);
    return start();
  }
  const { serveSetup } = await import('../host/onboard.mjs'), url = 'http://localhost:4400/setup';
  const made = serveSetup(4400).catch(e => fail(e.code === 'EADDRINUSE' ? 'Port 4400 is in use by another program. Close it, then run this again.' : e.message));
  console.log(`\nOpen ${url} to set up (it opens by itself). Keep this window open until it says it is running.\n`);
  if (!flag('no-open')) openUrl(url);
  await made;
  const c = config();
  if (['darwin', 'win32'].includes(process.platform) && !flag('no-service')) {
    S.serviceInstall();
    console.log(`Set up. It runs in the background now, also after a restart. Your next steps: ${crmUrl(c)}/welcome\nYou can close this window.`);
  } else start();
}

function start() {
  let c = config(); const logs = dataDir('logs'), kids = new Map(); let stopping = false;
  const run = a => {
    const name = a.join('-'), log = fs.createWriteStream(path.join(logs, `${name}.log`), { flags: 'a' });
    const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', HOOKS, SERVE, ...a], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = d => { const t = String(d).trimEnd().split('\n').map(l => `[${name}] ${l}`).join('\n'); console.log(t); log.write(`${new Date().toISOString()} ${String(d)}`); };
    p.stdout.on('data', out); p.stderr.on('data', out);
    // 99: the CRM handed over to the background service (the /welcome page's Run in the background), so this one stops
    p.on('exit', code => { kids.delete(name); if (code === 99 && !process.env.NYYON_SERVICE) return stop(); if (!stopping) { console.log(`[${name}] stopped (${code}), starting it again in 3 s`); setTimeout(() => run(a), 3000); } });
    kids.set(name, p);
  };
  const all = () => { c = config(); run(['crm']); for (const d of c.desks) run(['desk', d.id]); };
  const stopAll = () => new Promise(done => { stopping = true; let n = kids.size; if (!n) return done(); for (const p of kids.values()) { p.once('exit', () => --n || done()); p.kill(); } });
  all();
  // a change to nyyon.json (email, texts, a desk, phones, from here or the /welcome page) restarts everything with it
  let seen = fs.statSync(CONFIG_FILE).mtimeMs;
  fs.watchFile(CONFIG_FILE, { interval: 1000 }, async st => { if (!st.mtimeMs || st.mtimeMs === seen) return; seen = st.mtimeMs; console.log('Settings changed, restarting.'); await stopAll(); stopping = false; all(); });
  S.downloadModel(c).catch(() => {});
  if (process.env.NYYON_SERVICE) fs.writeFileSync(S.PID(), String(process.pid)); // Windows: lets `service remove` stop it
  const stop = () => { stopping = true; for (const p of kids.values()) p.kill(); setTimeout(() => process.exit(0), 500); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  setTimeout(() => console.log(`\nRunning. CRM ${crmUrl(c)}  ${c.desks.map(d => `${d.name} ${deskUrl(c, d)}`).join('  ')}\n`), 1500);
}

function service() {
  if (sub === 'remove') { S.serviceRemove(); return console.log('Stopped and removed the background service.'); }
  if (sub !== 'install') fail('Use: node bin/nyyon.mjs service install | remove');
  config();
  try { S.serviceInstall(); } catch (e) { fail(e.message); }
  console.log('Running in the background now, and again after every restart. Logs: data/logs/. Stop it: node bin/nyyon.mjs service remove');
}

async function deskAdd() {
  const c = config(), name = argv.slice(2).filter(a => !a.startsWith('--')).join(' ') || await ask('Name of the new desk:');
  let d; try { d = S.addDesk(c, name); } catch (e) { fail(e.message); }
  // everyone who logs in elsewhere logs in here too, with the same password
  const { desks } = await S.dbs(c), from = desks[c.desks[0].id], to = desks[d.id];
  for (const u of from.prepare('SELECT email, name, pass, created_at FROM users WHERE pass IS NOT NULL').all()) to.prepare('INSERT OR IGNORE INTO users (email, name, pass, created_at) VALUES (?, ?, ?, ?)').run(u.email, u.name, u.pass, u.created_at);
  S.save(c);
  console.log(`Added the desk "${name}" on ${deskUrl(c, d)}. A running install restarts with it by itself.`);
}

async function users() {
  const c = config(), who = argv[2] && !argv[2].startsWith('--') ? email(argv[2]) : null, { crm, desks } = await S.dbs(c);
  if (sub === 'add') {
    if (!who) fail('Use: node bin/nyyon.mjs users add <email> [--name "Their Name"]');
    const pw = await S.setUser(c, who, arg('name'));
    return console.log(`\n${who} can log in on every desk and the CRM.\nPassword: ${pw}\nGive it to them yourself; it is not saved anywhere. Running it again makes a new one.\n`);
  }
  if (sub === 'remove') {
    if (!who) fail('Use: node bin/nyyon.mjs users remove <email>');
    for (const db of Object.values(desks)) { db.prepare('UPDATE users SET pass = NULL WHERE email = ?').run(who); db.prepare('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = ?)').run(who); }
    crm.prepare('UPDATE users SET pass = NULL WHERE email = ?').run(who);
    return console.log(`${who} can no longer log in (their calls and notes stay).`);
  }
  for (const u of Object.values(desks)[0].prepare('SELECT email, name, pass IS NOT NULL active FROM users ORDER BY id').all()) console.log(`${u.active ? '  ' : 'x '}${u.email}  ${u.name || ''}${u.email === c.owner.email ? '  (owner)' : ''}`);
}

// leads from a CSV or JSON file: `import <desk> <file> [--map "Header=field,..."] [--dry]`
async function importLeads() {
  const c = config(), [, id, file] = argv;
  if (!file || !fs.existsSync(file)) fail(`Use: node bin/nyyon.mjs import <desk> <file>. Desks: ${c.desks.map(x => x.id).join(', ')}`);
  let r; try { r = await S.importLeads(c, id, fs.readFileSync(file, 'utf8'), { json: /\.json$/i.test(file), map: arg('map'), dry: flag('dry') }); } catch (e) { fail(e.message); }
  console.log('\nColumn mapping:');
  for (const [h, to] of r.mapping) console.log(`  ${h.padEnd(28)} -> ${to}`);
  console.log(`\n${r.count} leads in the file. First one:\n${JSON.stringify(r.first, null, 2)}\n`);
  if (r.added != null) console.log(`Added ${r.added} leads, skipped ${r.skipped} duplicates (same phone or email as a lead already on the desk or earlier in the file).`);
}

async function doctor() {
  const c = fs.existsSync(CONFIG_FILE) ? config() : null, ok = (b, t, fix) => console.log(`${b ? '✓' : '✗'} ${t}${!b && fix ? `\n    ${fix}` : ''}`);
  const [maj, min] = process.versions.node.split('.').map(Number), cl = S.claudeState();
  ok(maj > 22 || (maj === 22 && min >= 15), `Node ${process.versions.node}`, 'Needs Node 22.15 or newer: https://nodejs.org');
  const W = S.WIN;
  ok(S.has('ffmpeg'), 'ffmpeg (reads the call recordings)', W ? 'Windows: winget install Gyan.FFmpeg (or run install.ps1 again)' : 'macOS: brew install ffmpeg');
  ok(S.has('whisper-cli'), 'whisper-cli (writes the transcripts, on this computer)', W ? 'Windows: run install.ps1 again' : 'macOS: brew install whisper-cpp');
  ok(cl.installed, 'Claude Code (the AI that reads the calls, on your own plan)', W ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash');
  if (cl.installed) ok(cl.loggedIn, 'Claude Code logged in', 'Run `claude` once and log in');
  if (!c) return ok(false, 'Set up', 'node bin/nyyon.mjs onboard');
  const model = fs.existsSync(whisperModel(c));
  ok(model, `Transcription model ${path.basename(whisperModel(c))}`, 'node bin/nyyon.mjs doctor --fix');
  if (!model && flag('fix')) await S.downloadModel(c);
  ok(!!c.mail?.smtp?.pass, `Email ${c.mail?.address || ''}`, 'Optional: node bin/nyyon.mjs mail');
  ok(!!c.sms?.httpsms_key, 'Texts (httpSMS)', 'Optional: node bin/nyyon.mjs texts');
  if (cl.installed) ok(cl.mcp, 'Your AI agent can read the desks (MCP)', 'Optional: on the /welcome page, or: claude mcp add --scope user nyyon -- node "$PWD/bin/nyyon.mjs" mcp');
  if (['darwin', 'win32'].includes(process.platform)) ok(S.serviceOn(), 'Runs in the background', 'Optional: node bin/nyyon.mjs service install');
  for (const [n, port] of [['CRM', c.crm.port], ...c.desks.map(d => [d.name, d.port])]) {
    let up = false; try { up = (await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) })).status < 500; } catch {}
    ok(up, `${n} answers on ${port}`, 'node bin/nyyon.mjs start (or service install)');
  }
}

async function texts() {
  const c = config();
  console.log('\nTexts go out from an Android phone with the httpSMS app (https://httpsms.com): its number sends them.');
  const key = await ask('httpSMS API key (not shown): ', { secret: true }), from = await ask('That phone\'s number, with country code (like +13055551234):');
  try { S.connectTexts(c, { key, from }); } catch (e) { fail(`Nothing saved: ${e.message}`); }
  console.log('Texts are on: a Text button on every lead and a Texts view.');
}

// phones on the same Wi-Fi: they open the desk to tap a number (Zoom Phone or the phone's own dialer), the laptop records.
// The laptop keeps using localhost: a browser records only on a secure page, and http://<this computer's address> is not one.
function phones() {
  const c = config(), ip = Object.values(os.networkInterfaces()).flat().find(i => i?.family === 'IPv4' && !i.internal)?.address;
  if (sub === 'off') { c.host = '127.0.0.1'; S.save(c); return console.log('Only this computer can open the desks now.'); }
  if (sub !== 'on') fail('Use: node bin/nyyon.mjs phones on | off');
  if (!ip) fail('This computer is not on a network right now.');
  c.host = '0.0.0.0'; S.save(c);
  console.log(`Phones on the same Wi-Fi can open the desks now, with the same login:\n${c.desks.map(d => `  ${d.name}: http://${ip}:${d.port}`).join('\n')}\nAnyone on this Wi-Fi sees the login page, so use it on a network you trust. Turn it off: node bin/nyyon.mjs phones off`);
}

const commands = {
  onboard, setup, start, service, doctor, texts, phones, users, import: importLeads,
  desk: () => sub === 'add' ? deskAdd() : fail('Use: node bin/nyyon.mjs desk add "<name>"'),
  mail: async () => { await connectMail(config()); },
  mcp: () => import('../host/mcp.mjs'),
};
if (!commands[cmd]) { const top = fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1); console.log(top.slice(0, top.findIndex(l => !l.startsWith('//'))).map(l => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(cmd ? 1 : 0); }
await commands[cmd]();
rl?.close();
