// env.AI here. The cloud runs Workers AI models; this install runs:
//   speech to text: Whisper on this computer (whisper.cpp's whisper-cli, with ffmpeg), one channel at a time, answering in the
//                   same shape as Deepgram Nova-3 so the desk code reads it unchanged
//   text:           the AI plan you already have, through its own command line: Claude Code (`claude -p`) by default
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './config.mjs';

const run = (cmd, args, { input, timeout = 600_000, cwd } = {}) => new Promise((ok, no) => {
  const p = spawn(cmd, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = '';
  const t = setTimeout(() => { p.kill('SIGKILL'); no(new Error(`${cmd} took longer than ${timeout / 1000} s`)); }, timeout);
  p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
  p.on('error', e => { clearTimeout(t); no(e.code === 'ENOENT' ? new Error(`${cmd} is not installed (run: node bin/nyyon.mjs doctor)`) : e); });
  p.on('close', code => { clearTimeout(t); code === 0 ? ok(out) : no(new Error(`${cmd} failed: ${(err || out).trim().split('\n').slice(-3).join(' ').slice(0, 400)}`)); });
  p.stdin.end(input ?? '');
});

export const whisperModel = c => c.whisper?.model ? path.resolve(ROOT, c.whisper.model) : path.join(ROOT, 'data/models/ggml-small.en.bin');

async function transcribe(c, { audio, multichannel, language }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nyyon-stt-'));
  try {
    const src = path.join(dir, 'call');
    fs.writeFileSync(src, Buffer.from(await new Response(audio.body ?? audio).arrayBuffer()));
    const channels = [];
    for (const ch of multichannel ? [0, 1] : [null]) {
      const wav = path.join(dir, `ch${ch ?? 'm'}.wav`), out = path.join(dir, `ch${ch ?? 'm'}`);
      await run('ffmpeg', ['-v', 'error', '-y', '-i', src, ...(ch === null ? ['-ac', '1'] : ['-af', `pan=mono|c0=c${ch}`]), '-ar', '16000', wav]);
      // one segment per word (-ml 1 -sow), so the two sides interleave by time
      const lang = language && !/\.en\.bin$/.test(whisperModel(c)) ? language : 'en';
      // word times from the attention alignment (-dtw, needs flash attention off): the plain segment times stretch the first
      // word after a silence back over the whole silence, which would make the two sides overlap where they do not
      const dtw = path.basename(whisperModel(c)).match(/^ggml-(.+?)(?:-q\d.*)?\.bin$/)?.[1].replace(/-/g, '.');
      await run('whisper-cli', ['-m', whisperModel(c), '-f', wav, '-l', lang, '-ml', '1', '-sow', '-ojf', '-of', out, '-np', ...(dtw ? ['-nfa', '-dtw', dtw] : [])]);
      const segs = JSON.parse(fs.readFileSync(out + '.json', 'utf8')).transcription || [];
      // Whisper makes up words in a long silence ("Thank you." after the other side hung up), so a word that starts well inside
      // half a second or more of near silence on this side goes. A silence still open at the end runs to the end of the call.
      const q = [...(await run('ffmpeg', ['-v', 'error', '-i', wav, '-af', 'silencedetect=n=-45dB:d=0.5,ametadata=mode=print:file=-', '-f', 'null', '-'])).matchAll(/silence_(start|end)=([\d.]+)/g)];
      const quiet = q.flatMap((m, i) => m[1] === 'start' ? [[+m[2], q[i + 1]?.[1] === 'end' ? +q[i + 1][2] : Infinity]] : []);
      const words = segs.map(s => {
        const end = s.offsets.to / 1000, t0 = s.tokens?.find(t => t.t_dtw >= 0)?.t_dtw;
        // the DTW time wins: the segment times can be seconds off at the start of a side (a "Yes" at 5.8 s ending at 2.2 s)
        // ponytail: without DTW times, a word longer than 1.5 s is a silence glued on; keep its last half second
        const start = t0 != null ? t0 / 100 : end - s.offsets.from / 1000 > 1.5 ? end - 0.5 : s.offsets.from / 1000;
        return { t: s.text.trim(), start, end };
      }).filter(w => w.t && !/^\[.*\]$/.test(w.t) && !quiet.some(([a, b]) => w.start > a + 0.3 && w.start < b - 0.3));
      // a word lasts until the next one starts or this side goes quiet (at most 0.8 s), so the two sides' words overlap only
      // where both talk: the desk's echo filter drops mic words that overlap the other side's
      words.forEach((w, i) => { w.end = Math.max(w.start + 0.15, Math.min(w.start + 0.8, words[i + 1]?.start ?? Infinity, quiet.find(([a]) => a > w.start)?.[0] ?? Infinity)); });
      const dg = words.map(w => ({ word: w.t.toLowerCase().replace(/[^\p{L}\p{N}']/gu, ''), punctuated_word: w.t, start: w.start, end: w.end, speaker: 0, confidence: 1 }));
      channels.push({ alternatives: [{ transcript: dg.map(w => w.punctuated_word).join(' '), words: dg }] });
    }
    return { results: { channels } };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// a chat request ({ messages }) or a prompt, answered by the user's own AI plan; the answer comes back as { response }
async function think(c, input) {
  const msgs = input.messages || [{ role: 'user', content: input.prompt || '' }];
  const system = msgs.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const rest = msgs.filter(m => m.role !== 'system'), prompt = rest.length === 1 ? rest[0].content : rest.map(m => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`).join('\n\n');
  const brain = c.brain || {};
  // an empty folder, no tools, no saved session: a plain question and answer on the user's own subscription
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'nyyon-ai-'));
  try {
    const out = await run(brain.command || 'claude', ['-p', '--output-format', 'json', '--tools', '', '--no-session-persistence', '--strict-mcp-config',
      ...(brain.model ? ['--model', brain.model] : []), ...(system ? ['--system-prompt', system] : [])], { input: prompt, timeout: 120_000, cwd });
    const j = JSON.parse(out);
    if (j.is_error) throw new Error(String(j.result || 'the model refused'));
    return { response: j.result || '', usage: { prompt_tokens: j.usage?.input_tokens, completion_tokens: j.usage?.output_tokens } };
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
}

export const ai = c => ({
  async run(model, input = {}) { return input.audio ? transcribe(c, input) : think(c, input); },
});
