// Texts here: env.SMS with info() / send() / status(), as the cloud's sms-gateway worker answers them, but with your own
// httpSMS account (an Android phone with the httpSMS app sends the texts from its own number; https://httpsms.com).
async function api(key, path, body) {
  const r = await fetch(`https://api.httpsms.com/v1${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000),
    headers: { 'x-api-key': key, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 401 ? 'httpSMS refused the key' : `httpSMS: ${[j.message, ...Object.values(r.status === 422 && j.data || {}).flat()].filter(Boolean).join(' ') || r.status}`.slice(0, 300));
  return { id: j.data?.id || null, status: j.data?.status || null, reason: j.data?.failure_reason || null };
}

export function texts(c) {
  const s = c.sms;
  if (!s?.httpsms_key || !s.from) return null;
  return {
    info: async () => ({ from: s.from, ready: true }),
    async send({ to, content, ref }) {
      if (!/^\+[1-9]\d{7,14}$/.test(to || '')) throw new Error('that phone number is not complete');
      if (!String(content || '').trim()) throw new Error('the text is empty');
      return api(s.httpsms_key, '/messages/send', { from: s.from, to, content, encrypted: false, ...(ref ? { request_id: ref } : {}) });
    },
    status: id => api(s.httpsms_key, `/messages/${encodeURIComponent(id)}`),
  };
}
