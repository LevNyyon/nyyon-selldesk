// The onboarding pages (host/onboard.html). /setup comes before this folder is set up: `nyyon onboard` serves it on the CRM's
// port. /welcome comes after: the CRM serves it (host/serve.mjs), a checklist of the rest (leads, email, Zoom, recorder, AI).
// Only this computer may use them: a loopback address and a localhost Host. Changes also need the x-nyyon header, which a web
// page elsewhere cannot send to localhost (that needs a CORS answer, and these never give one).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { ROOT, config, crmUrl, deskUrl } from './config.mjs';
import * as S from './setup.mjs';

const PAGE = path.join(ROOT, 'host/onboard.html');
const local = req => /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress) && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '');
const send = (res, status, out) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(out)); };
const page = res => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(fs.readFileSync(PAGE)); };
async function input(req) { let s = ''; for await (const ch of req) { s += ch; if (s.length > 30e6) throw new Error('That file is too big (30 MB at most).'); } return s ? JSON.parse(s) : {}; }

function checks() {
  const [maj, min] = process.versions.node.split('.').map(Number);
  const free = (() => { try { const s = fs.statfsSync(ROOT); return s.bavail * s.bsize; } catch { return Infinity; } })();
  return { node: maj > 22 || (maj === 22 && min >= 15), ffmpeg: S.has('ffmpeg'), whisper: S.has('whisper-cli'), claude: S.claudeState(), disk: free > 2e9, mac: process.platform === 'darwin' };
}

let open; // this process's handles on the desks' databases
async function status() {
  const c = config(), { desks } = open ||= await S.dbs(c), n = (db, sql) => db.prepare(sql).get().n;
  return {
    owner: c.owner, crm: crmUrl(c), zoomLink: c.zoom || '', mail: c.mail?.address || null, texts: c.sms?.from || null,
    desks: c.desks.map(d => ({ id: d.id, name: d.name, url: deskUrl(c, d), leads: n(desks[d.id], 'SELECT count(*) n FROM leads'),
      recorded: n(desks[d.id], 'SELECT count(*) n FROM calls WHERE audio_key IS NOT NULL'), transcribed: n(desks[d.id], "SELECT count(*) n FROM calls WHERE transcript <> ''") })),
    zoomApp: fs.existsSync('/Applications/zoom.us.app'), model: S.modelState(c), service: S.serviceOn(), ...checks(),
  };
}

// the steps' changes. A change to nyyon.json (email, texts) restarts the install, so the page waits for /welcome/api/ping.
const actions = {
  leads: ({ desk, text, name, dry }) => S.importLeads(config(), desk, text, { json: /\.json$/i.test(name || ''), dry }),
  mail: async b => { await S.connectMail(config(), b); return { restart: true }; },
  texts: b => { S.connectTexts(config(), b); return { restart: true }; },
  agent: () => { S.connectAgent(); return {}; },
  user: async ({ email, name }) => { const e = S.cleanEmail(email); if (!e) throw new Error('That does not look like an email address.'); return { email: e, password: await S.setUser(config(), e, name) }; },
  // started from a terminal: the service takes over, so this one (the parent `start`) stops
  service: () => { S.serviceInstall(); if (!process.env.NYYON_SERVICE) setTimeout(() => process.kill(process.ppid, 'SIGTERM'), 300); return { restart: true }; },
};

// /welcome, inside the CRM. Returns false for any other path.
export async function welcome(req, res) {
  const p = new URL(req.url, 'http://x').pathname;
  if (!/^\/welcome(\/|$)/.test(p)) return false;
  if (!local(req)) { res.writeHead(404).end(); return true; }
  try {
    if (p === '/welcome' || p === '/welcome/') page(res);
    else if (p === '/welcome/api/ping') send(res, 200, { ok: true });
    else if (p === '/welcome/api/status') send(res, 200, await status());
    else if (req.method === 'POST' && req.headers['x-nyyon'] && actions[p.split('/')[3]]) send(res, 200, await actions[p.split('/')[3]](await input(req)));
    else send(res, 404, { error: 'Not here.' });
  } catch (e) { send(res, 400, { error: e.message }); }
  return true;
}

// /setup, before there is a nyyon.json: the details, a password, the first desk. Resolves once the install is made.
export function serveSetup(port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const p = new URL(req.url, 'http://x').pathname;
      if (!local(req)) { res.writeHead(404).end(); return; }
      try {
        if (p === '/setup') return page(res);
        if (p === '/setup/api/checks') return send(res, 200, checks());
        if (p === '/setup/api/create' && req.method === 'POST' && req.headers['x-nyyon']) {
          const b = await input(req);
          if (String(b.password || '').length < 8) throw new Error('Pick a password of 8 characters or more.');
          await S.createInstall(b);
          send(res, 200, { ok: true });
          return setTimeout(() => { server.close(); server.closeAllConnections(); resolve(); }, 200);
        }
        if (p.startsWith('/welcome/api/')) return send(res, 503, { starting: true }); // the CRM is not up yet
        res.writeHead(302, { location: '/setup' }).end();
      } catch (e) { send(res, 400, { error: e.message }); }
    });
    server.on('error', reject).listen(port, '127.0.0.1');
  });
}
