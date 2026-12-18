# Your sales desk and CRM, on this computer

You are in the folder of a sales desk and CRM that run on this person's own computer: a lead list with Zoom Phone calls, a
call recorder with transcripts, email from their own mailbox, meetings, texts, and a CRM over all of it. The AI parts run on
their own Claude plan (`claude -p`), transcription on this computer (Whisper).

The person is usually not technical. Do the work yourself: run the commands, read what they print, fix what you can. Hand
them only what needs their own hands: a login, a click in Chrome, typing a password.

**Where to go next: [CONTEXT.md](CONTEXT.md).** It routes each task to its folder. Read that folder's CONTEXT.md and stop
reading once you know enough.

## Rules

- Never ask for a password, an app password or an API key in chat, never type one yourself, never print `nyyon.json`. The
  person types them on the /welcome page (http://localhost:4400/welcome) or in their own terminal (`node bin/nyyon.mjs mail`).
- Never send a login, a password or a desk link to any outside service.
- Ask one question at a time.
- No em dashes or en dashes in anything the person sees.
- Change behavior in `host/` first. Edit `apps/` only for this local build and say so in a comment (see
  [docs/architecture.md](docs/architecture.md)). No new dependencies, no build step.
- `nyyon.json` and `data/` hold their settings and data: never commit them, never delete them.
