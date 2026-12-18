// TOOL read_calls: a model reads the transcript of every call, once, and says how far the call got, in order: a live
// person answered, that person decides, they wanted to understand the offer, they wanted to hear more. Each step counts
// only when the one before it does (interest from a receptionist is nothing), so a call is one number, 0 to 4, with the
// model's one line reason (table call_reads). The questions, the model and the pace are the call_read note.
// Whether a meeting was booked is never asked: that stays what the desk marks.
// A try that fails (no answer from the service, or an answer that cannot be read) is kept with its time, tried again
// after the note's wait and given up after its tries, so one broken call is never asked about on every run.
// A failure of the service itself also ends the run: the rest waits for the next one.
// ponytail: a call is read once; a transcript its desk changes later keeps its first reading
import { GATEWAYS } from '../gateways/index.js';
import { note } from '../lib/knowledge.js';
import { saveSource } from '../lib/store.js';
import { logEvent } from '../lib/events.js';
import { parse, clip } from '../lib/util.js';
import { projectName } from '../projects.js';

// a very long call keeps its start and its end
const cut = (s, max) => s.length <= max ? s : `${s.slice(0, Math.round(max * 0.6))}\n[...]\n${s.slice(-Math.round(max * 0.4))}`;

// what the model is sent for one call: the brief, the questions in order, the form of the answer, then the call
export const ask = (rules, c) => [
  { role: 'system', content: `${rules.brief}\n\nThe questions, in order:\n${rules.steps.map((s, i) => `${i + 1}. "${s.key}": ${s.ask}`).join('\n')}\n\nAnswer with one JSON object and nothing else: {"reason": "one plain sentence in English, 25 words at most: who answered and how far it went", ${rules.steps.map(s => `"${s.key}": true or false`).join(', ')}}` },
  { role: 'user', content: `Project: ${c.project}\nOur caller: ${c.actor || 'not known'}\nThe lead on file: ${[c.company, c.name, c.category].filter(Boolean).join(', ') || 'not known'}\nLength of the call: ${c.seconds ? `${c.seconds} seconds` : 'not known'}\n\nTranscript:\n${cut(String(c.body), +rules.max_chars || 24000)}` },
];

// How far the call got: the yes answers counted from the first question, stopping at the first no, so a yes that comes
// after a no counts for nothing. null = not an answer (no JSON object in it, or a question left out).
const YES = /^(true|yes)$/i, SAID = /^(true|false|yes|no)$/i;
export function stepOf(rules, text) {
  const m = String(text || '').match(/\{[\s\S]*\}/), a = m && parse(m[0], null);
  if (!a || typeof a !== 'object' || rules.steps.some(s => !SAID.test(String(a[s.key])))) return null;
  const no = rules.steps.findIndex(s => !YES.test(String(a[s.key])));
  return { step: no < 0 ? rules.steps.length : no, reason: clip(String(a.reason ?? '').trim(), 300) };
}

export default {
  name: 'read_calls',
  description: 'A model reads the calls that have a transcript and no reading yet, a few per run, and says how far each one got.',
  input: { calls: 'most calls to read in this run (default: per_run in the call_read note)' },
  output: { read: 'number', failed: 'number', open: 'calls still waiting for a reading', error: 'the service failure that ended the run, if one did' },
  gateways: ['llm'],

  async run(env, { calls } = {}) {
    const rules = await note(env, 'call_read'), beat = stats => saveSource(env, { id: 'call-reader', kind: 'reader', stats });
    // The heartbeat check_sources watches (the watch note): a run is a good one when it read a call or had none to read.
    // Turned off is not a failure either.
    if (!rules.on) { await beat({ off: true }); return { read: 0, failed: 0, off: true }; }
    const wait = new Date(Date.now() - (+rules.retry_hours || 6) * 36e5).toISOString();
    // every call with a transcript that has no reading and was not given up on: the ones never tried first, newest first
    // ponytail: looks through every call on each run, as archive_audio does; give events an index on (kind, at) when there are hundreds of thousands
    const open = (await env.DB.prepare(`SELECT e.id, e.project, e.actor, e.seconds, e.body, l.company, l.name, l.category, r.at tried_at FROM events e JOIN leads l ON l.id = e.lead_id LEFT JOIN call_reads r ON r.event_id = e.id
      WHERE e.kind = 'call' AND length(coalesce(e.body, '')) > 0 AND (r.event_id IS NULL OR (r.step IS NULL AND r.tries < ?)) ORDER BY (r.event_id IS NOT NULL), e.at DESC, e.id DESC LIMIT 50`).bind(+rules.tries || 5).all()).results;
    const due = open.filter(c => !c.tried_at || c.tried_at < wait).slice(0, +calls || +rules.per_run || 5);
    let read = 0, failed = 0, tokens_in = 0, tokens_out = 0, error = null;
    for (const c of due) {
      const r = await GATEWAYS.llm.call(env, { model: rules.model, messages: ask(rules, { ...c, project: projectName(c.project) }), params: rules.params }), got = r.error ? null : stepOf(rules, r.text);
      tokens_in += r.usage?.prompt_tokens || 0; tokens_out += r.usage?.completion_tokens || 0;
      await env.DB.prepare(`INSERT INTO call_reads (event_id, step, reason, model, tries, at) VALUES (?1, ?2, ?3, ?4, 1, ?5)
        ON CONFLICT(event_id) DO UPDATE SET step = ?2, reason = ?3, model = ?4, tries = tries + 1, at = ?5`)
        .bind(c.id, got ? got.step : null, got ? got.reason : clip(r.error || `not an answer: ${r.text}`, 300), rules.model, new Date().toISOString()).run();
      if (got) read++; else failed++;
      if (r.error) { error = r.error; break; }
    }
    if (read || !open.length) await beat({ read, failed });
    if (read || failed) await logEvent(env, 'calls.read', 'system', { read, failed, model: rules.model, tokens_in, tokens_out, ...(error ? { error } : {}) });
    return { read, failed, open: open.length - read, ...(error ? { error } : {}) };
  },
};
