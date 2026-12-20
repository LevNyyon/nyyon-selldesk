# 02 Make the CRM and the first desk

## Inputs
| What | Ask the person |
|---|---|
| Their name | "What's your name?" |
| Their email, their login | "Which email do you log in with?" |
| Company | "What's your company called?" |
| The first desk | "Who do you call, or what do you sell to them?" Its answer names the desk, like "Dental practices". |
| Zoom meeting link (optional) | "Do you have a Zoom meeting link for invites?" |

One question at a time.

## Process
Either way works:

- **The browser (best for them):** `node bin/nyyon.mjs onboard` opens http://localhost:4400/setup. They fill in the same
  questions and pick their own password there. On a Mac or Windows it then installs the background service and opens
  http://localhost:4400/welcome. Keep the terminal open until it prints that it is set up.
- **Here:** `node bin/nyyon.mjs setup --name "..." --email ... --company "..." --desk "..." [--zoom URL] --yes`. It prints a
  password once and saves it in `data/first-login.txt`. Tell them once, never again. Then `node bin/nyyon.mjs service install`
  (Mac, Windows; elsewhere `node bin/nyyon.mjs start` in a terminal tab).

## Outputs
`nyyon.json` (settings, only they can read it), `data/` (the CRM's and the desk's databases), the transcription model
downloading in the background (about 466 MB, once), the CRM on http://localhost:4400 and the desk on http://localhost:4401.

## Checks
`node bin/nyyon.mjs doctor` shows ✓ on the CRM and the desk answering. They can log in on both. Then
[03-leads](../03-leads/CONTEXT.md).
