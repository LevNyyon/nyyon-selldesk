// MODULE lead: one lead's page (/l/<id>): who they are, where they stand, and everything that happened, newest first:
// calls with their recording, transcript and what the model read in it, emails both ways, WhatsApp, every mark from the desk.
// Also serves a recording (/rec/<event id>) from the CRM bucket, or from the desk until it is copied, and takes a
// stage set by hand (POST /l/<id>/stage). Closing also closes the lead on its desk; no other stage reaches a desk.
import { esc, go, when, pill, dur, evLabel, leadName, player, ticks } from '../lib/ui.js';
import { parse } from '../lib/util.js';
import { note, stageSql } from '../lib/knowledge.js';
import { GATEWAYS } from '../gateways/index.js';
import { runTool } from '../tools/index.js';
import { projectName, sourceById } from '../projects.js';

export const CSS = `.ev{position:relative;padding:0 0 22px 24px;border-left:1px solid var(--line);margin-left:6px}.ev:last-child{border-color:transparent}
.ev::before{content:'';position:absolute;left:-6px;top:3px;width:11px;height:11px;border-radius:50%;background:var(--card);border:2px solid var(--mute);box-sizing:border-box}
.ev.call::before{background:var(--ink);border-color:var(--ink)}.ev.in::before{background:var(--green);border-color:var(--green)}.ev.email.out::before,.ev.message.out::before{border-color:var(--ink)}
.evh{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:var(--mute)}.evh .src{opacity:.7}
.evt{font-weight:600;margin-top:4px}.evb{white-space:pre-wrap;font-size:14px;margin-top:6px;overflow-wrap:anywhere}
.ev details{margin-top:6px}.ev summary{cursor:pointer;font-size:13px;color:var(--mute)}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px 24px}.facts .micro{display:block;margin-bottom:2px}.facts a{overflow-wrap:anywhere}
.kv{font-size:13px;margin-top:4px;overflow-wrap:anywhere}.kv span{color:var(--mute)}
.setstage{margin-top:14px}.setstage input{max-width:260px;padding:6px 10px;font-size:13px}`;

// long text shows its start; the rest opens in place
const long = (text, n = 700) => { const s = String(text || '').trim(); return !s ? '' : s.length <= n ? `<div class="evb">${esc(s)}</div>` : `<div class="evb">${esc(s.slice(0, n))}...</div><details><summary>Show all of it</summary><div class="evb">${esc(s)}</div></details>`; };

// who = the lead's name, for the name of a downloaded recording; steps = the call_read note's steps, for the model's ticks
export function eventHtml(e, who = '', steps = []) {
  const m = parse(e.meta, {});
  const head = `<div class="evh">${esc(evLabel(e))}${e.actor ? ` · ${esc(e.actor)}` : ''}${e.seconds ? ` · ${dur(e.seconds)}` : ''} · ${when(e.at)}<span class="src"> · ${esc(e.source)}</span></div>`;
  const body = e.kind === 'call'
    ? (!e.audio_src ? `<div class="muted small" style="margin-top:4px">${m.ended_at ? 'Not recorded.' : 'No recording.'}</div>`
      : e.audio_key === 'missing' ? '<div class="muted small" style="margin-top:4px">The recording is no longer on the desk.</div>'
      : `${player(e.id, e.seconds, who && `${who} ${String(e.at).slice(0, 10)}`)}${e.body ? ticks(steps, e.read_step, e.read_reason) : ''}${long(e.body) || '<div class="muted small" style="margin-top:6px">No speech heard.</div>'}`)
    : e.kind === 'email' ? `<div class="evt">${esc(e.title || '(no subject)')}</div><div class="muted small">${esc([m.from && `from ${m.from}`, m.to && `to ${m.to}`, m.cc && `cc ${m.cc}`].filter(Boolean).join(' · '))}</div>${long(e.body)}`
    : e.kind === 'mark' ? `<div class="evt">${esc(e.title || '')}</div>${e.body ? `<div class="evb">${esc(e.body)}</div>` : ''}${m.next_at ? `<div class="muted small">Next touch ${esc(m.next_at)}</div>` : ''}`
    : `${e.title ? `<div class="evt">${esc(e.title)}</div>` : ''}${long(e.body)}`;
  return `<div class="ev ${esc(e.kind)} ${e.auto ? 'auto' : esc(e.dir || '')}">${head}${body}</div>`;
}

async function recording(req, env, id) {
  const e = await env.DB.prepare('SELECT source, audio_src, audio_key FROM events WHERE id = ?').bind(id).first(), src = e && sourceById(e.source);
  let obj = e?.audio_key && e.audio_key !== 'missing' ? (await GATEWAYS.files.call(env, { op: 'get', key: e.audio_key, range: req.headers })).object : null;
  if (!obj && e?.audio_src && src) obj = (await GATEWAYS.desk.call(env, { source: src, op: 'audio', key: e.audio_src, range: req.headers })).object;
  if (!obj) return new Response('Not found', { status: 404 });
  // Range support, so a browser can seek and a phone will play it at all
  const h = new Headers({ 'content-type': obj.httpMetadata?.contentType || 'audio/webm', 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=3600' }), r = obj.range;
  if (!req.headers.has('range') || !r) return new Response(obj.body, { headers: h });
  const off = r.suffix != null ? obj.size - r.suffix : r.offset ?? 0, len = r.suffix ?? r.length ?? obj.size - off;
  h.set('content-range', `bytes ${off}-${off + len - 1}/${obj.size}`);
  return new Response(obj.body, { status: 206, headers: h });
}

export default {
  slug: 'lead',
  name: 'Lead',

  async handle(req, env, ctx) {
    const rec = ctx.path.match(/^\/rec\/(\d+)$/);
    if (rec) return recording(req, env, +rec[1]);
    const set = ctx.path.match(/^\/l\/(\d+)\/stage$/);
    if (set && ctx.method === 'POST') {
      const form = await req.formData();
      const r = await runTool(env, 'set_stage', { lead: +set[1], stage: String(form.get('stage') || ''), why: String(form.get('why') || '').trim().slice(0, 300), by: ctx.me.name || ctx.me.email, email: ctx.me.email });
      const said = r.error ? `err=${encodeURIComponent(r.error)}` : r.desk ? `ok=${encodeURIComponent(r.desk.already ? `Saved. Its desk already had it as ${r.desk.label}.` : `Saved, and marked ${r.desk.label} on its desk. To open it again, mark it on the desk.`)}` : '';
      return go(`/l/${set[1]}${said ? `?${said}` : ''}`);
    }
    const m = ctx.path.match(/^\/l\/(\d+)$/);
    if (!m || ctx.method !== 'GET') return null;
    const stages = await note(env, 'stages'), statuses = await note(env, 'statuses'), { steps } = await note(env, 'call_read');
    const l = await env.DB.prepare(`SELECT l.*, ${stageSql(stages)} stage, ${stageSql(stages, 'l', false)} auto_stage FROM leads l WHERE l.id = ?`).bind(+m[1]).first();
    if (!l) return null;
    const events = (await env.DB.prepare('SELECT e.*, r.step read_step, r.reason read_reason FROM events e LEFT JOIN call_reads r ON r.event_id = e.id WHERE e.lead_id = ? ORDER BY e.at DESC, e.id DESC LIMIT 1000').bind(l.id).all()).results;
    const st = stages.find(s => s.key === l.stage) || { label: l.stage }, src = sourceById(l.source), who = leadName(l);
    const links = [...(l.website ? [{ label: 'Website', url: /^https?:\/\//i.test(l.website) ? l.website : `https://${l.website}` }] : []), ...parse(l.links, [])].filter(x => /^https?:\/\//i.test(x?.url || ''));
    const extra = Object.entries(parse(l.extra, {}) || {}).filter(([, v]) => v !== '' && v != null);
    const fact = (label, html) => html ? `<div><span class="micro">${label}</span>${html}</div>` : '';
    // the stage by hand: any stage, or back to the one the rules give
    const hand = stages.some(s => s.key === l.stage_set), auto = stages.find(s => s.key === l.auto_stage)?.label || l.auto_stage, err = ctx.url.searchParams.get('err'), ok = ctx.url.searchParams.get('ok');
    // what a move by hand does on the desk: only the stages whose rule says so (Closed), and only for a lead that lives on one
    const toDesk = src?.id === l.source ? stages.filter(s => s.desk).map(s => `${s.label} also marks it ${statuses[s.desk] || s.desk} on the desk.`).join(' ') : '';
    const setStage = `<form class="row setstage" method="post" action="/l/${l.id}/stage"><span class="micro">Stage</span>
<select name="stage" aria-label="Stage"><option value="">Automatic: ${esc(auto)}</option>${[...stages].sort((a, b) => (a.col || 9) - (b.col || 9)).map(s => `<option value="${esc(s.key)}"${hand && l.stage_set === s.key ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
<input type="text" name="why" maxlength="300" placeholder="Why (optional)" aria-label="Why"><button class="ghost">Save</button>
<span class="steps">${hand ? `Set by ${esc(l.stage_set_by || 'someone')} · ${when(l.stage_set_at)}. ` : ''}${esc(toDesk)}${src ? ' Other stages stay in the CRM.' : ''}</span></form>${err ? `<p class="note bad">${esc(err)}</p>` : ''}${ok ? `<p class="note ok">${esc(ok)}</p>` : ''}`;
    const body = `<p class="small"><a href="/">&larr; Conversations</a></p>
<h1>${esc(who)}</h1><p class="muted">${esc([l.company && l.name, l.category, [l.city, l.state].filter(Boolean).join(', ')].filter(Boolean).join(' · '))}</p>
<div class="row" style="margin-top:10px">${pill(projectName(l.project))}${pill(st.label, st.tone || '')}${l.status_label && l.status_label !== st.label ? pill(`Desk: ${l.status_label}`) : ''}${l.urgent ? pill(`Urgent: ${l.urgent}`, 'hot') : ''}${l.last_dir === 'in' ? pill('Needs reply', 'warm') : ''}</div>
${setStage}
<div class="sech">The lead</div><div class="card"><div class="facts">
${fact('Phone', l.phone ? `<a href="tel:${esc(String(l.phone).replace(/[^\d+]/g, ''))}">${esc(l.phone)}</a>` : '')}
${fact('Email', [l.email, l.email2 !== l.email && l.email2].filter(Boolean).map(a => `<a href="mailto:${esc(a)}">${esc(a)}</a>`).join('<br>'))}
${fact('Links', links.map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label || 'Link')}</a>`).join(' · '))}
${fact('Desk status', l.status ? `${esc(l.status_label || l.status)}${l.status_by ? ` by ${esc(l.status_by)}` : ''} · ${when(l.status_at)}` : 'Not marked yet')}
${fact('Next touch', esc(l.next_at || ''))}
${fact('Where it lives', src ? `<a href="${esc(src.url)}/?f=1&q=${encodeURIComponent(who.slice(0, 80))}" target="_blank" rel="noopener">Open on the ${esc(projectName(l.project))} desk</a>` : 'Added by the CRM')}
</div>${l.note ? `<div class="note"><span class="micro">Desk note</span><br>${esc(l.note)}</div>` : ''}
${extra.length ? `<details style="margin-top:12px"><summary class="small muted" style="cursor:pointer">More about them (${extra.length})</summary>${extra.map(([k, v]) => `<div class="kv"><span>${esc(k)}:</span> ${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</div>`).join('')}</details>` : ''}</div>
<div class="sech">Everything that happened · ${events.length}</div>
${events.length ? `<div class="card" style="padding-bottom:4px">${events.map(e => eventHtml(e, who, steps)).join('')}</div>` : '<p class="none">Nothing yet. No call, email or mark on this lead.</p>'}`;
    return ctx.page({ title: `${who} · Nyyon CRM`, active: 'inbox', css: CSS, body });
  },
};
