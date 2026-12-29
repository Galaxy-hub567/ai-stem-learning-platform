param(
    [switch]$SkipFrontendBuild
)

$ErrorActionPreference = "Stop"
$DesktopDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $DesktopDir
$FrontendDir = Join-Path $RootDir "frontend"
$BackendDir = Join-Path $RootDir "backend"
$OutDir = Join-Path $DesktopDir "dist-lite"

Write-Host "==> Orrery Lite Desktop (.exe < 100MB) Builder" -ForegroundColor Cyan

if (-not $SkipFrontendBuild) {
    Write-Host "==> Building frontend/dist..." -ForegroundColor Cyan
    Push-Location $FrontendDir
    cmd /c "npm run build"
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
    Pop-Location
}

$WebDist = Join-Path $FrontendDir "dist"
if (-not (Test-Path (Join-Path $WebDist "index.html"))) {
    throw "frontend/dist/index.html not found. Run npm run build in frontend first."
}

$Python = Join-Path $BackendDir ".venv\Scripts\python.exe"
if (-not (Test-Path $Python)) {
    $Python = "python"
}

Write-Host "==> Packaging single-file OrreryDesktop.exe via PyInstaller spec..." -ForegroundColor Green
$Args = @(
    "-m", "PyInstaller",
    "--noconfirm",
    "--clean",
    "--distpath", $OutDir,
    (Join-Path $DesktopDir "OrreryDesktop.spec")
)

& $Python @Args
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$ExePath = Join-Path $OutDir "OrreryDesktop.exe"
$SmokeFile = Join-Path $OutDir "smoke_result.txt"
Remove-Item $SmokeFile -ErrorAction SilentlyContinue
Write-Host "==> Running real built-in smoke check (waiting for GUI exe)..." -ForegroundColor Cyan
$env:ORRERY_SMOKE = "1"
$env:ORRERY_SMOKE_OUT = $SmokeFile
$Proc = Start-Process -FilePath $ExePath -Wait -PassThru
$SmokeCode = $Proc.ExitCode
Remove-Item Env:ORRERY_SMOKE -ErrorAction SilentlyContinue
Remove-Item Env:ORRERY_SMOKE_OUT -ErrorAction SilentlyContinue

if ($SmokeCode -ne 0 -or -not (Test-Path $SmokeFile)) {
    throw "Smoke check failed (exit code $SmokeCode)"
}
$SmokeText = Get-Content $SmokeFile -Raw
Write-Host $SmokeText
if ($SmokeText -notmatch "ALL_OK=True") {
    throw "Smoke check reported failure"
}

$SizeMB = [Math]::Round((Get-Item $ExePath).Length / 1MB, 1)
Write-Host "==> Built $ExePath ($SizeMB MB) and genuinely passed all smoke checks!" -ForegroundColor Green
