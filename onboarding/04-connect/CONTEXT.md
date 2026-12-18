# 04 Connect email, Zoom Phone, the recorder, their AI

Each part is optional and can be done in any order. The /welcome page (http://localhost:4400/welcome) has every one as a
step with its status.

## Inputs
| What | From |
|---|---|
| Mailbox and its app password | The person types it themselves: /welcome, Connect your email, or `node bin/nyyon.mjs mail` in their own terminal. Gmail: https://myaccount.google.com/apppasswords (2-Step Verification must be on). |
| Zoom Phone | The Zoom app, signed in to an account with Zoom Phone (https://zoom.us/download) |
| httpSMS key and the phone's number | The person types them: /welcome, Texts, or `node bin/nyyon.mjs texts` |

## Process
1. **Email.** Saving sends a test email to the address first; nothing is saved if the mail server refuses. The desk then
   sends from that mailbox and checks it every minute for mail from leads, meeting guests and replies.
2. **Zoom Phone.** Nothing to set: every lead has a Zoom call button (`zoomphonecall://`). Check `/Applications/zoom.us.app`.
3. **Recorder.** On the laptop, in Chrome: the desk, Call recorder, share **Entire screen** with **Share system audio** on,
   allow the mic. The window stays open behind the desk.
4. **Their AI.** /welcome, Your AI, Connect to Claude Code. Or: `claude mcp add --scope user nyyon -- node "$PWD/bin/nyyon.mjs" mcp`.
   Their Claude then answers "what needs me today?" from the desks (read only).
5. **Texts.** An Android phone with httpSMS. Saving turns on the Text button and the Texts view.

A settings change restarts the install by itself (a few seconds).

## Outputs
`nyyon.json` mail and sms, every desk's `data/desks/<id>/desk.config.json` email and sms switched on.

## Checks
`node bin/nyyon.mjs doctor` shows ✓ on what they connected. Then [05-first-call](../05-first-call/CONTEXT.md).
