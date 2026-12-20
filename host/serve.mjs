// Runs one app of this install on this computer: `serve.mjs desk <id>` or `serve.mjs crm`.
// The app is the same Workers code as the cloud desks and CRM (apps/desk, apps/crm). This file hands it what Cloudflare
// would: its database, its files, the AI, email, texts, the CRM's line to each desk, a clock for its cron, and incoming mail.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { d1, r2, ctx } from './cf.mjs';
import './workers.mjs'; // the Workers-only globals
import { ai } from './ai.mjs';
import { mailer, pollInbox } from './mail.mjs';
import { texts } from './sms.mjs';
import { ROOT, config, dataDir, crmUrl, deskUrl, projects, applySchema, applyMigrations } from './config.mjs';
import { welcome } from './onboard.mjs';

const [kind, id] = process.argv.slice(2);
const C = config();
const desk = kind === 'desk' ? C.desks.find(d => d.id === id) : null;
if (kind !== 'crm' && !desk) { console.error(`No desk "${id}" in nyyon.json`); process.exit(1); }

// what the app gets as env, the same names as in its wrangler config
const env = { AI: ai(C) };
const mail = mailer(C);
if (mail) env.EMAIL = mail;
let port;
if (desk) {
  const dir = dataDir('desks', desk.id);
  process.env.NYYON_DESK_CONFIG = path.join(dir, 'desk.config.json');
  Object.assign(env, { DB: d1(path.join(dir, 'desk.db')), AUDIO: r2(path.join(dir, 'files')), SSO_KEY: C.keys.sso });
  const sms = texts(C); if (sms) env.SMS = sms;
  applySchema(env.DB.sqlite, path.join(ROOT, 'apps/desk/schema.sql'));
  port = desk.port;
} else {
  const dir = dataDir('crm');
  process.env.NYYON_PROJECTS = JSON.stringify(projects(C));
  Object.assign(env, { DB: d1(path.join(dir, 'crm.db')), FILES: r2(path.join(dir, 'files')), VERSION: { id: 'local', tag: 'local', timestamp: new Date().toISOString() },
    BASE_URL: crmUrl(C), FROM_EMAIL: C.mail?.address || C.owner.email, FROM_NAME: `${C.owner.company || 'Nyyon'} CRM`, ADMIN_EMAILS: C.owner.email, CRM_KEY: C.keys.crm });
  for (const d of C.desks) {
    const B = d.id.toUpperCase().replace(/\W/g, '_'), dd = dataDir('desks', d.id);
    env[`${B}_DESK`] = d1(path.join(dd, 'desk.db'));
    env[`${B}_AUDIO`] = r2(path.join(dd, 'files'));
    env[`${B}_DESK_SSO`] = C.keys.sso;
    // the desk's Meetings entrypoint, over its local port (the cloud uses a service binding)
    env[`${B}_RPC`] = new Proxy({}, { get: (_, method) => async arg => {
      const r = await fetch(`http://127.0.0.1:${d.port}/__rpc/Meetings/${String(method)}`, { method: 'POST', body: JSON.stringify(arg ?? null), headers: { 'x-local-key': C.keys.local } });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || `desk ${d.id} answered ${r.status}`); return j.result;
    } });
  }
  applyMigrations(env.DB.sqlite, path.join(ROOT, 'apps/crm/migrations'));
  // this install's own people, domains and desks in the CRM's notes, once (a note edited on the System page is kept)
  const { NOTES } = await import(pathToFileURL(path.join(ROOT, 'apps/crm/src/lib/knowledge.js')).href);
  const domains = [...new Set([C.owner.email, C.mail?.address].filter(Boolean).map(e => e.split('@')[1]).filter(d => !NOTES.ingest.value.free_domains.includes(d)))];
  const first = String(C.owner.name || '').split(' ')[0];
  const seed = { agents: first && first !== C.owner.name ? { [first]: [C.owner.name] } : {},
    watch: { silent_hours: { ...Object.fromEntries(C.desks.map(d => [`${d.id}-desk`, 2])), 'call-reader': 6 } },
    ingest: { ...NOTES.ingest.value, internal_domains: domains },
    stats: { ...NOTES.stats.value, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } };
  for (const [slug, v] of Object.entries(seed)) env.DB.sqlite.prepare(`INSERT INTO knowledge (slug, body, updated_at, updated_by) VALUES (?1, ?2, ?3, 'setup')
    ON CONFLICT(slug) DO UPDATE SET body = ?2, updated_at = ?3, updated_by = 'setup' WHERE updated_by IN ('seed', 'setup')`).run(slug, JSON.stringify(v, null, 2), new Date().toISOString());
  port = C.crm.port;
}

const mod = await import(pathToFileURL(path.join(ROOT, `apps/${desk ? 'desk' : 'crm'}/src/index.js`)).href); // a URL: a bare Windows path would not load
const app = mod.default;

const local = host => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host || '') || /\.localhost(:\d+)?$/.test(host || '');
http.createServer(async (req, res) => {
  try {
    const url = `http://${req.headers.host || `localhost:${port}`}${req.url}`;
    // the next steps after setup (host/onboard.mjs), on the CRM's port
    if (!desk && await welcome(req, res)) return;
    // the CRM asks this desk to list or cancel meetings (src/index.js, class Meetings)
    const rpc = desk && req.url.match(/^\/__rpc\/(\w+)\/(\w+)$/);
    if (rpc) {
      if (req.headers['x-local-key'] !== C.keys.local || !mod[rpc[1]]) { res.writeHead(403).end('{}'); return; }
      const arg = JSON.parse(await new Response(Readable.toWeb(req)).text() || 'null');
      try { const result = await new mod[rpc[1]](ctx(), env)[rpc[2]](arg); res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ result })); }
      catch (e) { res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: e.message })); }
      return;
    }
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Readable.toWeb(req);
    const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) if (!k.startsWith(':')) headers.set(k, [].concat(v).join(', '));
    const r = await app.fetch(new Request(url, { method: req.method, headers, body, duplex: 'half' }), env, ctx());
    const out = {};
    r.headers.forEach((v, k) => { if (k !== 'set-cookie') out[k] = v; });
    // a phone on the same Wi-Fi reaches this over plain http: a Secure cookie would never come back from it
    const cookies = r.headers.getSetCookie().map(c => local(req.headers.host) ? c : c.replace(/;\s*Secure/i, ''));
    if (cookies.length) out['set-cookie'] = cookies;
    res.writeHead(r.status, out);
    if (r.body && req.method !== 'HEAD') Readable.fromWeb(r.body).on('error', () => res.end()).pipe(res); else res.end();
  } catch (e) {
    console.log(req.method, req.url, 'failed:', e.stack || e.message);
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' });
    res.end('Something broke here. The error is in the log.');
  }
}).listen(port, C.host || '127.0.0.1', () => console.log(`${desk ? `desk ${desk.id}` : 'crm'} on ${desk ? deskUrl(C, desk) : crmUrl(C)}`));

// the cron: a desk every minute (texts, meeting emails), the CRM every 5 minutes (it copies the desks in)
const tick = async () => { try { await app.scheduled?.({ cron: desk ? '* * * * *' : '*/5 * * * *', scheduledTime: Date.now() }, env, ctx()); } catch (e) { console.log('cron failed:', e.stack || e.message); } };
setInterval(tick, desk ? 60_000 : 300_000);
setTimeout(tick, desk ? 5_000 : 15_000);

// incoming email: the cloud routes mail to the desk; here the desk reads its mailbox (IMAP) every minute
if (desk && C.mail?.imap && app.email) {
  const state = path.join(dataDir('desks', desk.id), 'inbox.json');
  const poll = () => pollInbox(C, env.DB, state, msg => app.email(msg, env, ctx())).catch(e => console.log('mailbox check failed:', e.message));
  setInterval(poll, 60_000); setTimeout(poll, 8_000);
}
