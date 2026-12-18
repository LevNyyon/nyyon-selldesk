// GATEWAY llm: Cloudflare Workers AI (the AI binding), on our own account: the one place a model is called.
// No reasoning here: it hands the messages over as they are and returns the text that came back. Which model, what it
// is asked and what its answer means are the business of the tool that calls it and of that tool's note.
const WAIT = 30000; // a model that never answers must not hold up the sync

export default {
  slug: 'llm',
  service: 'Cloudflare Workers AI',
  description: 'Runs one chat request on a Workers AI model and returns its text.',
  modes: ['live'],
  input: { model: 'a Workers AI model id', messages: '[{ role, content }]', params: 'the model settings, passed on as they are (max_tokens, temperature, ...)' },
  output: { text: 'what the model answered', usage: '{ prompt_tokens, completion_tokens } when the model reports it', error: 'why there is no answer' },
  configFields: [],

  async call(env, { model, messages, params = {} } = {}) {
    if (!env.AI) return { error: 'no AI binding' };
    let timer;
    try {
      const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no answer from the model in ${WAIT / 1000} seconds`)), WAIT); });
      const run = env.AI.run(model, { ...params, messages });
      run.catch(() => {}); // an answer that fails after we stopped waiting has nobody left to tell
      const out = await Promise.race([run, late]);
      // the older models answer { response }, the newer ones in the chat completions shape { choices: [{ message }] }
      const said = out?.response ?? out?.choices?.[0]?.message?.content ?? '';
      return { text: typeof said === 'string' ? said : JSON.stringify(said), usage: out?.usage || null };
    } catch (e) { return { error: e.message || String(e) }; } finally { clearTimeout(timer); }
  },
};
