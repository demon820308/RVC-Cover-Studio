<#
.SYNOPSIS
  Build the lightweight online NSIS installer via Tauri v2 (contains app/, desktop/, uv.exe).
#>
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

if (-not (Test-Path "runtime\tools\uv.exe")) {
    throw "Missing runtime\tools\uv.exe required for online runtime bootstrap."
}

$tauriCmd = Get-Command cargo-tauri -ErrorAction SilentlyContinue
if (-not $tauriCmd) {
    throw "cargo-tauri not found. Install with: cargo install tauri-cli --version ^2"
}

Write-Host "[Online Package] Building Tauri v2 NSIS installer..." -ForegroundColor Cyan
cargo tauri build --bundles nsis
if ($LASTEXITCODE -ne 0) { throw "cargo tauri build failed." }
Write-Host "[OK] Installer output in src-tauri\target\release\bundle\nsis\" -ForegroundColor Green
