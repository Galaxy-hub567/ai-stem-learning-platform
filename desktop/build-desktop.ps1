param(
    [switch]$Dev
)

$ErrorActionPreference = "Stop"
$DesktopDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $DesktopDir
$FrontendDir = Join-Path $RootDir "frontend"
$TauriDir = Join-Path $DesktopDir "src-tauri"
$IconPng = Join-Path $TauriDir "icons\icon.png"
$IconSvg = Join-Path $TauriDir "icons\icon.svg"

Write-Host "==> Orrery Desktop (Tauri v2) Build Helper" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js is required. Please install Node.js 20+."
}

if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    Write-Host ""
    Write-Host "[!] Rust / Cargo toolchain is not installed on this machine." -ForegroundColor Yellow
    Write-Host "    Install Rust once via winget or https://rustup.rs/ :" -ForegroundColor Yellow
    Write-Host "    winget install Rustlang.Rustup" -ForegroundColor Green
    Write-Host "    Then reopen PowerShell and re-run: .\desktop\build-desktop.ps1" -ForegroundColor Yellow
    exit 1
}

Write-Host "==> Building Orrery frontend assets..." -ForegroundColor Cyan
Push-Location $FrontendDir
cmd /c "npm run build"
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
Pop-Location

# Ensure PNG/ICO bundle icons exist (requires a PNG source for `tauri icon`)
if (-not (Test-Path (Join-Path $TauriDir "icons\icon.ico"))) {
    if (Test-Path $IconPng) {
        Write-Host "==> Generating Tauri platform icons from icons/icon.png..." -ForegroundColor Cyan
        Push-Location $DesktopDir
        cmd /c "npx --yes @tauri-apps/cli@2 icon src-tauri/icons/icon.png"
        Pop-Location
    } else {
        Write-Host "[i] Tip: Export src-tauri/icons/icon.svg as 1024x1024 src-tauri/icons/icon.png and run 'npx @tauri-apps/cli@2 icon src-tauri/icons/icon.png' for custom .ico/.icns icons." -ForegroundColor DarkYellow
    }
}

Push-Location $DesktopDir
if ($Dev) {
    Write-Host "==> Launching Orrery Desktop in live dev mode..." -ForegroundColor Green
    cmd /c "npx --yes @tauri-apps/cli@2 dev"
} else {
    Write-Host "==> Packaging Orrery lightweight installer (.msi / .exe)..." -ForegroundColor Green
    cmd /c "npx --yes @tauri-apps/cli@2 build"
}
$code = $LASTEXITCODE
Pop-Location
exit $code
