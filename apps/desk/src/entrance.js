// The desk entrance: the login screen and the password check, shared by every desk.
// nyyon design system: paper/ink, hairlines, 2px radii, Inter + JetBrains Mono, 56px blueprint grid, purple only as the focal hover.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MARK = 'M33,0 L64,0 L64,66 L33,50 L33,0 Z M0,4 L31,20 L31,70 L0,70 L0,4 Z';
const logo = size => `<svg viewBox="0 0 64 70" width="${size}" height="${Math.round(size * 1.1)}" aria-hidden="true"><path fill="currentColor" d="${MARK}"/></svg>`;

export const entrance = ({ brand = 'nyyon', title = 'Sales desk', err = '', status = 200 }) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(brand)} · ${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 70"><path fill="#0A0A0A" d="${MARK}"/></svg>`)}">
<style>
  :root { --paper:#FAFAF9; --ink:#0A0A0A; --line:#E7E5E4; --mute:#78716C; --card-rgb:255,255,255; --grid-rgb:10,10,10; --accent:#6C5CE7; --bad:#b91c1c; color-scheme:light }
  @media (prefers-color-scheme: dark) { :root { --paper:#09090B; --ink:#FAFAF9; --line:#27272A; --mute:#A1A1AA; --card-rgb:24,24,27; --grid-rgb:250,250,250; --bad:#f87171; color-scheme:dark } }
  * { box-sizing:border-box; margin:0 }
  body { min-height:100vh; display:flex; flex-direction:column; padding:22px 20px; font:14px/1.55 Inter,system-ui,sans-serif; color:var(--ink); background:var(--paper); -webkit-font-smoothing:antialiased;
    background-image:linear-gradient(to right, rgba(var(--grid-rgb),.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(var(--grid-rgb),.04) 1px, transparent 1px); background-size:56px 56px }
  .label { font:500 10px/1.4 "JetBrains Mono",ui-monospace,monospace; text-transform:uppercase; letter-spacing:.18em; color:var(--mute) }
  main { flex:1; display:grid; place-items:center; padding:32px 0 }
  .card { position:relative; width:100%; max-width:400px; padding:34px 32px 30px; background:rgba(var(--card-rgb),.85); backdrop-filter:blur(8px); border:1px solid var(--line); border-radius:2px;
    box-shadow:0 30px 60px -40px rgba(var(--grid-rgb),.35) }
  .card::before, .card::after { content:''; position:absolute; width:14px; height:14px; border:0 solid var(--ink) }
  .card::before { top:-1px; left:-1px; border-width:1px 0 0 1px } .card::after { bottom:-1px; right:-1px; border-width:0 1px 1px 0 }
  .brand { display:flex; align-items:center; gap:10px; font-weight:600; font-size:15px; letter-spacing:-.01em; padding-bottom:22px; margin-bottom:24px; border-bottom:1px solid var(--line) }
  h1 { font-size:26px; font-weight:600; letter-spacing:-.02em; margin:8px 0 4px }
  .sub { color:var(--mute); margin-bottom:24px }
  .err { padding:10px 12px; margin-bottom:18px; border:1px solid currentColor; border-radius:2px; color:var(--bad); font-size:13px }
  label { display:block; margin-bottom:14px } label .label { display:block; margin-bottom:6px }
  input { width:100%; height:44px; padding:0 12px; font:inherit; font-size:15px; color:var(--ink); background:var(--paper); border:1px solid var(--line); border-radius:2px; outline:none; transition:border-color .15s }
  input:focus { border-color:var(--ink) }
  button { width:100%; height:46px; margin-top:6px; border:0; border-radius:2px; background:var(--ink); color:var(--paper); font:600 14px Inter,system-ui,sans-serif; cursor:pointer; transition:background .15s, color .15s }
  button:hover, button:focus-visible { background:var(--accent); color:#fff; outline:none }
  footer { display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap }
  @media (max-width:480px) { .card { padding:28px 22px 24px } }
</style></head><body>
<main><form class="card" method="post" action="/login">
  <div class="brand">${logo(18)}<span>${esc(brand)}</span></div>
  <p class="label">Private desk</p>
  <h1>${esc(title)}</h1>
  <p class="sub">Log in with your email and password.</p>
  ${err ? `<p class="err" role="alert">${esc(err)}</p>` : ''}
  <label><span class="label">Email</span><input name="email" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus></label>
  <label><span class="label">Password</span><input name="password" type="password" autocomplete="current-password" required></label>
  <button>Log in</button>
</form></main>
<footer><span class="label">${esc(brand)} · ${esc(title)}</span><span class="label">No access? Ask whoever runs this desk.</span></footer>
</body></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

// passwords are PBKDF2-SHA256 hashes: "pbkdf2$<iterations>$<salt b64>$<hash b64>"
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export async function verify(pw, stored) {
  const [kind, iter, salt, hash] = String(stored || '').split('$');
  if (kind !== 'pbkdf2' || !hash) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const got = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(salt), iterations: +iter }, key, 256)), want = b64(hash);
  return got.length === want.length && crypto.subtle.timingSafeEqual(got, want);
}

// One click in from the Nyyon CRM (crm.nyyon.com, System, Open). The CRM signs {e: email, x: expiry in ms, n: nonce}
// with this desk's SSO_KEY, a Worker secret here and on the CRM, never in a file. /sso?t=<body>.<signature> checks the
// signature, the expiry (the CRM gives 60 s), one use per nonce and an email that already has a password here (it never
// makes a user), then starts the same 30 day session /login does. Anything else gets the login page with a note.
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export async function sso(env, url, refuse) {
  try {
    const [body, sig] = String(url.searchParams.get('t') || '').split('.'), enc = new TextEncoder(), at = Date.now();
    if (!env.SSO_KEY || !body || !sig) throw 0;
    const key = await crypto.subtle.importKey('raw', enc.encode(env.SSO_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    if (!await crypto.subtle.verify('HMAC', key, unb64u(sig), enc.encode(body))) throw 0;
    const t = JSON.parse(new TextDecoder().decode(unb64u(body)));
    if (!(t.x > at && t.x < at + 120e3) || !t.n) throw 0;
    const u = await env.DB.prepare('SELECT id FROM users WHERE email = ? AND pass IS NOT NULL').bind(String(t.e).toLowerCase()).first();
    if (!u) return refuse(`${t.e} has no login on this desk. Log in below.`);
    const token = crypto.randomUUID() + crypto.randomUUID(), iso = ms => new Date(ms).toISOString();
    // the nonce is a sessions row no cookie can name (':' is not in a cookie token) and no user owns (id 0), so a second
    // use breaks the primary key and the whole batch, the new session included, is rolled back
    await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(iso(at)),
      env.DB.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, 0, ?)').bind(`sso:${t.n}`, iso(t.x)),
      env.DB.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').bind(token, u.id, iso(at + 30 * 864e5))]);
    return new Response(null, { status: 303, headers: { location: '/', 'cache-control': 'no-store', 'set-cookie': `desk=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` } });
  } catch { return refuse('That link expired or was used already. Open the desk again from the CRM, or log in below.'); }
}
