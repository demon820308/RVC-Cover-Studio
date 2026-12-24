<#
.SYNOPSIS
  Assemble the All-in-One offline portable package (YoYo-RVC-Studio.exe + runtime\python + models + app).
#>
[CmdletBinding()]
param(
    [string]$OutDir = (Join-Path (Split-Path -Parent $PSScriptRoot) "dist\YoYo-RVC-Studio-Portable"),
    [switch]$CoreModelsOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$exe = Join-Path $repoRoot "src-tauri\target\release\yoyo-rvc-studio.exe"
if (-not (Test-Path -LiteralPath $exe)) {
    Write-Host "[1/4] Building release binary..." -ForegroundColor Cyan
    cargo build --release --manifest-path src-tauri\Cargo.toml
    if ($LASTEXITCODE -ne 0) { throw "cargo build --release failed." }
}

if (-not (Test-Path "runtime\python\python.exe")) {
    throw "Missing standalone runtime\python\python.exe. Run scripts\build-portable-runtime.ps1 first."
}

if (Test-Path -LiteralPath $OutDir) { Remove-Item -Recurse -Force -LiteralPath $OutDir }
New-Item -ItemType Directory -Force -Path $OutDir, (Join-Path $OutDir "data\voice-models"), (Join-Path $OutDir "data\voice-covers") | Out-Null

Write-Host "[2/4] Copying executable, app/, assets/, LICENSE, README..." -ForegroundColor Cyan
Copy-Item -Force $exe (Join-Path $OutDir "YoYo-RVC-Studio.exe")
Copy-Item -Force LICENSE, README.md, requirements.txt, studio.env.example $OutDir
robocopy app (Join-Path $OutDir "app") /E /XD __pycache__ /NFL /NDL /NJH /NJS /NC /NS | Out-Null
robocopy assets (Join-Path $OutDir "assets") /E /NFL /NDL /NJH /NJS /NC /NS | Out-Null

Write-Host "[3/4] Copying standalone runtime\python (excluding __pycache__)..." -ForegroundColor Cyan
robocopy runtime\python (Join-Path $OutDir "runtime\python") /E /XD __pycache__ /NFL /NDL /NJH /NJS /NC /NS /MT:8 | Out-Null
if (Test-Path "runtime\ready") { Copy-Item -Force "runtime\ready" (Join-Path $OutDir "runtime\ready") }

Write-Host "[4/4] Copying models..." -ForegroundColor Cyan
if ($CoreModelsOnly) {
    $rvcDst = Join-Path $OutDir "models\rvc"
    $sepDst = Join-Path $OutDir "models\separator"
    New-Item -ItemType Directory -Force -Path $rvcDst, (Join-Path $rvcDst "content-vec-best"), $sepDst | Out-Null
    Copy-Item -Force models\rvc\rmvpe.pt $rvcDst
    Copy-Item -Force models\rvc\content-vec-best\config.json, models\rvc\content-vec-best\pytorch_model.bin (Join-Path $rvcDst "content-vec-best")
    Copy-Item -Force models\separator\model_bs_roformer_ep_317_sdr_12.9755.ckpt, models\separator\mel_band_roformer_karaoke_gabox.ckpt, models\separator\dereverb_mel_band_roformer_less_aggressive_anvuew_sdr_18.8050.ckpt $sepDst
} else {
    robocopy models (Join-Path $OutDir "models") /E /NFL /NDL /NJH /NJS /NC /NS /MT:8 | Out-Null
}

Write-Host "[OK] Offline portable package ready at $OutDir" -ForegroundColor Green
