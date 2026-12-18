// The Nyyon look, the same one as support.nyyon.com: monochrome ink on paper, a faint 56px grid, hairlines,
// Inter + JetBrains Mono, mono uppercase labels. Modules never build a document: they call ctx.page() from the host,
// so a module pasted into another product picks up that product's shell.
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const go = (to, headers = {}) => new Response(null, { status: 303, headers: { location: to, ...headers } });
export const when = iso => iso ? `<time datetime="${esc(iso)}">${esc(String(iso).slice(0, 16).replace('T', ' '))}</time>` : '';
export const dur = s => s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';
export const pill = (text, cls = '') => `<span class="pill ${cls}">${esc(text)}</span>`;
// a recording, playable in place. The desks record with the browser's own recorder, which writes no length into the file,
// so a browser's own player cannot place its marker. This bar is drawn against the call's length from the desk instead:
// full width = the whole call, the marker = where you are. Its script is PLAYER below, on every page.
// Download saves the same file; name = what the copy is called (the lead and the day).
// ponytail: every recording is webm (the desks' browser recorder); take the ending from the stored type when another kind appears
export const player = (id, seconds, name = '') => `<div class="player" data-len="${+seconds || 0}"><audio preload="none" src="/rec/${+id}"></audio><button type="button" class="ghost">Play</button><span class="steps">0:00${seconds ? ` / ${dur(seconds)}` : ''}</span><input type="range" min="0" max="${+seconds || 1}" step="any" value="0" aria-label="Place in the recording"><a class="dl" href="/rec/${+id}" download="${esc(name || `recording ${+id}`)}.webm">Download</a></div>`;
// What the model read in a call's transcript (tools/read_calls.js): the steps of the call_read note as ticks, checked up
// to the one the call reached, then the model's one line. step = call_reads.step (null = no reading yet).
// Call it only for a call that has a transcript.
export const ticks = (steps, step, reason) => step == null ? '<div class="muted small" style="margin-top:8px">Not read by the model yet.</div>'
  : `<div class="ticks" role="group" aria-label="${esc(`Read by the model: ${steps.map((s, i) => `${s.label} ${i < step ? 'yes' : 'no'}`).join(', ')}`)}"><span class="micro">Read by model</span>${steps.map((s, i) => `<span class="pill${i < step ? ' good' : ''}">${i < step ? '✓ ' : ''}${esc(s.label)}</span>`).join('')}${reason ? `<span class="why">${esc(reason)}</span>` : ''}</div>`;
// a link to the same page with some query values changed (empty value = dropped)
export const link = (url, patch) => { const p = new URLSearchParams(url.search); p.delete('o'); for (const [k, v] of Object.entries(patch)) v ? p.set(k, v) : p.delete(k); const s = p.toString(); return url.pathname + (s ? `?${s}` : ''); };
export const chip = (url, patch, label, on) => `<a class="pill${on ? ' on' : ''}" href="${esc(link(url, patch))}">${esc(label)}</a>`;
// the Agent row of chips every page shares; f is agentFilter() from lib/knowledge.js, n = show how many leads each worked
export const agentChips = (url, f, n = true) => `<div class="chips"><span class="micro">Agent</span>${chip(url, { a: '' }, 'Anyone', !f.agent)}${f.people.map(x => chip(url, { a: x.name }, n ? `${x.name} ${x.n}` : x.name, f.agent === x.name)).join('')}</div>`;
// what a lead is called everywhere: the company, else the person, else the address we have for them
export const leadName = l => l.company || l.name || l.email || 'No name';
// what an event is called everywhere
export const evLabel = e => e.auto || e.dir === 'auto' ? 'Bounce or auto reply'
  : ({ call: 'Call', email: e.dir === 'in' ? 'Email in' : 'Email out', message: e.dir === 'in' ? 'WhatsApp in' : 'WhatsApp out', mark: 'Marked', booking: 'Booking', note: 'Note' })[e.kind] || e.kind;

const FONTS = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">';
const MARK = 'M33,0 L64,0 L64,66 L33,50 L33,0 Z M0,4 L31,20 L31,70 L0,70 L0,4 Z';
const LOGO = `<svg class="nlogo" viewBox="0 0 64 70" aria-hidden="true"><path fill="currentColor" d="${MARK}"/></svg>`;
const FAVICON = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 -5 80 80"><path fill="#0A0A0A" d="${MARK}"/></svg>`)}`;

// tokens and the shared vocabulary (cards, pills, labels, forms). Module specific styles travel with the module (opts.css).
const CSS = `:root{--paper:#FAFAF9;--ink:#0A0A0A;--line:#E7E5E4;--mute:#78716C;--card:#FFFFFF;--grid:10,10,10;--glass:rgba(250,250,249,.75);
--green:#22A06B;--greentext:#1a7f4b;--greenbg:#eef8f2;--amber:#b45309;--amberbg:#fdf6ec;--red:#b91c1c}
@media (prefers-color-scheme:dark){:root{--paper:#09090B;--ink:#FAFAF9;--line:#27272A;--mute:#A1A1AA;--card:#18181B;--grid:250,250,250;--glass:rgba(9,9,11,.75);
--greentext:#4cc38a;--greenbg:rgba(34,160,107,.12);--amber:#f0a44b;--amberbg:rgba(240,164,75,.1);--red:#f87171}}
*{box-sizing:border-box}html{color-scheme:light dark}html,body{overflow-x:clip}
body{margin:0;font-family:'Inter',system-ui,sans-serif;font-size:15px;line-height:1.55;background-color:var(--paper);color:var(--ink);-webkit-font-smoothing:antialiased;
background-image:linear-gradient(to right,rgba(var(--grid),.04) 1px,transparent 1px),linear-gradient(to bottom,rgba(var(--grid),.04) 1px,transparent 1px);background-size:56px 56px}
a{color:var(--ink)}:focus-visible{outline:1.5px solid var(--ink);outline-offset:2px;border-radius:4px}
.micro,.sech,.pill,.steps,.nav{font-family:'JetBrains Mono',ui-monospace,monospace}
.micro{font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:var(--mute)}
.top{border-bottom:1px solid var(--line);background:var(--glass);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);position:sticky;top:0;z-index:5}
.top .in{max-width:1080px;min-height:56px;margin:0 auto;padding:0 16px;display:flex;align-items:center;justify-content:space-between;gap:20px}
.brand{display:flex;align-items:center;gap:10px;text-decoration:none;color:var(--ink);flex:none}.nlogo{width:18px;height:20px;flex:none}
.wm{font-weight:600;font-size:14px;letter-spacing:.06em;line-height:1.1}.who{font-size:13px;color:var(--mute);flex:none}.who a{color:var(--mute)}
.nav{display:flex;gap:20px;overflow-x:auto;scrollbar-width:none;flex:1;font-size:10px;text-transform:uppercase;letter-spacing:.14em}.nav::-webkit-scrollbar{display:none}
.nav a{color:var(--mute);text-decoration:none;white-space:nowrap;padding:6px 0;border-bottom:1px solid transparent}.nav a:hover,.nav a.on{color:var(--ink)}.nav a.on{border-color:var(--ink)}
main{max-width:1080px;margin:0 auto;padding:36px 16px 80px}
h1{font-size:28px;line-height:1.2;font-weight:600;letter-spacing:-.02em;margin:0 0 6px;text-wrap:balance}
.sech{font-size:10px;text-transform:uppercase;letter-spacing:.14em;color:var(--mute);font-weight:500;margin:32px 0 10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:20px;margin:0 0 10px}a.card{display:block;text-decoration:none}a.card:hover{border-color:var(--ink)}
.muted{color:var(--mute)}.small{font-size:13px}.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.spread{justify-content:space-between}
textarea,input[type=email],input[type=password],input[type=search],input[type=text]{width:100%;font:inherit;font-size:15px;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
textarea:focus,input:focus{outline:none;border-color:var(--ink)}textarea{min-height:110px;resize:vertical}textarea.short{min-height:60px;font-size:14px}
textarea.code{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12px;min-height:220px}
button{font-family:inherit;font-size:14px;font-weight:500;background:var(--ink);color:var(--paper);border:1px solid var(--ink);border-radius:8px;padding:9px 16px;cursor:pointer}
button:hover{opacity:.88}button.ghost{background:var(--card);color:var(--ink);border-color:var(--line);font-size:13px;padding:6px 12px}button.ghost:hover{border-color:var(--ink);opacity:1}
select{font:inherit;font-size:13px;padding:6px 8px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink)}
.pill{display:inline-flex;align-items:center;font-size:10px;text-transform:uppercase;letter-spacing:.06em;border:1px solid var(--line);border-radius:999px;padding:2px 9px;color:var(--mute);white-space:nowrap;text-decoration:none;background:var(--card)}
.pill.good{color:var(--greentext);border-color:var(--green);background:var(--greenbg)}.pill.warm{color:var(--amber);border-color:var(--amber);background:var(--amberbg)}
.pill.hot{color:var(--red);border-color:var(--red)}.pill.on{color:var(--ink);border-color:var(--ink);font-weight:600}a.pill:hover{color:var(--ink);border-color:var(--ink)}
.steps{font-size:11px;color:var(--mute)}.t{font-weight:600}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px;align-items:center}.chips .micro{margin-right:4px;min-width:64px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin:20px 0 24px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;text-decoration:none;display:block}a.stat:hover{border-color:var(--ink)}
.stat b{display:block;font:500 24px/1.2 'JetBrains Mono',ui-monospace,monospace;margin-top:2px}
.note{border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:12px 0;font-size:13px;background:var(--paper)}
.note.ok{color:var(--greentext);border-color:var(--green);background:var(--greenbg)}.note.bad{color:var(--red);border-color:var(--red)}
.none{font-size:13px;color:var(--mute);padding:14px 4px}
.player{display:flex;align-items:center;gap:10px;margin-top:8px}.player button{flex:none;min-width:62px}.player .steps{flex:none;min-width:88px}
.player input{flex:1;min-width:0;margin:0;accent-color:var(--ink);cursor:pointer}.player input:focus-visible{outline:1.5px solid var(--ink);outline-offset:2px}
.player .dl{flex:none;font-size:13px;font-weight:500;color:var(--ink);text-decoration:none;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px 12px}.player .dl:hover{border-color:var(--ink)}
@media (max-width:560px){.player{flex-wrap:wrap}.player input{order:3;flex-basis:100%}}
.ticks{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:10px}.ticks .micro{margin-right:4px}.ticks .why{flex-basis:100%;font-size:13px;color:var(--mute)}
.solo{min-height:100svh;display:flex;align-items:center;justify-content:center;padding:32px 16px}
.login{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:36px 32px;width:100%;max-width:400px}
.login .brand{margin-bottom:32px}.login .nlogo{width:24px;height:26px}.login .wm{font-size:18px}
.login h1{font-size:22px;margin-bottom:6px}.login form{display:grid;gap:8px;margin-top:24px}.login input[type=email],.login input[type=password]{padding:11px 12px;background:var(--paper)}
.login button{width:100%;padding:11px;font-size:15px}.fine{font-size:12px;color:var(--mute);margin-top:18px}.fine a{color:var(--mute)}.env{margin-bottom:14px}
@media (max-width:640px){.who .em{display:none}main{padding-top:24px}.login{padding:28px 22px}.top .in{flex-wrap:wrap;gap:0 16px;padding-top:8px}.nav{order:3;flex-basis:100%;padding-bottom:4px}}`;

// every recording on a page (markup: player() above). The length is the browser's own when it knows one, else the call's
// length from the desk; a drag or a click on the bar jumps there, also before the first Play.
const PLAYER = `document.querySelectorAll('.player').forEach(p=>{const a=p.querySelector('audio'),b=p.querySelector('button'),t=p.querySelector('.steps'),r=p.querySelector('input'),f=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
const draw=()=>{const n=isFinite(a.duration)&&a.duration>0?a.duration:Math.max(+p.dataset.len,a.currentTime);r.max=n||1;r.value=a.currentTime;t.textContent=f(a.currentTime)+(n?' / '+f(Math.round(n)):'');b.textContent=a.paused?'Play':'Pause'};
b.onclick=()=>a.paused?a.play().catch(()=>{}):a.pause();r.oninput=()=>{a.currentTime=+r.value;draw()};
['play','pause','timeupdate','durationchange','ended'].forEach(e=>a.addEventListener(e,draw));a.onerror=()=>{t.textContent='Could not play this recording.'}});`;

// opts: { title, body, me, nav: [{label, href, key}], active, css, script, solo, product }
export function shell({ title, body, me, nav = [], active = '', css = '', script = '', solo = false, product = 'Discovery', status = 200 }) {
  const brand = `<a class="brand" href="/">${LOGO}<div><div class="wm">NYYON</div><div class="micro">${esc(product)}</div></div></a>`;
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="robots" content="noindex"><link rel="icon" href="${FAVICON}">${FONTS}<style>${CSS}${css}</style></head><body>${solo ? `<div class="solo"><div class="login">${brand}${body}</div></div>` : `
<div class="top"><div class="in">${brand}<nav class="nav">${nav.map(n => `<a href="${esc(n.href)}"${n.key === active ? ' class="on"' : ''}>${esc(n.label)}</a>`).join('')}</nav>
${me ? `<span class="who"><span class="em">${esc(me.email)} · </span><a href="/logout">Log out</a></span>` : ''}</div></div>
<main>${body}</main>`}<script>document.querySelectorAll('time').forEach(t=>{const d=new Date(t.dateTime);if(!isNaN(d))t.textContent=d.toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})});${PLAYER}${script}</script></body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
