<#
.SYNOPSIS
  Build a fully portable, standalone Python 3.11 + CUDA 12.4 runtime in runtime\python
  with zero external path dependencies (no pyvenv.cfg pointing outside the project).
#>
[CmdletBinding()]
param(
    [string]$RuntimeDir = (Join-Path (Split-Path -Parent $PSScriptRoot) "runtime"),
    [string]$Requirements = (Join-Path (Split-Path -Parent $PSScriptRoot) "requirements.txt"),
    [string]$PyPiIndex = "",
    [string]$UvPythonMirror = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$uvExe = Join-Path $RuntimeDir "tools\uv.exe"
if (-not (Test-Path -LiteralPath $uvExe)) {
    $uvCmd = Get-Command uv -ErrorAction SilentlyContinue
    if ($uvCmd) { $uvExe = $uvCmd.Source }
    else { throw "uv.exe not found at $uvExe and not in PATH." }
}

$pyInstallBase = Join-Path $RuntimeDir "_py_dl"
$pyDest = Join-Path $RuntimeDir "python"
$cacheDir = Join-Path $RuntimeDir "_uv_cache"
New-Item -ItemType Directory -Force -Path $RuntimeDir, $pyInstallBase, $cacheDir | Out-Null

$env:UV_PYTHON_INSTALL_DIR = $pyInstallBase
$env:UV_CACHE_DIR = $cacheDir
if ($UvPythonMirror) { $env:UV_PYTHON_INSTALL_MIRROR = $UvPythonMirror }

Write-Host "[1/3] Installing standalone CPython 3.11 via uv..." -ForegroundColor Cyan
& $uvExe python install 3.11 --managed-python
if ($LASTEXITCODE -ne 0) { throw "uv python install 3.11 failed." }

$foundPy = Get-ChildItem -Path $pyInstallBase -Recurse -Filter "python.exe" | Select-Object -First 1
if (-not $foundPy) { throw "Could not locate downloaded standalone python.exe under $pyInstallBase" }
$srcRoot = $foundPy.DirectoryName

if (Test-Path -LiteralPath $pyDest) { Remove-Item -Recurse -Force -LiteralPath $pyDest }
Write-Host "[2/3] Copying standalone Python to $pyDest..." -ForegroundColor Cyan
robocopy $srcRoot $pyDest /E /NFL /NDL /NJH /NJS /NC /NS /MT:8 | Out-Null
if ($LASTEXITCODE -gt 7) { throw "robocopy failed with exit code $LASTEXITCODE" }

Write-Host "[3/3] Installing CUDA 12.4 dependencies into standalone Python..." -ForegroundColor Cyan
$pyExe = Join-Path $pyDest "python.exe"
$pipArgs = @(
    "pip", "install",
    "--python", $pyExe,
    "--extra-index-url", "https://download.pytorch.org/whl/cu124",
    "-r", $Requirements
)
if ($PyPiIndex) {
    $pipArgs += @("--index-url", $PyPiIndex)
}
& $uvExe @pipArgs
if ($LASTEXITCODE -ne 0) { throw "uv pip install failed." }

# resemble-enhance declares training-only deps (deepspeed/gradio/pandas) that fail on Windows; voice_enhance.py stubs them at runtime.
$resembleArgs = @("pip", "install", "--python", $pyExe, "--no-deps", "resemble-enhance==0.0.1")
if ($PyPiIndex) {
    $resembleArgs += @("--index-url", $PyPiIndex)
}
& $uvExe @resembleArgs
if ($LASTEXITCODE -ne 0) { throw "uv pip install resemble-enhance (--no-deps) failed." }

# Write readiness stamp
$reqHash = (Get-FileHash -LiteralPath $Requirements -Algorithm SHA256).Hash.ToLowerInvariant()
$readyJson = @{
    python = "3.11"
    requirements_sha256 = $reqHash
    built_at = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
} | ConvertTo-Json
Set-Content -LiteralPath (Join-Path $RuntimeDir "ready") -Value $readyJson -Encoding UTF8

# Cleanup temporary download staging
Remove-Item -Recurse -Force -LiteralPath $pyInstallBase -ErrorAction SilentlyContinue

Write-Host "[OK] Portable runtime ready at $pyExe" -ForegroundColor Green
