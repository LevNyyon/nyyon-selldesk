// GATEWAY files: the CRM's own R2 bucket (archived call audio under audio/, dev desk screenshots under dev/).
// No reasoning: put, get, nothing else.
export default {
  slug: 'files',
  service: 'R2 bucket nyyon-crm-files',
  description: 'op: put | get.',
  modes: ['live'],
  input: { op: 'put | get', key: 'string', body: 'bytes or stream (put)', type: 'content type (put)', range: 'Headers with Range (get)' },
  output: { ok: 'bool', object: 'the R2 object (get)' },
  configFields: [],

  async call(env, { op, key, body, type, range } = {}) {
    if (!env.FILES) return { error: 'no FILES binding' };
    if (op === 'put') { await env.FILES.put(key, body, { httpMetadata: { contentType: type || 'application/octet-stream' } }); return { ok: true, key }; }
    if (op === 'get') return { object: await env.FILES.get(key, range ? { range } : undefined) };
    return { error: `unknown op ${op}` };
  },
};
