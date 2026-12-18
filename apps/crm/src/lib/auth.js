// Who may come in.
// People: an email and a password (a PBKDF2 hash in the users table, set by scripts/users.mjs), or a one time email link.
//   Owners are the ADMIN_EMAILS: only they approve dev desk requests and change the rules. Anyone else in users is a
//   member: sees everything, asks for changes. Five wrong passwords lock that email for 15 minutes.
// Machines (the dev agent, the pushers): Authorization: Bearer CRM_KEY on /api/*.
// A new person or a new key is an identity change: the dev agent may not make one without approval (dev/policy.json).
import { esc, go, shell } from './ui.js';
import { now } from './util.js';
import { GATEWAYS } from '../gateways/index.js';
import { logEvent } from './events.js';

const COOKIE = 'nyyon_crm', LINK_MIN = 30, SESSION_DAYS = 60, MAX_TRIES = 5, LOCK_MIN = 15;
const bytes = s => new TextEncoder().encode(s);
export const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' })[c]);
export const rand = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
export const admins = env => (env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const cookieOf = req => (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`))?.[1];
// compares every byte whatever the content, so the time it takes says nothing about where two values differ
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; };

export async function isService(req, env) {
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!env.CRM_KEY || !got) return false;
  const [a, b] = await Promise.all([got, env.CRM_KEY].map(s => crypto.subtle.digest('SHA-256', bytes(s))));
  return same(new Uint8Array(a), new Uint8Array(b));
}

// passwords are PBKDF2-SHA256 hashes: "pbkdf2$<iterations>$<salt b64>$<hash b64>"
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const NOBODY = 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='; // checked for unknown emails, so they take as long as real ones
export async function verify(pw, stored) {
  const [kind, iter, salt, hash] = String(stored || '').split('$');
  if (kind !== 'pbkdf2' || !hash) return false;
  const key = await crypto.subtle.importKey('raw', bytes(pw), 'PBKDF2', false, ['deriveBits']);
  return same(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(salt), iterations: +iter }, key, 256)), b64(hash));
}

const userOf = (env, email) => env.DB.prepare('SELECT email, name, pass FROM users WHERE email = ?').bind(email).first();

// the person behind this request: { email, name, admin } (admin = an owner), or null
export async function sessionUser(req, env) {
  const c = cookieOf(req);
  if (!c) return null;
  const s = await env.DB.prepare('SELECT s.email, u.email known, u.name FROM sessions s LEFT JOIN users u ON u.email = s.email WHERE s.hash = ? AND s.expires_at > ?').bind(await sha(c), now()).first();
  const admin = !!s && admins(env).includes(s.email);
  return s && (admin || s.known) ? { email: s.email, name: s.name || s.email.split('@')[0], admin } : null; // a removed person is out at once
}

async function startSession(env, email, how) {
  const s = rand();
  await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
    env.DB.prepare('INSERT INTO sessions (hash, email, expires_at) VALUES (?, ?, ?)').bind(await sha(s), email, new Date(Date.now() + SESSION_DAYS * 864e5).toISOString())]);
  await logEvent(env, 'login', email, { how });
  return go('/', { 'set-cookie': `${COOKIE}=${s}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}` });
}

// a one time login link for someone who may come in; null for anyone else
export async function loginLink(env, email, minutes = LINK_MIN) {
  if (!admins(env).includes(email) && !await userOf(env, email)) return null;
  const t = rand();
  await env.DB.prepare('INSERT INTO tokens (hash, email, expires_at) VALUES (?, ?, ?)').bind(await sha(t), email, new Date(Date.now() + minutes * 60000).toISOString()).run();
  return `${env.BASE_URL}/auth?t=${t}`;
}

// One click into a desk: a link the desk's /sso takes instead of its password (entrance.js in each desk
// repo). {e: email, x: expiry in ms, n: nonce}, HMAC-SHA256 with that desk's key: the Worker secret <its DB binding>_SSO
// here (<DESK>_DESK_SSO, one per desk) and SSO_KEY on the desk. It lives 60 seconds and the desk takes it once, only
// for an email that already logs in there. A desk with no key gets no link (and no Open on the System page).
export const deskKey = (env, src) => src?.kind === 'desk' && src.url ? env[`${src.db}_SSO`] : undefined;
export async function deskLink(env, src, email) {
  const secret = deskKey(env, src);
  if (!secret) return null;
  const body = b64u(bytes(JSON.stringify({ e: email, x: Date.now() + 60e3, n: rand() })));
  const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `${src.url}/sso?t=${body}.${b64u(await crypto.subtle.sign('HMAC', key, bytes(body)))}`;
}

const ENVELOPE = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/></svg>';
export const loginPage = ({ err = '', sentTo = '', status = 200 } = {}) => shell({ title: 'Nyyon CRM', solo: true, status, body: sentTo
  ? `<div class="env">${ENVELOPE}</div><h1>Check your inbox</h1><p class="muted">If ${esc(sentTo)} has access, a login link is on its way. It works once, for the next ${LINK_MIN} minutes.</p><p class="fine"><a href="/">Back to log in</a></p>`
  : `<h1>Discovery CRM</h1><p class="muted">Every conversation, recording and lead status across the sales desks.</p>
${err ? `<p class="note bad" role="alert">${esc(err)}</p>` : ''}
<form method="post" action="/login"><input type="email" name="email" required placeholder="you@yourcompany.com" autocomplete="username" autocapitalize="none" spellcheck="false" aria-label="Email">
<input type="password" name="password" required placeholder="Password" autocomplete="current-password" aria-label="Password"><button>Log in</button></form>
<details class="fine"><summary style="cursor:pointer">No password? Get a login link by email</summary>
<form method="post" action="/login/link" style="margin-top:10px"><input type="email" name="email" required placeholder="you@yourcompany.com" autocomplete="email" aria-label="Email for the link"><button class="ghost">Email me a link</button></form></details>` });

// /login, /login/link, /auth, /logout. Returns null for every other path.
export async function loginRoutes(req, env, url) {
  const p = url.pathname, post = req.method === 'POST';
  if (p === '/login' && post) {
    const f = await req.formData(), email = String(f.get('email') || '').trim().toLowerCase(), pw = String(f.get('password') || '');
    const fails = (await env.DB.prepare("SELECT count(*) n FROM activity WHERE kind = 'login.failed' AND actor = ? AND at > ?").bind(email, new Date(Date.now() - LOCK_MIN * 60000).toISOString()).first()).n;
    if (fails >= MAX_TRIES) return loginPage({ err: `Too many wrong tries. Wait ${LOCK_MIN} minutes, or get a login link by email.`, status: 429 });
    const u = await userOf(env, email), ok = await verify(pw, u?.pass || NOBODY) && !!u?.pass;
    if (ok) return startSession(env, email, 'password');
    if (u) await logEvent(env, 'login.failed', email); // only real people are counted, so guessing addresses locks nobody
    return loginPage({ err: 'Wrong email or password.', status: 401 });
  }
  if (p === '/login/link' && post) {
    const email = String((await req.formData()).get('email') || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return loginPage({ err: 'That email does not look right.' });
    const recent = await env.DB.prepare('SELECT count(*) n FROM tokens WHERE email = ? AND expires_at > ?').bind(email, now()).first();
    const link = recent.n < 3 ? await loginLink(env, email) : null; // the same answer either way, so the page never says who has access
    if (link) await GATEWAYS.mailer.call(env, { to: email, subject: 'Your login link for Nyyon CRM', heading: 'Your link to the CRM',
      paras: [`Use the button below to log in. It works once, for the next ${LINK_MIN} minutes.`], button: { label: 'Log in to the CRM', url: link }, fine: 'If you did not ask for this link, you can ignore this email.' });
    return loginPage({ sentTo: email });
  }
  // the link opens a confirm page and the login happens on POST, so mail scanners that open links do not use it up
  if (p === '/auth' && !post) return shell({ title: 'Log in', solo: true, body: `<h1>Welcome back</h1><p class="muted">One click and you're in.</p><form method="post" action="/auth"><input type="hidden" name="t" value="${esc(url.searchParams.get('t') || '')}"><button>Continue to the CRM</button></form>` });
  if (p === '/auth' && post) {
    const h = await sha(String((await req.formData()).get('t') || ''));
    const t = await env.DB.prepare('SELECT email FROM tokens WHERE hash = ? AND used_at IS NULL AND expires_at > ?').bind(h, now()).first();
    if (!t) return loginPage({ err: 'That link has expired or was already used. Log in below, or ask for a new link.' });
    await env.DB.prepare('UPDATE tokens SET used_at = ? WHERE hash = ?').bind(now(), h).run();
    return startSession(env, t.email, 'link');
  }
  if (p === '/logout') {
    const c = cookieOf(req);
    if (c) await env.DB.prepare('DELETE FROM sessions WHERE hash = ?').bind(await sha(c)).run();
    return go('/', { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });
  }
  return null;
}
