# 01 Check this computer

## Inputs
| What | Where |
|---|---|
| What is installed | `node bin/nyyon.mjs doctor` |

## Process
1. Run `node bin/nyyon.mjs doctor`.
2. For each ✗, install it: on a Mac, `./install.sh` installs everything at once (Homebrew, Node, ffmpeg, whisper-cpp, Claude
   Code, `npm install`) and then opens the setup page. Or one at a time: `brew install node ffmpeg whisper-cpp`, `npm install`,
   `curl -fsSL https://claude.ai/install.sh | bash`. On Windows, `irm https://nyyon.com/selldesk/install.ps1 | iex` in PowerShell does the same with winget
   (Git, Node, ffmpeg, Claude Code) and whisper.cpp's Windows build.
3. Claude Code must be logged in (it reads the calls). If doctor says it is not, ask the person to type `claude` in their
   terminal and log in. You cannot do that for them.

## Outputs
Node 22.15 or newer, ffmpeg, whisper-cli, Claude Code logged in, `node_modules/`.

## Checks
Doctor shows ✓ on Node, ffmpeg, whisper-cli and Claude Code. Then go to [02-install](../02-install/CONTEXT.md).
