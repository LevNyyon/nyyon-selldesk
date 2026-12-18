# Everyday

| Task | Do |
|---|---|
| Another desk (another product or market) | `node bin/nyyon.mjs desk add "Freight forwarders"`. Its own leads, port 4402 and up, same logins. |
| A teammate | /welcome, Add a teammate, or `node bin/nyyon.mjs users add dana@company.com --name "Dana Smith"`. The password shows once: they give it to the teammate themselves. |
| Someone leaves | `node bin/nyyon.mjs users remove <email>` (their calls stay) |
| Tap to call from a phone on the same Wi-Fi | `node bin/nyyon.mjs phones on` (prints the addresses), `phones off` to stop |
| A desk's buttons, email templates, meeting texts, country code | Edit `data/desks/<id>/desk.config.json`, then restart |
| Restart | Mac with the service: `node bin/nyyon.mjs service install` again. Otherwise Ctrl+C and `node bin/nyyon.mjs start` |
| Something broken | `node bin/nyyon.mjs doctor`, then the logs in `data/logs/` (`crm.log`, `desk-<id>.log`, `service.log`) |
| Backup | Copy `data/` and `nyyon.json` somewhere safe |
| Update this folder | `git pull`, `npm install`, restart. Their data is untouched. |
