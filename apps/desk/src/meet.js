// Schedule meeting, from a lead's row: one calendar invite (invite.ics, METHOD:REQUEST) emailed from the owner's own address
// to the prospect and the team, so it shows up in their calendars with Accept and Decline and the Zoom link. Set in
// desk.config.json "meeting": from, from_name, organizer, invite (the team), minutes, title ({company}), zoom, zoom_text, about, names (email to name for the "On the call" list).
// A new time for a lead whose meeting is still ahead moves that same calendar event. Cancel takes it off every calendar.
// A copy is kept in the mail table (Email view, Sent), and the meeting itself in the meetings table, which the Meetings view
// (src/calendar.js) and the emails after the invite run on (meetingEmails, every minute): "reminder" an hour before,
// "follow_up" when nobody answered for 48 hours.
// "rsvp" is an address an Email Routing rule sends to this worker: calendar answers (Yes, No, Maybe) and replies go there, the
// desk notes them (answer, below) and passes a copy on to the from address. Without it answers go to the from address only,
// the desk cannot see them, and no follow_up is sent: it could chase somebody who already said yes.
import PostalMime from 'postal-mime';
import { calendar, cancelForm } from './calendar.js';

const enc = new TextEncoder();
const txt = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const utc = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// lines over 75 bytes continue on the next line after a space (RFC 5545)
const fold = l => { const out = []; let cur = ''; for (const ch of l) { if (enc.encode(cur + ch).length > 74) { out.push(cur); cur = ' ' + ch; } else cur += ch; } return [...out, cur].join('\r\n'); };
const fill = (t, v) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m);
const linkify = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}">${u}</a>`);

// the body, then the sender's real email signature (meeting.signature_text / signature_html)
const compose = (M, body) => ({ text: [body, M.signature_text].filter(Boolean).join('\n\n'),
  html: `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6">${body.split(/\n{2,}/).map(p => `<p>${linkify(p).replace(/\n/g, '<br>')}</p>`).join('')}</div>${M.signature_html ? `<br>${M.signature_html}` : ''}` });
const local = (at, tz, o) => new Date(at).toLocaleString('en-US', { timeZone: tz, ...o });
const whenOf = (at, tz) => local(at, tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const addr = a => String(a || '').toLowerCase().replace(/^mailto:/, '').trim();
const ours = M => new Set([M.from, M.organizer, M.rsvp, ...(M.invite || []), ...Object.keys(M.names || {})].filter(Boolean).map(addr));
const keep = (env, from, name, to, subject, text, id, lead, user) => env.DB.prepare("INSERT INTO mail (at, dir, box, from_addr, from_name, to_addr, subject, text, message_id, lead_id, user_id, read_at) VALUES (?1, 'out', ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?1)")
  .bind(new Date().toISOString(), from, name, to, subject, text, id ? `<${String(id).replace(/^<|>$/g, '')}>` : null, lead, user ?? null).run();

// a meeting that counts: not canceled, and not an older time of a calendar event that moved since
const live = m => `${m}.canceled_at IS NULL AND NOT EXISTS (SELECT 1 FROM meetings x WHERE x.uid = ${m}.uid AND x.id > ${m}.id)`, LIVE = live('m');
// the meeting a lead's card shows and its emails go by: the newest that counts, else the newest
export const NEWEST = `m.id = (SELECT n.id FROM meetings n WHERE n.lead_id = m.lead_id ORDER BY (${live('n')}) DESC, n.id DESC LIMIT 1)`;

const titleOf = (M, company) => String(M.title || 'Meeting with {company}').replace('{company}', company);
// the calendar file. method: REQUEST (an invite, or its new time) or CANCEL. A calendar finds its event by uid + organizer, and
// takes a change only with a higher seq
const ics = (M, method, organizer, { uid, seq, start, title, about, people }) => ['BEGIN:VCALENDAR', 'PRODID:-//nyyon//desk//EN', 'VERSION:2.0', 'CALSCALE:GREGORIAN', `METHOD:${method}`, 'BEGIN:VEVENT',
  `UID:${uid}`, `SEQUENCE:${seq}`, `DTSTAMP:${utc(new Date())}`, `DTSTART:${utc(start)}`, `DTEND:${utc(new Date(+start + (M.minutes || 30) * 60000))}`,
  `SUMMARY:${txt(title)}`, `LOCATION:${txt(M.zoom)}`, ...(about ? [`DESCRIPTION:${txt(about)}`] : []), `ORGANIZER;CN="${M.from_name.replace(/"/g, '')}":mailto:${organizer}`,
  ...people.map(a => { const host = a === organizer || (a === addr(M.from) && organizer !== addr(M.organizer || M.from)); return `ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=${host ? 'ACCEPTED' : 'NEEDS-ACTION'};RSVP=${host ? 'FALSE' : 'TRUE'}:mailto:${a}`; }),
  `STATUS:${method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`, `TRANSP:${method === 'CANCEL' ? 'TRANSPARENT' : 'OPAQUE'}`, 'END:VEVENT', 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
async function sendIcs(env, M, { method, sender, organizer, to, subject, text, html, event }) {
  const replyTo = addr(M.rsvp) || (organizer === sender ? '' : organizer);
  const mail = type => env.EMAIL.send({ from: { email: sender, name: M.from_name }, to, subject, text, html, ...(replyTo && replyTo !== sender ? { replyTo } : {}),
    attachments: [{ content: enc.encode(ics(M, method, organizer, event)), filename: method === 'CANCEL' ? 'cancel.ics' : 'invite.ics', type, disposition: 'attachment' }] });
  // ponytail: Outlook wants the method on the part; if Email Sending refuses a type with parameters, send it plain (Gmail reads METHOD inside the file)
  return mail(`text/calendar; method=${method}`).catch(e => /type|valid/i.test(e.message) ? mail('text/calendar') : Promise.reject(e));
}

// returns the meeting time as the prospect reads it
// only: email just these addresses (a corrected prospect address), the rest stay on the invite but get no second copy
export async function sendInvite(env, M, { lead, to, at, also, tz, me, only }) {
  const start = new Date(at), now = new Date().toISOString(), company = lead.company || lead.name || to, title = titleOf(M, company);
  // the lead's meeting that is still ahead moves to the new time; a second event next to it would leave the old one in their calendars
  // ponytail: somebody dropped from the list keeps the old time, cancel and book again for that
  const old = await env.DB.prepare(`SELECT m.* FROM meetings m WHERE m.lead_id = ? AND m.uid IS NOT NULL AND m.start_at > ? AND ${LIVE} ORDER BY m.id DESC LIMIT 1`).bind(lead.id, now).first();
  const uid = old?.uid || `${crypto.randomUUID()}@nyyon.com`, seq = old ? (old.seq || 0) + 1 : 0, moved = old && Date.parse(old.start_at) !== +start;
  const people = [...new Set([to, ...also].filter(Boolean).map(a => a.toLowerCase()))], from = M.from.toLowerCase(), org = (M.organizer || M.from).toLowerCase();
  const when = whenOf(start, tz), rsvp = old?.organizer || addr(M.rsvp) || from; // rsvp: where the prospect's and the team's answers go
  const zoom = `Join Zoom Meeting\n${M.zoom}\n\n${M.zoom_text || ''}`.trim(), first = (lead.name || '').trim().split(/\s+/)[0];
  // who is on the call: the prospect (even without an email), then the team by the names in config, one line each
  const guest = [lead.name, lead.company].filter(Boolean).join(', ');
  const onCall = [...new Set([guest, ...people.filter(a => a !== to.toLowerCase()).map(a => M.names?.[a] || a)].filter(Boolean))];
  const about = [M.about, `On the call:\n${onCall.join('\n')}`, zoom].filter(Boolean).join('\n\n');
  const subject = `${moved ? 'New time' : 'Invitation'}: ${title} @ ${when}`;
  const { text, html } = compose(M, `${first ? `Hi ${first},` : 'Hi,'}\n\n${moved ? `Here is the new time for our call, ${when}. It replaces ${whenOf(old.start_at, tz)}.` : `Here is the invite for our call, ${when}.`}\n\n${about}\n\nTalk soon,\n${M.from_name.split(' ')[0]}`);
  const send = (sender, organizer, list) => sendIcs(env, M, { method: 'REQUEST', sender, organizer, to: list, subject, text, html, event: { uid, seq, start, title, about, people } });
  const others = (only || people).filter(a => a !== from), r = others.length ? await send(from, rsvp, others) : null;
  // the owner's own copy comes from the organizer address: Google keeps an invite you sent yourself out of your calendar
  if (!only && people.includes(from)) await send(org, org, [from]);
  await keep(env, from, M.from_name, (only || people).join(', '), subject, text, r?.messageId, lead.id, me.id);
  const team = ours(M), guests = (only || people).filter(a => !team.has(a));
  await env.DB.prepare('INSERT INTO meetings (lead_id, user_id, uid, seq, start_at, tz, guests, people, organizer, zoom, invited_at, tracked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(lead.id, me.id, uid, seq, start.toISOString(), tz, guests.join(', '), people.join(', '), rsvp, M.zoom, now, rsvp === addr(M.rsvp) ? 1 : 0).run();
  return { when, moved };
}

// takes a meeting off every calendar it is on, with an email that says so. note: a line the rep adds; by: who canceled (a name)
export async function cancelMeeting(env, M, { id, note, by, user }) {
  // claimed before sending, so two clicks send it once; given back when it could not be sent
  const now = new Date().toISOString();
  const m = await env.DB.prepare(`UPDATE meetings AS m SET canceled_at = ?1, canceled_by = ?2 WHERE m.id = ?3 AND m.start_at > ?1 AND m.uid IS NOT NULL AND ${LIVE} RETURNING *`).bind(now, by || null, +id || 0).first();
  if (!m) return { msg: 'Not canceled: that meeting was already canceled, moved to another time, or has taken place.' };
  const lead = await env.DB.prepare('SELECT name, company FROM leads WHERE id = ?').bind(m.lead_id).first() || {};
  const stays = await env.DB.prepare(`SELECT m.start_at FROM meetings m WHERE m.lead_id = ? AND m.start_at > ? AND ${LIVE} ORDER BY m.id DESC LIMIT 1`).bind(m.lead_id, now).first();
  const people = (m.people || [m.guests, ...(M.invite || [])].filter(Boolean).join(', ')).split(', '), from = addr(M.from), org = addr(M.organizer || M.from), organizer = m.organizer || from;
  const when = whenOf(m.start_at, m.tz), title = titleOf(M, lead.company || lead.name || m.guests), first = (lead.name || '').trim().split(/\s+/)[0], subject = `Canceled: ${title} @ ${when}`;
  const { text, html } = compose(M, [first ? `Hi ${first},` : 'Hi,', `Our call on ${when} is canceled.`, String(note || '').trim().slice(0, 500),
    stays ? `Our call on ${whenOf(stays.start_at, m.tz)} stays as planned. Join here: ${M.zoom}` : 'If you would like another time, just reply to this email.', `Talk soon,\n${M.from_name.split(' ')[0]}`].filter(Boolean).join('\n\n'));
  // sent by the organizer their calendar knows: a calendar may ignore a cancellation that comes from anybody else
  const send = (organizer, to) => sendIcs(env, M, { method: 'CANCEL', sender: organizer, organizer, to, subject, text, html, event: { uid: m.uid, seq: (m.seq || 0) + 1, start: new Date(m.start_at), title, people } });
  const others = people.filter(a => a !== from);
  let r;
  try { if (others.length) r = await send(organizer, others); }
  catch (e) {
    await env.DB.prepare('UPDATE meetings SET canceled_at = NULL, canceled_by = NULL WHERE id = ?').bind(m.id).run();
    return { msg: `Not canceled, the email did not go out: ${e.message}` };
  }
  if (people.includes(from)) await send(org, [from]).catch(e => console.log('owner copy of the cancellation failed', m.id, e.message));
  await keep(env, from, M.from_name, people.join(', '), subject, text, r?.messageId, m.lead_id, user);
  return { ok: true, msg: `Canceled. ${m.guests || 'The team'}${m.guests ? ' and the team' : ''} got an email.` };
}

// /meet (an invite) and /meet/cancel, posted by a logged in rep; null = not a meetings route. tzOf: a lead's zone from its state
export async function meetRoute(req, env, M, me, P, tzOf) {
  if (req.method !== 'POST') return null;
  const f = await req.formData(), g = k => String(f.get(k) || '').trim();
  if (P === '/meet/cancel') return Response.json(await cancelMeeting(env, M, { id: g('id'), note: g('note'), by: me.name, user: me.id }));
  if (P !== '/meet') return null;
  const to = g('to'), also = g('also').split(',').map(a => a.trim()).filter(Boolean), at = Date.parse(g('at'));
  const lead = await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(+g('lead')).first();
  const bad = !lead ? 'Unknown lead.' : !(to || also.length) || ![to, ...also].filter(Boolean).every(a => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(a)) ? 'Check the email addresses (separate several with commas).'
    : !(at > Date.now()) ? 'Pick a date and time that is still ahead.' : null;
  if (bad) return Response.json({ msg: bad });
  // only=to: email the prospect alone (a corrected address), the team stays on the invite without a second copy
  const only = g('only') === 'to' && to ? [to.toLowerCase()] : null;
  try {
    const { when, moved } = await sendInvite(env, M, { lead, to, at, also, tz: tzOf(lead.state) || 'America/New_York', me, only });
    return Response.json({ ok: true, when, msg: `${moved ? 'New time' : 'Invite'} sent to ${to || 'the team'}${to && also.length && !only ? ` and ${also.length} more` : ''} for ${when}.` });
  } catch (e) { return Response.json({ msg: `Sending failed: ${e.message}` }); }
}

// which email a meeting needs right now: 'reminder', 'follow_up' or null. m: a meetings row, answered: it has an answer
const HOUR = 3600000;
export function due(M, m, t, answered) {
  const left = Date.parse(m.start_at) - t, age = t - Date.parse(m.invited_at), notice = Date.parse(m.start_at) - Date.parse(m.invited_at);
  if (!m.guests || m.rsvp === 'declined' || left <= 0) return null;
  // an hour before; 40 minutes is the latest (it says "in an hour"), and an invite sent under 2 hours ahead is its own reminder
  if (M.reminder && !m.reminded_at && left <= HOUR && left >= HOUR * 2 / 3 && notice >= 2 * HOUR) return 'reminder';
  // 48 hours with no answer; held to their weekday working hours, and not in the last day, which belongs to the reminder
  const h = +local(t, m.tz, { hour: 'numeric', hourCycle: 'h23' }), day = local(t, m.tz, { weekday: 'short' });
  if (M.follow_up && M.rsvp && m.tracked && !m.followed_at && !answered && age >= (M.follow_up.hours || 48) * HOUR && left >= 24 * HOUR && h >= 9 && h < 17 && !/^S/.test(day)) return 'follow_up';
  return null;
}

// the prospect wrote back after the invite (any desk mailbox); m is the meetings row it is used next to
export const REPLIED = "EXISTS (SELECT 1 FROM mail i WHERE i.dir = 'in' AND i.at > m.invited_at AND instr(', ' || m.guests || ',', ', ' || lower(i.from_addr) || ',') > 0)";

// run by the cron: one email per meeting and kind, only while the lead is still marked booked
export async function meetingEmails(env, M, t = Date.now()) {
  const { results } = await env.DB.prepare(`SELECT m.*, l.name, l.company, (m.rsvp IS NOT NULL OR ${REPLIED}) answered
    FROM meetings m JOIN leads l ON l.id = m.lead_id WHERE ${NEWEST} AND m.canceled_at IS NULL AND l.outcome = 'booked' AND m.start_at > ?`).bind(new Date(t).toISOString()).all();
  for (const m of results) {
    const kind = due(M, m, t, m.answered);
    if (!kind) continue;
    const col = kind === 'reminder' ? 'reminded_at' : 'followed_at';
    // claimed before sending, so two runs can never send it twice
    if (!(await env.DB.prepare(`UPDATE meetings SET ${col} = ? WHERE id = ? AND ${col} IS NULL`).bind(new Date(t).toISOString(), m.id).run()).meta.changes) continue;
    const first = (m.name || '').trim().split(/\s+/)[0], v = { hi: first ? `Hi ${first},` : 'Hi,', first, company: m.company || m.name || '', when: whenOf(m.start_at, m.tz),
      time: local(m.start_at, m.tz, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }), zoom: M.zoom };
    const subject = fill(M[kind].subject, v), { text, html } = compose(M, fill(M[kind].body, v)), from = M.from.toLowerCase();
    try {
      const r = await env.EMAIL.send({ from: { email: from, name: M.from_name }, to: m.guests.split(', '), ...(M.rsvp ? { replyTo: M.rsvp } : {}), subject, text, html });
      await keep(env, from, M.from_name, m.guests, subject, text, r?.messageId, m.lead_id, m.user_id);
    } catch (e) {
      console.log('meeting email failed', kind, m.id, e.message);
      await env.DB.prepare('UPDATE meetings SET error = ? WHERE id = ?').bind(`${kind === 'reminder' ? 'Reminder' : 'Follow up'} not sent: ${e.message}`.slice(0, 200), m.id).run();
    }
  }
}

// mail to the rsvp address. A calendar answer is noted on its meeting (true); anything else is a normal reply (false)
export async function answer(env, raw) {
  const mail = await PostalMime.parse(raw), part = (mail.attachments || []).find(a => /calendar|\.ics/i.test(`${a.mimeType} ${a.filename}`));
  const ics = part ? (typeof part.content === 'string' ? part.content : new TextDecoder().decode(part.content)).replace(/\r?\n[ \t]/g, '') : '';
  if (!/^METHOD:REPLY/im.test(ics)) return false;
  const uid = ics.match(/^UID:(.*)$/im)?.[1].trim();
  for (const [, params, who] of ics.matchAll(/^ATTENDEE([^\r\n]*?):(mailto:[^\r\n]+)$/gim)) {
    const said = params.match(/PARTSTAT=(ACCEPTED|DECLINED|TENTATIVE)/i)?.[1].toLowerCase();
    // only an address we invited counts: a teammate can answer from another address of theirs
    if (uid && said) await env.DB.prepare("UPDATE meetings SET rsvp = ?1, rsvp_at = ?2 WHERE id = (SELECT max(id) FROM meetings WHERE uid = ?3) AND instr(', ' || guests || ',', ', ' || ?4 || ',') > 0").bind(said, new Date().toISOString(), uid, addr(who)).run();
  }
  return true;
}

// what they answered and what was sent
const statusOf = m => [!m.guests ? 'no prospect email, so no reminder' : m.rsvp ? { accepted: 'they accepted', declined: 'they declined', tentative: 'they said maybe' }[m.rsvp] : m.replied ? 'they replied, see Email' : m.tracked ? 'no calendar answer yet' : '',
  m.followed_at && 'follow up sent', m.reminded_at && 'reminder sent', m.error].filter(Boolean).join(' · ');
// the meeting on a lead's row (plain text), and what a rep can do with it there
export const meetingLine = m => [`Meeting ${whenOf(m.start_at, m.tz)}`, m.canceled_at ? `canceled${m.canceled_by ? ` by ${m.canceled_by}` : ''}` : statusOf(m)].filter(Boolean).join(' · ');
export const meetingTools = m => !m.canceled_at && Date.parse(m.start_at) > Date.now() ? cancelForm({ id: m.id }) : '';

// the meetings set now and the last 90 days, as src/calendar.js draws them. The CRM reads this too (Meetings, src/index.js)
export async function meetings(env, t = Date.now()) {
  const { results } = await env.DB.prepare(`SELECT m.*, l.company, l.name, u.name by_name, ${REPLIED} replied FROM meetings m JOIN leads l ON l.id = m.lead_id LEFT JOIN users u ON u.id = m.user_id
    WHERE ${LIVE} AND m.start_at > ? ORDER BY m.start_at`).bind(new Date(t - 90 * 24 * HOUR).toISOString()).all();
  const ahead = m => Date.parse(m.start_at) > t;
  return results.map(m => { const newer = ahead(m) && results.find(n => n.lead_id === m.lead_id && n.id > m.id);
    return { id: m.id, lead: m.lead_id, at: m.start_at, theirs: whenOf(m.start_at, m.tz), title: m.company || m.name || m.guests || 'No name', who: m.company && m.name || '', guests: m.guests, status: statusOf(m),
      declined: m.rsvp === 'declined', zoom: m.zoom, by: m.by_name, ahead: ahead(m), newer: newer ? whenOf(newer.start_at, newer.tz) : '' }; });
}
// the Meetings view
export const meetingsPage = async env => calendar((await meetings(env)).map(m => ({ ...m, href: `/?tab=booked#lead-${m.lead}` })), { action: '/meet/cancel' });
