<p align="center">
  <a href="https://nyyon.com/selldesk/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/brand/selldesk-wordmark-white.png">
      <img src="docs/brand/selldesk-wordmark.png" alt="Nyyon Selldesk" width="320">
    </picture>
  </a>
</p>

<p align="center"><strong>Your sales desk and CRM, on your own computer, on the Claude plan you already have.</strong></p>

<p align="center">
A lead list with Zoom Phone calls, a call recorder, transcripts made on your own computer, email from your own mailbox, meetings and a CRM that reads every call.
Nothing to host and no monthly bill. Calls never leave your machine.
</p>

<p align="center">
  <a href="https://nyyon.com/selldesk/"><img alt="Website" src="https://img.shields.io/badge/site-selldesk-0A0A0A"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-0A0A0A"></a>
  <img alt="macOS and Windows" src="https://img.shields.io/badge/runs%20on-macOS%20%C2%B7%20Windows-78716C">
  <img alt="Node 22.15+" src="https://img.shields.io/badge/node-22.15%2B-78716C?logo=nodedotjs&logoColor=white">
  <img alt="AI: your Claude plan" src="https://img.shields.io/badge/AI-your%20Claude%20plan-78716C">
</p>

## What you get

- **Desk**: your lead list with outcome tabs (Due, Call booked, Call back, Interested, ...), next touch dates, notes, an Urgent
  list, and filters by state, city and category. A phone and a laptop show the same desk.
- **Calls**: **Zoom call** on every lead opens Zoom Phone on that number, and tapping the number on a phone dials it.
- **Recording**: a small recorder window on the laptop records your mic and the call's other side on separate channels. The
  transcript then says who spoke (your name or "Them"). If the recorder is off or only hears you, a red bar on the desk says so.
- **Transcripts**: made on this computer by Whisper. Calls never leave your machine.
- **Email**: send from the lead's row with your own templates, from your own mailbox. Replies from leads show up in the desk's
  Mailbox.
- **Meetings**: Schedule meeting sends a calendar invite with your Zoom link, a reminder an hour before, and a follow up when
  nobody answered. Cancel takes it off everyone's calendar.
- **Texts** (optional): send texts and schedule them from your own Android phone's number through httpSMS.
- **CRM**: every conversation across your desks in one place (calls, recordings, emails, marks), a pipeline board, stats, a
  meetings calendar, and an AI reading of every call: did a live person answer, was it the decision maker, did they want
  more.
- **Your AI agent**: Claude Code or Claude desktop can read your desks ("what needs me today?", "how did Sam's calls go this
  week?", "what did the Bright Smile lead say about pricing?").

![The desk: a lead after a call, with the recording, the transcript and the outcome](docs/img/desk.png)

## Install

**Mac**, in Terminal:

```bash
git clone https://github.com/LevNyyon/nyyon-selldesk
cd nyyon-selldesk
./install.sh
```

**Windows**, in PowerShell:

```powershell
irm https://nyyon.com/selldesk/install.ps1 | iex
```

It installs what is missing (Mac: Homebrew, Node, ffmpeg, Whisper, Claude Code. Windows: Git, Node, ffmpeg, Whisper, Claude
Code, through winget, and the desk into a `nyyon-selldesk` folder in your user folder) and asks you to log in to your Claude
plan. Then
your browser opens the setup page: your name, email, a password, your company and your first desk. One click makes your CRM
and that desk and keeps them running in the background, also after a restart.

The next page, **http://localhost:4400/welcome**, walks you through the rest, each with a check mark when it is done:

1. **Add your leads**: upload a CSV or JSON file, see how its columns are read, add them.
2. **Connect your email**: your address and an app password (Gmail: myaccount.google.com/apppasswords). It sends you a test
   email first.
3. **Call with Zoom Phone**: install Zoom and sign in; every lead has a Zoom call button.
4. **Record your calls**: open the desk in Chrome, click Call recorder, share the entire screen with system audio.
5. **Your AI**: Claude reads every call; one click lets you ask Claude about your desks too.
6. Optional: **texts** from your Android phone, **teammates**.

Or open this folder in Claude Code (or Codex) and say "set me up": it follows `onboarding/` step by step with you.

**What you need:** a Mac or a Windows PC (Linux runs it without the installer and the background service: Node 22.15+, ffmpeg, whisper.cpp,
Claude Code, then `npm install && node bin/nyyon.mjs onboard`), Chrome for the recorder, and a Claude plan. Optional: a
Gmail or Google Workspace mailbox, Zoom Phone, an Android phone with [httpSMS](https://httpsms.com).

## Every day

1. **Leads**: `node bin/nyyon.mjs import <desk> leads.csv` guesses the columns (name, company, phone, email, city, state,
   category, website). Add `--dry` to only see the mapping.
2. **Record**: on the laptop, click **Call recorder** on the desk. When Chrome asks what to share, pick **Entire screen** and turn
   on **Share system audio** so the other side is recorded too. Keep that window open; it can sit behind the desk.
3. **Call**: click **Zoom call** on a lead (or tap the number on your phone). The call records by itself, and the recording and
   transcript land on the lead.
4. **Mark**: pick the outcome. The lead moves to its tab and comes back on its next touch date.

## Connect more

Everything on the /welcome page also works in Terminal:

| What | Command |
|---|---|
| Your mailbox (send, replies, meeting invites) | `node bin/nyyon.mjs mail` |
| Texts from your Android phone | `node bin/nyyon.mjs texts` |
| A teammate | `node bin/nyyon.mjs users add dana@yourcompany.com --name "Dana Smith"` |
| Another desk (another product or market) | `node bin/nyyon.mjs desk add "Gyms"` |
| Phones on your Wi-Fi (tap to call) | `node bin/nyyon.mjs phones on` |
| Your AI agent (Claude Code) | `claude mcp add --scope user nyyon -- node "$PWD/bin/nyyon.mjs" mcp` |
| A health check | `node bin/nyyon.mjs doctor` |
| Every command | `node bin/nyyon.mjs` |

A settings change restarts everything by itself.

Each desk's own settings (outcome buttons, email templates, meeting texts, consent line, country code) are in
`data/desks/<desk>/desk.config.json`. Edit the file, then restart.

## Where your data is

Everything is in `data/` in this folder: one SQLite database per desk, the CRM's database, call recordings and attachments.
Your settings, including the mailbox app password, are in `nyyon.json`, which only you can read. To back up, copy `data/` and
`nyyon.json`. Nothing is sent anywhere except the email and texts you send, and the call transcripts the CRM gives to your own
Claude plan to read.

## Not here yet

- The desk's Support view collects requests, but nothing builds them on this version.
- The CRM's Requests board and Gmail pull are for a hosted setup and do nothing here.
- The AI runs on Claude Code. ChatGPT (Codex) is not wired yet.

## For developers

How it is built: [docs/architecture.md](docs/architecture.md). For agents: [AGENTS.md](AGENTS.md).
