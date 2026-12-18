// TOOL check_sources: the outcome check. A source that failed its last sync, or that has been silent longer than the
// `watch` note allows, gets the admins ONE email a day. A stuck sync is then known the same day, not found by accident.
// The email goes through Cloudflare, so it still arrives when WhatsApp is the thing that is down.
import { GATEWAYS } from '../gateways/index.js';
import { note } from '../lib/knowledge.js';
import { logEvent } from '../lib/events.js';

export default {
  name: 'check_sources',
  description: 'Email the admins once a day when a source is failing or has gone silent.',
  input: {},
  output: { late: 'number', told: 'bool' },
  gateways: ['mailer'],

  async run(env) {
    const { silent_hours = {} } = await note(env, 'watch'), late = [];
    const rows = (await env.DB.prepare('SELECT id, synced_at, error FROM sources').all()).results;
    for (const [id, hours] of Object.entries(silent_hours)) {
      const s = rows.find(r => r.id === id), age = s?.synced_at ? (Date.now() - Date.parse(s.synced_at)) / 36e5 : Infinity;
      if (age > hours) late.push(`${id}: nothing since ${s?.synced_at ? `${s.synced_at.slice(0, 16).replace('T', ' ')} UTC` : 'ever'}`);
    }
    for (const s of rows) if (s.error) late.push(`${s.id}: last sync failed (${String(s.error).slice(0, 200)})`);
    if (!late.length) return { late: 0, told: false };
    const told = await env.DB.prepare("SELECT 1 FROM activity WHERE kind = 'source.silent' AND at > ? LIMIT 1").bind(new Date(Date.now() - 24 * 36e5).toISOString()).first();
    if (told) return { late: late.length, told: false };
    await logEvent(env, 'source.silent', 'system', { late });
    for (const to of (env.ADMIN_EMAILS || '').split(',').map(s => s.trim()).filter(Boolean)) {
      await GATEWAYS.mailer.call(env, { to, subject: `CRM: ${late.length === 1 ? 'a source has' : `${late.length} sources have`} gone quiet`, label: 'Sources', heading: 'New conversations may be missing',
        paras: [late.join('\n'), 'The CRM keeps everything it already has. Open System to see each source.'], button: { label: 'Open System', url: `${env.BASE_URL}/system` }, fine: 'One email a day at most while this lasts. The limits are in the "Watch" rule on the System page.' });
    }
    return { late: late.length, told: true };
  },
};
