// Loaded with `node --import ./host/hooks.mjs`: lets the Workers code load in Node unchanged.
//   'cloudflare:workers'  -> host/workers.mjs
//   any .json import       -> a module (Workers bundles JSON without an import attribute)
//   desk.config.json       -> this desk's own config (NYYON_DESK_CONFIG), so one copy of the desk code serves every desk
//   the CRM's projects.js  -> the desks of this install (NYYON_PROJECTS), instead of the cloud list
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';

const WORKERS = new URL('./workers.mjs', import.meta.url).href;
const PROJECTS = src => `export const PROJECTS = ${src};
export const SOURCES = Object.entries(PROJECTS).flatMap(([project, p]) => p.sources.map(s => ({ ...s, project })));
export const sourceById = id => SOURCES.find(s => s.id === String(id || '').split('/')[0]);
export const projectName = k => PROJECTS[k]?.name || k;`;

registerHooks({
  resolve(spec, context, next) {
    if (spec === 'cloudflare:workers') return { url: WORKERS, shortCircuit: true };
    if (spec.endsWith('desk.config.json') && process.env.NYYON_DESK_CONFIG) return { url: pathToFileURL(process.env.NYYON_DESK_CONFIG).href, shortCircuit: true };
    return next(spec, context);
  },
  load(url, context, next) {
    if (url.endsWith('/apps/crm/src/projects.js') && process.env.NYYON_PROJECTS) return { format: 'module', source: PROJECTS(process.env.NYYON_PROJECTS), shortCircuit: true };
    if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true };
    return next(url, context);
  },
});
