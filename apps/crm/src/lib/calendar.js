// The meetings calendar: one month at a time, in the viewer's own time. A click on a meeting opens it right under its week; on
// a phone the empty days are left out, so it reads as a list. Page code only, the same file in every desk and in the CRM
// (src/lib/calendar.js). The host gives the meetings, sorted by time, as meetings() in src/meet.js returns them:
// { id, at, theirs, title, who, guests, status, declined, zoom, by, ahead, newer } plus href (the lead), tag (the desk, in the CRM).
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const js = v => JSON.stringify(v).replace(/</g, '\\u003c');

// closed until asked for, so one stray click cancels nothing. fields: what the host needs back to find the meeting
export const cancelForm = fields => `<details class="cx"><summary>Cancel meeting</summary><form class="cancel" method="post">${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('')}
  <input type="text" name="note" maxlength="500" placeholder="Add a line for them (optional)" aria-label="A line for them, optional"><button>Cancel and email everyone</button><span role="status"></span></form></details>`;
// once on every page that has a cancelForm. action: where it posts, answered with { ok, msg }
export const cancelScript = action => `<style>.cx{margin-top:6px} .cx summary{cursor:pointer;font-size:12.5px;color:var(--mute);width:fit-content} .cx summary:hover{color:var(--ink)} form.cancel{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px} form.cancel input{flex:1 1 220px;width:auto} form.cancel span{flex-basis:100%;font-size:12.5px;color:var(--mute)} form.cancel span:empty{display:none}</style>
<script>document.addEventListener('submit', async e => {
  const f = e.target; if (!f.matches('form.cancel')) return;
  e.preventDefault();
  const b = f.querySelector('button'), say = f.querySelector('[role=status]');
  b.disabled = true; say.textContent = 'Canceling';
  let r; try { r = await (await fetch(${js(action)}, { method: 'POST', body: new FormData(f) })).json(); } catch { r = { msg: 'No answer. Reload the page to see if it was canceled.' }; }
  say.textContent = r.msg; if (!r.ok) return b.disabled = false;
  f.reset(); setTimeout(() => location.reload(), 1600);
});</script>`;

const more = (m, fields) => `<div class="mt" id="m${esc(m.id)}"><div class="mh"><a href="${esc(m.href)}">${esc(m.title)}</a>${m.tag ? ` <span class="mq">${esc(m.tag)}</span>` : ''}</div>
  <div><time data-at="${esc(m.at)}"></time> your time · ${esc(m.theirs)} for them</div>
  <div class="mq">${[m.who, m.guests, m.status, m.by && `booked by ${m.by}`].filter(Boolean).map(esc).join(' · ')}</div>
  ${m.newer ? `<div class="mw">A newer invite went out for ${esc(m.newer)}. This one stays in their calendars until it is canceled.</div>` : ''}
  ${m.zoom ? `<div><a href="${esc(m.zoom)}" target="_blank" rel="noopener">Join the Zoom call</a> <span class="mq">${esc(m.zoom.match(/\/j\/(\d+)/)?.[1]?.replace(/(\d{3})(\d{3,4})(\d{4})$/, '$1 $2 $3') || '')}</span></div>` : '<div class="mw">The invite has no Zoom link.</div>'}
  ${m.ahead ? cancelForm(fields(m)) : ''}</div>`;

export function calendar(list, { action, fields = m => ({ id: m.id }) }) {
  const ahead = list.filter(m => m.ahead).length;
  return `${cancelScript(action)}<style>
.calh{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 12px}.calh b{font-size:17px;min-width:160px}.calh .mq{margin-left:auto}.calh button{background:transparent;color:var(--ink);border-color:var(--line);padding:5px 12px}.calh button:hover{background:transparent;color:var(--ink);border-color:var(--ink)}
.wk{display:grid;grid-template-columns:repeat(7,minmax(0,1fr))}.wd{font-size:11px;color:var(--mute);padding:0 8px 6px}
.day{min-height:92px;padding:6px;border:1px solid var(--line);margin:0 0 -1px -1px;background:color-mix(in srgb,var(--paper) 55%,transparent);display:flex;flex-direction:column;gap:4px}.day.off{opacity:.45}.dn{font-size:12px;color:var(--mute)}.dl{display:none}.day.now .dn{color:var(--ink);font-weight:700}
.cal .ev{display:block;width:100%;text-align:left;font-size:12px;font-weight:500;line-height:1.35;padding:4px 7px;border:1px solid var(--line);border-left:3px solid var(--ink);border-radius:4px;background:var(--paper);color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.cal .ev:hover,.cal .ev[aria-expanded=true]{background:var(--paper);color:var(--ink);border-color:var(--ink);opacity:1}.cal .ev.past,.cal .ev.no{color:var(--mute);border-left-color:var(--line)}.cal .ev.no{text-decoration:line-through}
.mt{border:1px solid var(--ink);background:var(--paper);padding:14px 16px;margin:8px 0 12px;font-size:13.5px;line-height:1.7;border-radius:4px;overflow-wrap:anywhere}.mh{font-size:15px}.mh a{font-weight:600}.mt a{color:var(--ink)}.mq{color:var(--mute);font-size:12.5px}.mw{color:var(--bad,var(--red));font-size:12.5px}
@media (max-width:760px){.wk{display:block}.wd,.day.none,.day.off{display:none}.day{min-height:0;margin:0 0 8px;padding:10px}.dn{display:none}.dl{display:block;font-size:12.5px;font-weight:600}.cal .ev{font-size:13.5px;padding:8px 10px}}</style>
<div class="cal"></div><div class="cal-all" hidden>${list.map(m => more(m, fields)).join('')}</div>
<script>{
  const LIST = ${js(list.map(m => ({ id: String(m.id), at: m.at, title: esc(m.title), cls: m.declined ? 'no' : m.ahead ? '' : 'past' })))}, AHEAD = ${ahead};
  const cal = document.querySelector('.cal'), all = document.querySelector('.cal-all'), today = new Date(), hash = decodeURIComponent(location.hash.slice(1));
  const fmt = (d, o) => d.toLocaleString([], o), on = m => new Date(m.at);
  document.querySelectorAll('.mt time').forEach(t => t.textContent = fmt(new Date(t.dataset.at), { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
  // the address keeps the month or the open meeting, so a reload comes back to it; else the month of the next meeting
  let open = LIST.find(m => 'm' + m.id === hash)?.id, from = /^\\d{4}-\\d\\d$/.test(hash) ? new Date(hash + '-01T00:00') : on(LIST.find(m => m.id === open) || LIST.find(m => on(m) > today) || { at: today });
  const draw = () => {
    all.append(...cal.querySelectorAll('.mt'));
    const y = from.getFullYear(), mo = from.getMonth(), lead = new Date(y, mo, 1).getDay(), weeks = Math.ceil((lead + new Date(y, mo + 1, 0).getDate()) / 7), days = [...Array(weeks * 7)].map((_, i) => new Date(y, mo, 1 - lead + i));
    const cell = d => { const its = LIST.filter(m => on(m).toDateString() === d.toDateString());
      return '<div class="day' + (d.getMonth() === mo ? '' : ' off') + (its.length ? '' : ' none') + (d.toDateString() === today.toDateString() ? ' now' : '') + '"><span class="dn">' + d.getDate() + '</span><span class="dl">' + fmt(d, { weekday: 'long', month: 'short', day: 'numeric' }) + '</span>'
        + its.map(m => '<button type="button" class="ev ' + m.cls + '" data-m="' + m.id + '" aria-expanded="' + (m.id === open) + '" title="' + m.title + '">' + fmt(on(m), { hour: 'numeric', minute: '2-digit' }) + ' ' + m.title + '</button>').join('') + '</div>'; };
    const here = days.some(d => d.getMonth() === mo && LIST.some(m => on(m).toDateString() === d.toDateString()));
    cal.innerHTML = '<div class="calh"><b>' + fmt(from, { month: 'long', year: 'numeric' }) + '</b><button type="button" data-go="-1" aria-label="Month before">‹</button><button type="button" data-go="0">Today</button><button type="button" data-go="1" aria-label="Month after">›</button><span class="mq">' + (AHEAD ? AHEAD + ' meeting' + (AHEAD > 1 ? 's' : '') + ' ahead' : 'No meetings ahead') + '</span></div>'
      + '<div class="wk">' + days.slice(0, 7).map(d => '<div class="wd">' + fmt(d, { weekday: 'short' }) + '</div>').join('') + '</div>'
      + [...Array(weeks)].map((_, w) => '<div class="wk">' + days.slice(w * 7, w * 7 + 7).map(cell).join('') + '</div>').join('') + (here ? '' : '<p class="mq" style="margin-top:12px">No meetings this month.</p>');
    const b = open && cal.querySelector('.day:not(.off) [data-m="' + open + '"]'); if (b) b.closest(matchMedia('(max-width:760px)').matches ? '.day' : '.wk').after(document.getElementById('m' + open));
  };
  cal.onclick = e => {
    const m = e.target.closest('[data-m]'), g = e.target.closest('[data-go]'); if (!m && !g) return;
    if (m) open = open === m.dataset.m ? null : m.dataset.m;
    else { open = null; from = +g.dataset.go ? new Date(from.getFullYear(), from.getMonth() + +g.dataset.go, 1) : today; }
    if (m && open) from = on(LIST.find(x => x.id === open));
    history.replaceState(null, '', '#' + (open ? 'm' + open : from.getFullYear() + '-' + String(from.getMonth() + 1).padStart(2, '0')));
    draw();
  };
  draw();
}</script>`;
}
