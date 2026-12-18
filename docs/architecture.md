# How it is built

The desk and CRM code in `apps/` is the same Cloudflare Workers code as the hosted desks: `apps/desk` is a copy of the desk
template, `apps/crm` a copy of the Nyyon CRM. `host/` runs that code on this computer by standing in for each Cloudflare
service:

| Cloudflare | Here | File |
|---|---|---|
| Worker | one Node process per app (`host/serve.mjs desk <id>` or `crm`), started by `bin/nyyon.mjs start` | `host/serve.mjs` |
| D1 | a SQLite file per app (node:sqlite) | `host/cf.mjs` |
| R2 | a folder (`data/.../files`) | `host/cf.mjs` |
| Workers AI, Nova-3 | Whisper (`whisper-cli` + `ffmpeg`), one channel at a time, answering in Nova-3's shape | `host/ai.mjs` |
| Workers AI, text | the person's own `claude -p` (no tools, an empty folder, model in `nyyon.json` brain) | `host/ai.mjs` |
| Email Sending / Routing | SMTP send and an IMAP check every minute of their mailbox (only mail from leads, meeting guests or replies to the desk's mail) | `host/mail.mjs` |
| sms-gateway service | httpSMS with their own key | `host/sms.mjs` |
| CRM to desk service binding | an HTTP call to the desk's port with a local key | `host/serve.mjs` |
| `cloudflare:workers`, JSON imports, the CRM's project list | module hooks | `host/hooks.mjs` |
| cron | a timer per process: desks every minute, the CRM every 5 minutes | `host/serve.mjs` |

The rest of `host/`:

| File | Does |
|---|---|
| `setup.mjs` | Making and changing an install: settings, logins, desk settings, mail and texts, lead import, the model download, the macOS service, Claude Code's state. The CLI and the onboarding pages both use it. |
| `onboard.mjs`, `onboard.html` | `/setup` (before `nyyon.json` exists, served by `nyyon onboard`) and `/welcome` (the next steps, served on the CRM's port). Only from this computer: a loopback address, a localhost Host, and an `x-nyyon` header on changes. |
| `mcp.mjs` | The MCP server for their agent (`today`, `find_leads`, `lead`, `calls`, `pipeline`). Read only. |
| `config.mjs` | `nyyon.json`, `data/`, ports and URLs, the CRM's project list, schema and migrations. |

`bin/nyyon.mjs start` runs one process per app and restarts it if it stops. When `nyyon.json` changes (email, texts, a desk,
phones) it restarts all of them.

Settings: `nyyon.json` (owner, ports, desks, mail, texts, keys; mode 600). Data: `data/` (`crm/`, `desks/<id>/` with
`desk.db`, `files/`, `desk.config.json`, `inbox.json`), `data/logs/`, `data/models/`. Both are gitignored.
Ports: CRM 4400, desks 4401 and up.

## The copies in apps/

They differ from their originals only in: neutral CRM note defaults (`apps/crm/src/lib/knowledge.js`), three on-screen texts
(`apps/desk/src/support.js`, the `apps/crm/src/auth.js` placeholders, the knowledge.js help) and a clean
`apps/desk/desk.config.json`. Keep it that way: put local behavior in `host/`, so a newer copy of the apps can drop in.

## Not here

- The desk's Support view collects requests, but nothing builds them in this version.
- The CRM's Requests board and Gmail pull are for the hosted setup and do nothing here.
- The text AI runs on Claude Code. ChatGPT (Codex) is not wired yet.
