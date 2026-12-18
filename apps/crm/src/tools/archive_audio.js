// TOOL archive_audio: copy call recordings that still live only in a desk's bucket into the CRM's own bucket,
// so a recording outlives the desk it was made on. A few per run; playback falls back to the desk until then.
import { GATEWAYS } from '../gateways/index.js';
import { sourceById } from '../projects.js';
import { logEvent } from '../lib/events.js';

export default {
  name: 'archive_audio',
  description: 'Copy recordings from the desk buckets into the CRM bucket.',
  input: { limit: 'most recordings to copy in one run' },
  output: { copied: 'number', missing: 'number' },
  gateways: ['desk', 'files'],

  async run(env, { limit = 15 } = {}) {
    const { results } = await env.DB.prepare('SELECT id, source, audio_src FROM events WHERE audio_src IS NOT NULL AND audio_key IS NULL ORDER BY id LIMIT ?').bind(limit).all();
    let copied = 0, missing = 0;
    for (const e of results) {
      const src = sourceById(e.source);
      const { object } = src ? await GATEWAYS.desk.call(env, { source: src, op: 'audio', key: e.audio_src }) : {};
      // 'missing' = the desk has no such file; kept as a fact so the next run does not ask again
      const key = object ? `audio/${e.source}/${e.audio_src}` : 'missing';
      if (object) { await GATEWAYS.files.call(env, { op: 'put', key, body: object.body, type: object.httpMetadata?.contentType || 'audio/webm' }); copied++; } else missing++;
      await env.DB.prepare('UPDATE events SET audio_key = ? WHERE id = ?').bind(key, e.id).run();
    }
    if (copied || missing) await logEvent(env, 'audio.archived', 'system', { copied, missing });
    return { copied, missing };
  },
};
