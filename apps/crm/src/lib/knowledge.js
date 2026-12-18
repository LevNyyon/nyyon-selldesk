// Knowledge: the rules and constants people may change without a deploy. Each note is JSON, seeded here on first read
// and edited on the System page. A note that stops parsing falls back to its default, so a bad edit cannot break a page.
import { parse } from './util.js';

export const NOTES = {
  // What the desks' outcome keys are called.
  statuses: {
    title: 'Status names', help: 'What each desk outcome is called here.',
    value: { booked: 'Call booked', callback: 'Call back', interested: 'Interested', emailed: 'Sent email', later: 'Not now', voicemail: 'Left voicemail', no_answer: 'No answer', not_interested: 'Not interested', wrong_contact: 'Wrong contact' },
  },
  // A lead's stage. Rules run top to bottom, the first one that fits wins. status = desk outcomes; replied = they wrote or
  // messaged us; touched = anything happened at all. col = the column order on the Pipeline page. The rule with no
  // condition is the fallback and must stay last. desk = the outcome a hand move to this stage also writes on the lead's
  // desk (closing here closes it there; no other stage reaches a desk).
  // Disqualified is a stage only a person sets: its condition is a desk outcome no desk has, so no rule
  // ever puts a lead there, and it writes nothing to a desk.
  stages: {
    title: 'Stages', help: 'Top to bottom, first match wins. status = desk outcomes, replied = they answered us, touched = anything happened. col = column order on Pipeline. Keep the rule without a condition last. A stage set by hand on a lead wins over these rules. desk = moving a lead to this stage by hand also marks it with that outcome on its desk (only Closed lost does). Qualified, Pilot, Proposal sent, Negotiation, Closed won and Disqualified are set by hand only: no desk has those outcomes.',
    // The sales path ("standard sales lingo from the cold call to closed won"): New lead, Contacted,
    // Connected, Discovery booked come from the desks; Qualified (the discovery call showed a real need and a buyer),
    // Pilot (we build it, they try it free), Proposal sent, Negotiation and Closed won are set by hand on the lead.
    value: [
      { key: 'won', label: 'Closed won', tone: 'good', col: 9, status: ['won'] },
      { key: 'negotiation', label: 'Negotiation', tone: 'warm', col: 8, status: ['negotiation'] },
      { key: 'proposal', label: 'Proposal sent', tone: 'warm', col: 7, status: ['proposal'] },
      { key: 'pilot', label: 'Pilot', tone: 'warm', col: 6, status: ['pilot'] },
      { key: 'qualified', label: 'Qualified', tone: 'warm', col: 5, status: ['qualified'] },
      { key: 'booked', label: 'Discovery booked', tone: 'good', col: 4, status: ['booked'] },
      { key: 'closed', label: 'Closed lost', col: 11, status: ['not_interested', 'wrong_contact'], desk: 'not_interested' },
      { key: 'disqualified', label: 'Disqualified', col: 12, status: ['disqualified'] },
      { key: 'later', label: 'Nurture', col: 10, status: ['later'] },
      { key: 'talking', label: 'Connected', tone: 'warm', col: 3, status: ['interested', 'callback'], replied: true },
      { key: 'contacted', label: 'Contacted', col: 2, status: ['emailed', 'voicemail', 'no_answer'], touched: true },
      { key: 'new', label: 'New lead', col: 1 },
    ],
  },
  // Who on our side is who. Whoever a desk or a mailbox names on a call, a mark or an email we sent is an agent, under that
  // name. This note only folds the different spellings of one person into one name.
  agents: {
    title: 'Agents', help: 'Only for a person who is written in more than one way: the name to show, then the other spellings (a desk user name, a mailbox name). Everyone else shows under the name their desk gives them.',
    value: {},
  },
  // What the Stats page counts. A desk keeps no outcome on a call, so a call takes the mark its caller made right after it.
  stats: {
    title: 'Stats rules', help: 'connected: a call counts as connected when the mark made right after it (within mark_within_minutes, before the next call to that lead) is one of these. interested and booked: the marks that move a lead down the funnel, a desk outcome or a stage set by hand here. timezone: whose days Today and By day are.',
    value: { connected: ['booked', 'callback', 'interested', 'emailed', 'later', 'not_interested'], interested: ['interested', 'callback', 'talking'], booked: ['booked'], mark_within_minutes: 120, timezone: 'America/New_York' },
  },
  // How long each source may stay silent before the admins get an email (tools/check_sources.js). Hours.
  watch: {
    title: 'Watch', help: 'silent_hours: how many hours a source may go without checking in before you get an email (one a day at most). Desks check in every 5 minutes. Add "gmail:you@yourcompany.com": 30 once the Gmail pull runs on a schedule. call-reader is the model that reads call transcripts: it checks in whenever it read a call or had none waiting.',
    value: { silent_hours: { 'call-reader': 6 } },
  },
  // How pushed and unmatched mail is filed.
  ingest: {
    title: 'Filing rules', help: 'internal_domains: our own addresses, never a lead. free_domains: mail providers, never matched by domain. auto_senders / auto_subjects: bounces and auto replies, kept but never counted as a reply.',
    value: {
      internal_domains: [],
      free_domains: ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'aol.com', 'icloud.com', 'me.com', 'msn.com', 'live.com', 'comcast.net', 'verizon.net', 'att.net', 'protonmail.com'],
      auto_senders: ['mailer-daemon', 'postmaster', 'no-reply', 'noreply', 'donotreply', 'do-not-reply'],
      auto_subjects: ['undeliverable', 'delivery status notification', 'automatic reply', 'auto-reply', 'autoreply', 'out of office', 'out of the office', 'ooo re:', 'has been received', 'address not found', 'delivery failure', 'returned mail'],
    },
  },
  // What a model is asked about a call's transcript (tools/read_calls.js). The steps run in order and each one counts
  // only when the one before it does. Whether a meeting was booked is never asked here: that stays the desk's mark.
  call_read: {
    title: 'Call reading', help: 'A model reads every call transcript once and answers the steps in order; a step counts only when the one before it does. label = what the tick is called, ask = what counts as a yes, brief = what the model is told first. model and params = the Workers AI model and its settings. per_run = calls read every 5 minutes. A read that fails is tried again after retry_hours, tries times at most. on: false stops the reading. A change applies to calls read from then on: calls already read keep their ticks.',
    value: {
      on: true, model: '@cf/google/gemma-4-26b-a4b-it', params: { max_tokens: 300, temperature: 0, chat_template_kwargs: { enable_thinking: false } },
      per_run: 10, retry_hours: 6, tries: 5, max_chars: 24000,
      brief: 'You read the transcript of one cold call that our sales caller made to a business, and answer a few yes or no questions about it, in order.\n\nThe transcript is automatic and rough. It mostly holds our caller\'s own words (often marked Speaker 1); the other side is missing or shows only as a few stray words. Work out what the other side said from how our caller responds. Judge the sales call alone: leave out anything that is not part of it, such as our caller talking with someone in the room after the call ended.\n\nSay yes only when the transcript supports it. When it does not show it, the answer is no. Each question builds on the one before it: after the first no, every later answer is no too. Do not judge whether a meeting was booked: that is tracked somewhere else.',
      steps: [
        { key: 'live', label: 'Live person', ask: 'A live person on the other side answered and talked with our caller. A voicemail, an answering machine, a phone menu, an automatic assistant, silence, or our caller talking with no sign of an answer is a no.' },
        { key: 'decision_maker', label: 'Decision maker', ask: 'That person decides about buying a service like this for the business, and the transcript shows it: they say so, or our caller asks for the owner or a manager and they say that is them, or they are the person named as the lead when the lead is one person (a short form of the name counts). A receptionist, an assistant, or anyone who passes our caller on, takes a message or says someone else handles it is a no. Being friendly, giving a name or giving an email address does not show it. No sign of who they are is a no.' },
        { key: 'understand', label: 'Wanted to understand', ask: 'The decision maker wanted to understand the offer: asked what it is, how it works, who we are or what it costs, or let our caller explain it and took part. Turning the call down before the offer was explained is a no.' },
        { key: 'more', label: 'Wanted to hear more', ask: 'The decision maker wanted to hear more: asked for or agreed to a next step, such as details by email, a demo, a meeting or another call about it. A polite way of ending the call is a no.' },
      ],
    },
  },
};

export async function note(env, slug) {
  const d = NOTES[slug];
  if (!d) throw new Error(`no such note: ${slug}`);
  const row = await env.DB.prepare('SELECT body, updated_by FROM knowledge WHERE slug = ?').bind(slug).first();
  if (!row) await env.DB.prepare('INSERT OR IGNORE INTO knowledge (slug, body, updated_at, updated_by) VALUES (?, ?, ?, ?)').bind(slug, JSON.stringify(d.value, null, 2), new Date().toISOString(), 'seed').run();
  if (!row || row.updated_by === 'seed') return d.value; // until a person edits a note, the default here is the note
  const v = parse(row.body, null);
  return v && typeof v === typeof d.value && Array.isArray(v) === Array.isArray(d.value) ? v : d.value;
}

// the stage of a lead as a SQL CASE over the leads table (alias a), built from the stages note. Keys are checked: this is SQL.
// A stage a person set by hand (leads.stage_set) wins for as long as it is still one of the stages; hand = false gives
// the stage worked out from the desk alone.
export function stageSql(stages, a = 'l', hand = true) {
  const ok = s => /^[a-z0-9_]+$/.test(s || ''), rules = stages.filter(s => ok(s.key));
  const cond = s => [s.status?.filter(ok).length ? `${a}.status IN (${s.status.filter(ok).map(x => `'${x}'`).join(',')})` : '', s.replied ? `${a}.n_in > 0` : '', s.touched ? `${a}.n_events > 0` : ''].filter(Boolean).join(' OR ');
  const whens = rules.filter(cond).map(s => `WHEN ${cond(s)} THEN '${s.key}'`).join(' ');
  const fallback = rules.find(s => !cond(s))?.key || 'new';
  const set = hand && rules.length ? `WHEN ${a}.stage_set IN (${rules.map(s => `'${s.key}'`).join(',')}) THEN ${a}.stage_set ` : '';
  return set || whens ? `CASE ${set}${whens} ELSE '${fallback}' END` : `'${fallback}'`;
}

// Who on our side did an event, as SQL over the events table (alias a): the name the desk or the mailbox gave, with the
// spellings in the agents note folded into one name. Names are checked: this is SQL.
const NAME = /^[\p{L}\p{N} .@_-]{1,60}$/u;
export function agentSql(agents, a = 'e') {
  const whens = Object.entries(agents && typeof agents === 'object' ? agents : {}).filter(([name]) => NAME.test(name))
    .map(([name, alt]) => `WHEN ${a}.actor COLLATE NOCASE IN (${[...(Array.isArray(alt) ? alt : []).filter(s => typeof s === 'string' && NAME.test(s)), name].map(s => `'${s}'`).join(',')}) THEN '${name}'`).join(' ');
  return whens ? `CASE ${whens} ELSE ${a}.actor END` : `${a}.actor`;
}

// The agent filter every page shares (?a=<name>): who there is, with how many leads each worked (inside a project when one
// is given), and the condition that keeps only the leads that agent worked, for a query over leads l.
// ponytail: reads our whole side of events for the chips on every page view; index events (actor) when a page feels it
export async function agentFilter(env, url, project = '') {
  const agents = await note(env, 'agents'), AGENT = agentSql(agents), ours = "e.dir IS NOT 'in' AND e.actor IS NOT NULL", agent = (url.searchParams.get('a') || '').slice(0, 60);
  const people = (await env.DB.prepare(`SELECT ${AGENT} name, count(DISTINCT e.lead_id) n FROM events e WHERE ${ours}${project ? ' AND e.project = ?' : ''} GROUP BY 1 ORDER BY 2 DESC`).bind(...(project ? [project] : [])).all()).results;
  return { agent, agents, AGENT, people, where: agent ? ` AND EXISTS (SELECT 1 FROM events e WHERE e.lead_id = l.id AND ${ours} AND ${AGENT} = ?)` : '', args: agent ? [agent] : [] };
}
