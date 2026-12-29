<#
.SYNOPSIS
  Runs Wayfinder's autonomous multi-agent overnight loop with Claude Code (+ optional Helium/agy offload).
.DESCRIPTION
  - Verifies repo & switches to / creates branch `overnight/wayfinder-v2` (never touches `main`).
  - Runs Claude Code iteratively until `.claude/STOP` appears, `MaxIterations` is reached, or Claude exits cleanly with all work done.
  - Logs each iteration to `.claude/logs/`.
  - Never pushes to any remote.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\run-overnight.ps1
  powershell -ExecutionPolicy Bypass -File scripts\run-overnight.ps1 -AgyModel "your-helium-slug" -MaxIterations 8
#>
param(
  [int]$MaxIterations = 10,
  [string]$AgyModel = "",
  [string]$ClaudeModel = "",
  [int]$PauseSeconds = 20,
  [switch]$DangerouslySkipPermissions
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
  Write-Error "claude CLI not found on PATH."
}

if ($AgyModel) {
  $env:AGY_MODEL = $AgyModel
  Write-Host "Using Helium/agy model: $AgyModel" -ForegroundColor Cyan
} elseif (-not $env:AGY_MODEL) {
  Write-Host "Tip: run 'agy models' and pass -AgyModel <helium-slug> (or set AGY_MODEL) to pin Helium." -ForegroundColor Yellow
}

$LogDir = Join-Path $RepoRoot ".claude\logs"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$StopFile = Join-Path $RepoRoot ".claude\STOP"
$PromptFile = Join-Path $RepoRoot ".claude\OVERNIGHT_PROMPT.md"

if (-not (Test-Path $PromptFile)) {
  Write-Error "Missing $PromptFile"
}

## Ensure dedicated overnight branch (never run directly on main/master)
$CurrentBranch = (git rev-parse --abbrev-ref HEAD).Trim()
if ($LASTEXITCODE -ne 0) {
  Write-Error "Failed to read current git branch. Run inside the Wayfinder git repo."
}
if ($CurrentBranch -eq "main" -or $CurrentBranch -eq "master") {
  $Exists = git branch --list "overnight/wayfinder-v2"
  if ($Exists) {
    git checkout "overnight/wayfinder-v2"
  } else {
    git checkout -b "overnight/wayfinder-v2"
  }
  if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to switch to overnight/wayfinder-v2 branch."
  }
  $CurrentBranch = (git rev-parse --abbrev-ref HEAD).Trim()
}
Write-Host "Running on branch: $CurrentBranch" -ForegroundColor Green

$BasePrompt = Get-Content -Path $PromptFile -Raw -Encoding UTF8

for ($i = 1; $i -le $MaxIterations; $i++) {
  if (Test-Path $StopFile) {
    Write-Host "STOP file detected at $StopFile — halting cleanly." -ForegroundColor Yellow
    break
  }

  $Timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $LogPath = Join-Path $LogDir "run-$Timestamp-iter$i.log"
  Write-Host "`n=== Wayfinder Overnight Iteration $i / $MaxIterations ($Timestamp) ===" -ForegroundColor Cyan

  $IterPrompt = if ($i -eq 1) {
    $BasePrompt
  } else {
    @"
Continue Wayfinder's autonomous overnight loop on branch `overnight/wayfinder-v2`.
First read `CLAUDE.md`, `.claude/BACKLOG.md`, `.claude/PROGRESS.md`, and `git log -n 10 --oneline`.
Pick up the next unfinished milestone (or perform an M9 visual/accuracy/perf polish cycle if M1-M8 are complete).
Run the full pipeline: `pm` -> `architect` -> parallel `astro-data` / `renderer` / `ui` -> `qa` (with Playwright screenshots) -> `reviewer` -> `release`.
Offload well-scoped standalone tasks and cross-model reviews to Helium via `.claude/skills/antigravity/agy_bridge.py` to save Claude usage.
Commit only scoped verified work (no Co-Authored-By, never push, never touch main). Update `.claude/BACKLOG.md` and `.claude/PROGRESS.md`.
Remember the anti-slop manifesto: zero neon-blue glow clutter, calm precision-instrument UI, photographic sky optics.
"@
  }

  $ClaudeArgs = @("-p", $IterPrompt)
  if ($ClaudeModel) {
    $ClaudeArgs += @("--model", $ClaudeModel)
  }
  if ($DangerouslySkipPermissions) {
    Write-Host "WARNING: running with --dangerously-skip-permissions" -ForegroundColor Red
    $ClaudeArgs += "--dangerously-skip-permissions"
  } else {
    ## Uses .claude/settings.json allow/deny rules with acceptEdits mode
    $ClaudeArgs += @("--permission-mode", "acceptEdits")
  }

  ## PowerShell 5.1 treats stderr lines from native commands as ErrorRecords under Stop
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  & claude @ClaudeArgs 2>&1 | Tee-Object -FilePath $LogPath
  $ExitCode = $LASTEXITCODE
  $ErrorActionPreference = $prevPref
  Write-Host "Iteration $i exited with code $ExitCode (log: $LogPath)" -ForegroundColor Gray

  if ($ExitCode -ne 0) {
    Write-Host "Claude exited non-zero ($ExitCode) — pausing 60s before checking if we should stop." -ForegroundColor Yellow
    if (Select-String -Path $LogPath -Pattern "rate.?limit|quota|usage.?limit|overloaded" -Quiet) {
      Write-Host "Usage/rate limit detected; sleeping 15 minutes before retry..." -ForegroundColor Yellow
      Start-Sleep -Seconds 900
    } else {
      Start-Sleep -Seconds 60
    }
  } else {
    Start-Sleep -Seconds $PauseSeconds
  }
}

Write-Host "`nOvernight loop finished. Review .claude/PROGRESS.md and git log on branch $CurrentBranch." -ForegroundColor Green
