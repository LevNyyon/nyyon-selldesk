# Installs your sales desk and CRM on this Windows computer: what it needs (Git, Node, ffmpeg, Whisper, Claude Code), then
# opens the setup page in your browser. Safe to run again.
# In PowerShell:   irm https://nyyon.com/selldesk/install.ps1 | iex
# (or, inside a downloaded copy of the folder:   powershell -ExecutionPolicy Bypass -File install.ps1)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
function Say($m) { Write-Host "`n$m" -ForegroundColor Cyan }
function Has($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Refresh { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') + ";$HOME\.local\bin" }
function Winget($id, $what) {
  Say "Installing $what..."
  winget install --id $id -e --silent --accept-package-agreements --accept-source-agreements | Out-Host
  Refresh
}

if (-not (Has winget)) { throw 'This installer needs winget. Install "App Installer" from the Microsoft Store, then run this again.' }

# run with irm | iex there is no folder yet: get it first, into your user folder
if (-not (Has git)) { Winget 'Git.Git' 'Git' }
$dir = if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot 'bin\nyyon.mjs'))) { $PSScriptRoot } else { Join-Path $HOME 'nyyon-selldesk' }
if (-not (Test-Path (Join-Path $dir 'bin\nyyon.mjs'))) { Say "Downloading the desk into $dir..."; git clone --quiet https://github.com/LevNyyon/nyyon-selldesk $dir }
Set-Location $dir

$nodeOk = $false
if (Has node) { node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=15)?0:1)"; $nodeOk = $LASTEXITCODE -eq 0 }
if (-not $nodeOk) { Winget 'OpenJS.NodeJS.LTS' 'Node' }
if (-not (Has ffmpeg)) { Winget 'Gyan.FFmpeg' 'ffmpeg (reads the call recordings)' }

# Whisper writes the transcripts on this computer. whisper.cpp ships Windows builds with its numbered releases.
if (-not (Has whisper-cli)) {
  Say 'Installing Whisper (writes the transcripts, on this computer)...'
  $zipName = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'whisper-bin-win-cpu-arm64.zip' } else { 'whisper-bin-x64.zip' }
  $url = (Invoke-RestMethod 'https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=10').assets | Where-Object name -eq $zipName | Select-Object -First 1 -ExpandProperty browser_download_url
  $to = Join-Path $env:LOCALAPPDATA 'whisper.cpp'; $zip = Join-Path $env:TEMP $zipName
  Invoke-WebRequest $url -OutFile $zip; Expand-Archive $zip $to -Force; Remove-Item $zip
  $bin = (Get-ChildItem $to -Recurse -Filter whisper-cli.exe | Select-Object -First 1).DirectoryName
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not ($user -split ';' -contains $bin)) { [Environment]::SetEnvironmentVariable('Path', ($user.TrimEnd(';') + ";$bin"), 'User') }
  Refresh
}

if (-not (Has claude)) {
  Say 'Installing Claude Code (the AI that reads your calls, on your own Claude plan)...'
  & ([scriptblock]::Create((Invoke-RestMethod 'https://claude.ai/install.ps1')))
  Refresh
}
$st = ''; try { $st = claude auth status --json 2>$null | Out-String } catch {}
if ($st -notmatch '"loggedIn":\s*true') {
  Say 'Log in to your Claude plan (a browser window opens).'
  try { claude auth login } catch { Write-Host 'Not logged in yet. You can do it later: type claude in PowerShell.' }
}

Say 'Installing the desk...'
# npm.cmd, not npm: the npm.ps1 shim is blocked where PowerShell scripts are not allowed
npm.cmd install --omit=dev --no-audit --no-fund --loglevel=error
if ($LASTEXITCODE -ne 0) { throw 'npm install failed. Run this again, or ask your AI agent to look at it.' }

Say 'Opening the setup page in your browser...'
node bin/nyyon.mjs onboard
