# Where to go

| The person wants | Read |
|---|---|
| "Set me up", "install this", a first install | [onboarding/01-check](onboarding/01-check/CONTEXT.md), then each next folder in order |
| To add or import leads | [onboarding/03-leads](onboarding/03-leads/CONTEXT.md) |
| Email, texts, Zoom Phone, the recorder, their AI agent | [onboarding/04-connect](onboarding/04-connect/CONTEXT.md) |
| To check that calls record and land on the lead | [onboarding/05-first-call](onboarding/05-first-call/CONTEXT.md) |
| Another desk, a teammate, phones, backups, updates, something broken | [ops](ops/CONTEXT.md) |
| To change how it works (code) | [docs/architecture.md](docs/architecture.md) |

Not sure where things stand? `node bin/nyyon.mjs doctor` prints a checklist of everything, done or not.

The person's own way through is the browser: `./install.sh` installs what is missing and opens the setup page
(http://localhost:4400/setup), which hands over to the next steps page (http://localhost:4400/welcome). The folders here are
the same steps, for you to run with them.
