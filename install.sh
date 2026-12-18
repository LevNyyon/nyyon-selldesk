#!/bin/bash
# Installs your sales desk and CRM on this Mac: what it needs (Homebrew, Node, ffmpeg, Whisper, Claude Code), then opens the
# setup page in your browser. Safe to run again.
set -e
cd "$(dirname "$0")"
say() { printf '\n\033[1m%s\033[0m\n' "$1"; }

if [ "$(uname)" != Darwin ]; then
  echo "This installer is for macOS. On Linux: install Node 22.15+, ffmpeg, whisper.cpp and Claude Code, then run:"
  echo "  npm install && node bin/nyyon.mjs onboard"
  exit 1
fi

if ! command -v brew >/dev/null; then
  say "Installing Homebrew (it asks for your Mac password)..."
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
fi
eval "$( (/opt/homebrew/bin/brew shellenv || /usr/local/bin/brew shellenv) 2>/dev/null)"

need=()
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=15)?0:1)' 2>/dev/null || need+=(node)
command -v ffmpeg >/dev/null || need+=(ffmpeg)
command -v whisper-cli >/dev/null || need+=(whisper-cpp)
if [ ${#need[@]} -gt 0 ]; then say "Installing ${need[*]}..."; brew install "${need[@]}"; fi
export PATH="$(brew --prefix)/bin:$HOME/.local/bin:$PATH"

if ! command -v claude >/dev/null; then
  say "Installing Claude Code (the AI that reads your calls, on your own Claude plan)..."
  curl -fsSL https://claude.ai/install.sh | bash
fi
if ! claude auth status --json 2>/dev/null | grep -q '"loggedIn": true'; then
  say "Log in to your Claude plan (a browser window opens)."
  claude auth login || echo "Not logged in yet. You can do it later: type claude in Terminal."
fi

say "Installing the desk..."
npm install --omit=dev --no-audit --no-fund --loglevel=error

say "Opening the setup page in your browser..."
exec node bin/nyyon.mjs onboard
