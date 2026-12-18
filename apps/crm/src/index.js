// Nyyon CRM: the host. It does three things and no product logic: decide who is asking (lib/auth.js), hand the request
// to the modules in src/modules/registry.js, and run the sync workflow on the cron. Everything a person sees is a module.
import { MODULES } from './modules/registry.js';
import { isService, sessionUser, loginRoutes, loginPage, admins } from './lib/auth.js';
import { shell, go, esc } from './lib/ui.js';
import { runWorkflow } from './workflows/index.js';
import { GATEWAYS } from './gateways/index.js';
import { logEvent } from './lib/events.js';

const NAV = MODULES.filter(m => m.nav).map(m => ({ ...m.nav, key: m.slug }));

// what every module gets (the whole contract a module depends on, besides env.DB and env.FILES):
//   url, path, method, me { email, admin }, service (true on /api), page(opts) -> Response,
//   notify(subject, mail) -> emails the admins, base (the public URL)
const context = (req, env, url, me, service = false) => ({
  url, path: url.pathname, method: req.method, me, service, base: env.BASE_URL,
  page: opts => shell({ me, nav: NAV, ...opts }),
  notify: async (subject, mail) => { for (const to of admins(env)) await GATEWAYS.mailer.call(env, { to, subject, ...mail }); },
});

export default {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname;
    if (path === '/health') return Response.json({ ok: true });

    // machines: the dev agent and the pushers, with the key
    if (path.startsWith('/api/')) {
      if (!await isService(req, env)) return Response.json({ error: 'unauthorized' }, { status: 401 });
      const ctx = context(req, env, url, { email: 'agent', admin: true }, true);
      try {
        for (const m of MODULES) { const r = m.api && await m.api(req, env, ctx); if (r) return r; }
      } catch (e) { console.log('api failed', path, e.stack || e.message); return Response.json({ error: e.message }, { status: 500 }); }
      return Response.json({ error: 'not found' }, { status: 404 });
    }

    // people: a password or an email link, then a session. me.admin = an owner (ADMIN_EMAILS)
    const login = await loginRoutes(req, env, url);
    if (login) return login;
    const me = await sessionUser(req, env);
    if (!me) return path === '/' ? loginPage() : go('/');
    const ctx = context(req, env, url, me);
    for (const m of MODULES) {
      // one module failing shows its error and leaves every other page working
      try { const r = await m.handle(req, env, { ...ctx, page: opts => ctx.page({ active: m.slug, ...opts }) }); if (r) return r; }
      catch (e) {
        console.log('module failed', m.slug, e.stack || e.message);
        await logEvent(env, 'error', m.slug, { path, error: e.message });
        return ctx.page({ title: 'Something broke', active: m.slug, status: 500, body: `<h1>This page hit an error</h1><p class="muted">The rest of the CRM still works. The error is in the activity log.</p><p class="note bad">${esc(m.name)}: ${esc(e.message)}</p>` });
      }
    }
    return go('/');
  },

  async scheduled(event, env, ectx) {
    ectx.waitUntil(runWorkflow(env, 'sync'));
  },
};
