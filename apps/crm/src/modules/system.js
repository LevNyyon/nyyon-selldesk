// MODULE system: how the CRM itself is doing. Every source with its last sync and counts (the model that reads call
// transcripts is listed with them: it checks in the same way), the rules (knowledge notes)
// with an edit box, and the activity log. Its API is the machine door: sync, ingest, match, health, a login link.
import { esc, when, go } from '../lib/ui.js';
import { parse } from '../lib/util.js';
import { NOTES, note } from '../lib/knowledge.js';
import { runWorkflow } from '../workflows/index.js';
import { runTool } from '../tools/index.js';
import { logEvent } from '../lib/events.js';
import { loginLink, deskKey, deskLink } from '../lib/auth.js';
import { rollup } from '../lib/store.js';
import { SOURCES, projectName } from '../projects.js';

export const CSS = `.src{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,2fr) auto;gap:16px;align-items:center}.act{font-size:13px;padding:6px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}.act:last-child{border:0}
.act code{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;color:var(--mute)}@media (max-width:760px){.src{grid-template-columns:1fr;gap:6px}}`;

export default {
  slug: 'system',
  name: 'System',
  nav: { label: 'System', href: '/system' },

  async handle(req, env, ctx) {
    const { path, url } = ctx, post = ctx.method === 'POST';
    if (path === '/system/sync' && post) {
      const r = await runWorkflow(env, 'sync', { force: true });
      await logEvent(env, 'sync.asked', ctx.me.email, r);
      const desks = Object.entries(r.sync_desks?.desks || {}).map(([k, v]) => `${k}: ${v.error ? `failed (${v.error})` : `${v.changed} changed${v.left ? `, ${v.left} still to go` : ''}`}`).join(' · ');
      return go(`/system?ok=${encodeURIComponent(`Synced. ${desks}. ${r.archive_audio?.copied || 0} recordings copied. ${r.read_calls?.read || 0} calls read by the model.`)}`);
    }
    const save = path.match(/^\/system\/note\/([a-z_]+)$/);
    if (save && post && NOTES[save[1]]) {
      if (!ctx.me.admin) return go(`/system?err=${encodeURIComponent('Only an owner can change the rules.')}#rules`);
      const body = String((await req.formData()).get('body') || ''), v = parse(body, undefined), d = NOTES[save[1]].value;
      if (v === undefined || typeof v !== 'object' || v === null || Array.isArray(v) !== Array.isArray(d)) return go(`/system?err=${encodeURIComponent(`${NOTES[save[1]].title} was not saved: it has to stay valid JSON in the same shape.`)}#rules`);
      await env.DB.prepare('INSERT INTO knowledge (slug, body, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(slug) DO UPDATE SET body = ?2, updated_at = ?3, updated_by = ?4').bind(save[1], JSON.stringify(v, null, 2), new Date().toISOString(), ctx.me.email).run();
      await logEvent(env, 'knowledge.saved', ctx.me.email, { slug: save[1] });
      return go(`/system?ok=${encodeURIComponent(`${NOTES[save[1]].title} saved. It applies from the next page load.`)}#rules`);
    }
    // one click into a desk as the same person, signed at the click so it is always fresh (lib/auth.js deskLink)
    const open = path.match(/^\/system\/open\/([\w-]+)$/);
    if (open && !post) {
      const src = SOURCES.find(s => s.id === open[1]), link = await deskLink(env, src, ctx.me.email);
      if (!link) return go(`/system?err=${encodeURIComponent('That desk has no one click login.')}`);
      await logEvent(env, 'desk.open', ctx.me.email, { desk: src.id });
      return go(link);
    }
    if (path !== '/system' || post) return null;

    const all = sql => env.DB.prepare(sql).all().then(r => r.results);
    const [state, leads, events, notes, activity, [reads]] = await Promise.all([
      all('SELECT * FROM sources'),
      all('SELECT source, count(*) leads, sum(n_events > 0) active FROM leads GROUP BY source'),
      all("SELECT source, count(*) events, sum(audio_src IS NOT NULL) rec, sum(audio_key IS NOT NULL AND audio_key != 'missing') kept, max(at) last FROM events GROUP BY source"),
      all('SELECT slug, updated_at, updated_by FROM knowledge'),
      all('SELECT * FROM activity ORDER BY id DESC LIMIT 80'),
      all('SELECT count(step) done, count(*) - count(step) failed FROM call_reads'),
    ]);
    const ids = [...new Set([...SOURCES.map(s => s.id), ...state.map(s => s.id), ...events.map(e => e.source), ...leads.map(l => l.source)])];
    const sources = ids.map(id => {
      const s = state.find(x => x.id === id) || {}, l = leads.find(x => x.source === id) || {}, e = events.find(x => x.source === id) || {}, reg = SOURCES.find(x => x.id === id);
      const kind = reg ? 'Desk, pulled every 5 minutes' : s.kind === 'reader' ? 'The model that reads call transcripts, every 5 minutes' : id === 'crm' ? 'Leads the CRM opened itself' : id.endsWith('/mailbox') ? 'Desk mail that named no lead' : 'Pushed in';
      return `<div class="card src"><div><div class="t">${esc(id)}</div><div class="muted small">${esc([reg ? projectName(reg.project) : s.project ? projectName(s.project) : '', kind].filter(Boolean).join(' · '))}</div>${deskKey(env, reg) ? `<a class="small" href="/system/open/${esc(id)}" target="_blank" rel="noopener">Open the desk, signed in</a>` : ''}</div>
<div class="small">${[s.kind === 'reader' && `${reads.done} call${reads.done === 1 ? '' : 's'} read${reads.failed ? `, ${reads.failed} it could not read` : ''}`, l.leads && `${l.leads.toLocaleString('en-US')} leads (${l.active || 0} with activity)`, e.events && `${e.events} events`, e.rec && `${e.rec} recordings, ${e.kept || 0} copied here`].filter(Boolean).join(' · ') || '<span class="muted">Nothing yet</span>'}
${s.error ? `<div class="note bad" style="margin:6px 0 0">Last sync failed: ${esc(s.error)}</div>` : ''}</div>
<div class="steps">${s.synced_at ? `checked ${when(s.synced_at)}` : ''}${e.last ? `<br>latest ${when(e.last)}` : ''}</div></div>`;
    }).join('');
    const rules = [];
    for (const [slug, n] of Object.entries(NOTES)) {
      const v = await note(env, slug), meta = notes.find(x => x.slug === slug);
      rules.push(`<div class="card"><div class="row spread"><b>${esc(n.title)}</b><span class="steps">${meta?.updated_by && meta.updated_by !== 'seed' ? `edited by ${esc(meta.updated_by)} · ${when(meta.updated_at)}` : 'default'}</span></div>
<p class="muted small" style="margin:6px 0 10px">${esc(n.help)}</p><form method="post" action="/system/note/${slug}"><textarea class="code" name="body" spellcheck="false"${ctx.me.admin ? '' : ' readonly'}>${esc(JSON.stringify(v, null, 2))}</textarea>${ctx.me.admin ? '<div class="row" style="margin-top:8px"><button class="ghost">Save</button></div>' : ''}</form></div>`);
    }
    // who can come in: owners are the ADMIN_EMAILS, everyone else is in users (scripts/users.mjs adds and removes them)
    const owners = (env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const users = await all('SELECT email, name, pass IS NOT NULL has_pass, created_at FROM users ORDER BY email');
    const people = [...new Set([...owners, ...users.map(u => u.email)])].map(email => {
      const u = users.find(x => x.email === email);
      return `<div class="act"><b>${esc(u?.name || email.split('@')[0])}</b> · ${esc(email)} · ${owners.includes(email) ? 'owner' : 'member'} <code>${u?.has_pass ? 'password and email link' : 'email link only'}</code></div>`;
    }).join('');
    const body = `<h1>System</h1><p class="muted">Where the data comes from, the rules it is read by, and everything that changed.${env.VERSION?.id ? ` Running version ${esc(env.VERSION.id.slice(0, 8))}.` : ''}</p>
${url.searchParams.get('ok') ? `<p class="note ok">${esc(url.searchParams.get('ok'))}</p>` : ''}${url.searchParams.get('err') ? `<p class="note bad">${esc(url.searchParams.get('err'))}</p>` : ''}
<div class="row spread"><div class="sech" style="margin-top:28px">Sources</div><form method="post" action="/system/sync"><button class="ghost">Sync now</button></form></div>${sources}
<div class="sech">People</div><div class="card">${people}<div class="muted small" style="margin-top:8px">Owners approve requests and change the rules. Members see everything and ask for changes.</div></div>
<div class="sech" id="rules">Rules</div>${rules.join('')}
<div class="sech">Activity</div><div class="card">${activity.map(a => `<div class="act"><span class="steps">${when(a.at)}</span> · <b>${esc(a.kind)}</b> · ${esc(a.actor || '')} <code>${esc(a.payload && a.payload !== '{}' ? a.payload.slice(0, 300) : '')}</code></div>`).join('') || '<div class="none">Nothing yet</div>'}</div>`;
    return ctx.page({ title: 'System · Nyyon CRM', css: CSS, body });
  },

  async api(req, env, ctx) {
    const { path } = ctx, post = ctx.method === 'POST', json = () => req.json().catch(() => ({}));
    if (path === '/api/health') {
      const n = await env.DB.prepare('SELECT (SELECT count(*) FROM leads) leads, (SELECT count(*) FROM events) events').first();
      return Response.json({ ok: true, version: env.VERSION?.id || null, ...n });
    }
    if (path === '/api/sync' && post) return Response.json(await runWorkflow(env, 'sync', await json()));
    // rebuild every lead's counters and "latest" columns from its events (after a change to how they are computed)
    if (path === '/api/rollup' && post) {
      const ids = (await env.DB.prepare('SELECT id FROM leads WHERE n_events > 0 OR id IN (SELECT lead_id FROM events)').all()).results.map(r => r.id);
      await rollup(env, ids);
      return Response.json({ ok: true, leads: ids.length });
    }
    if (path === '/api/ingest' && post) return Response.json(await runTool(env, 'ingest', await json()));
    if (path === '/api/match' && post) return Response.json(await runTool(env, 'match_contacts', await json()));
    // a one time login link for someone already on the list (how the agent looks at its own work in a browser)
    if (path === '/api/login-link' && post) {
      const b = await json(), link = await loginLink(env, String(b.email || '').toLowerCase(), Math.min(+b.minutes || 15, 60));
      if (link) await logEvent(env, 'login.link', 'agent', { email: b.email });
      return link ? Response.json({ url: link }) : Response.json({ error: 'not on the list' }, { status: 403 });
    }
    if (path === '/api/activity') return Response.json({ rows: (await env.DB.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 100').all()).results });
    return null;
  },
};
