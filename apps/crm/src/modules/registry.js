// The module registry: every product area of the CRM, in nav order.
// A module is one file that exports { slug, name, nav?, handle(req, env, ctx), api?(req, env, ctx) }:
//   handle answers a logged in person and returns a Response, or null when the path is not its own;
//   api answers /api/* calls made with the key, same rule;
//   nav { label, href } puts it in the top bar. Every module ships a page.
// ctx is the whole contract with the host (see src/index.js). A module uses the shared tools and gateways, never its
// own, and never fetches a service directly. To move a module to another product: copy its file, give it the same ctx.
// Add a module: write src/modules/<slug>.js and list it here.
import inbox from './inbox.js';
import lead from './lead.js';
import pipeline from './pipeline.js';
import stats from './stats.js';
import recordings from './recordings.js';
import meetings from './meetings.js';
import devdesk from './devdesk.js';
import system from './system.js';

export const MODULES = [inbox, lead, pipeline, meetings, stats, recordings, devdesk, system];
