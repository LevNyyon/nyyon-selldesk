// Workflows: an ordered list of tools from the shared pool, nothing else. No rules, no branching: rules live in the
// knowledge notes the tools read. The runner hands every step the same input and collects each step's result.
import { runTool } from '../tools/index.js';

export const WORKFLOWS = {
  sync: { name: 'Sync', goal: 'every desk pulled, every recording copied into the CRM, every new transcript read, a quiet source noticed', steps: ['sync_desks', 'archive_audio', 'read_calls', 'check_sources'] },
};

export async function runWorkflow(env, key, input = {}) {
  const out = {};
  for (const step of WORKFLOWS[key].steps) out[step] = await runTool(env, step, input);
  return out;
}
