// The tool pool, shared by every module and workflow. One job per tool; a tool reaches outside services only through
// GATEWAYS and never calls another tool (order tools in a workflow instead).
// Add a tool: write src/tools/<name>.js from the nyyon-lite template and list it here.
import sync_desks from './sync_desks.js';
import archive_audio from './archive_audio.js';
import ingest from './ingest.js';
import match_contacts from './match_contacts.js';
import check_sources from './check_sources.js';
import set_stage from './set_stage.js';
import read_calls from './read_calls.js';
import read_meetings from './read_meetings.js';
import cancel_meeting from './cancel_meeting.js';

export const TOOLS = { sync_desks, archive_audio, ingest, match_contacts, check_sources, set_stage, read_calls, read_meetings, cancel_meeting };

export async function runTool(env, name, input = {}) {
  const tool = TOOLS[name];
  if (!tool) return { error: `no such tool: ${name}` };
  try { return await tool.run(env, input); } catch (e) { console.log('tool failed', name, e.stack || e.message); return { error: e.message }; }
}
