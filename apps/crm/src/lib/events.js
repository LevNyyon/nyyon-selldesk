// The activity bus. Every meaningful change calls logEvent; the System page reads it back.
// A failed log never breaks the change it describes.
export const logEvent = (env, kind, actor, payload = {}) => env.DB.prepare('INSERT INTO activity (at, kind, actor, payload) VALUES (?, ?, ?, ?)')
  .bind(new Date().toISOString(), kind, actor || 'system', JSON.stringify(payload).slice(0, 4000)).run().catch(e => console.log('activity failed', kind, e.message));
