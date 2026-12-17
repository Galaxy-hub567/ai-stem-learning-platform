$ErrorActionPreference = "Stop"

$NativeDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$DesktopDir = Split-Path -Parent $NativeDir
$RootDir = Split-Path -Parent $DesktopDir
$VendorDir = Join-Path $NativeDir "vendor"
$StageDir = Join-Path $NativeDir "stage"
$DistDir = Join-Path $DesktopDir "dist"
$Csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$IconPath = Join-Path $RootDir "Orrery.ico"

if (-not (Test-Path $Csc)) {
    throw "Missing .NET Framework 64-bit C# compiler: $Csc"
}
if (-not (Test-Path $IconPath)) {
    $IconPath = Join-Path $DesktopDir "src-tauri\icons\icon.ico"
}

$CoreDll = Join-Path $VendorDir "Microsoft.Web.WebView2.Core.dll"
$WinFormsDll = Join-Path $VendorDir "Microsoft.Web.WebView2.WinForms.dll"
$LoaderDll = Join-Path $VendorDir "WebView2Loader.dll"
foreach ($req in @($CoreDll, $WinFormsDll, $LoaderDll)) {
    if (-not (Test-Path $req)) {
        throw "Missing WebView2 SDK assembly: $req"
    }
}

if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

$Manifest = Join-Path $NativeDir "app.manifest"
$AppExe = Join-Path $StageDir "Orrery.exe"
$UninstallExe = Join-Path $StageDir "Uninstall.exe"

Write-Host "==> [1/4] Compiling native x64 Orrery.exe (WebView2 Desktop Client)..." -ForegroundColor Cyan
& $Csc /nologo /target:winexe /platform:x64 /optimize+ /utf8output `
    /win32icon:"$IconPath" /win32manifest:"$Manifest" `
    /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
    /r:"$CoreDll" /r:"$WinFormsDll" `
    /out:"$AppExe" (Join-Path $NativeDir "OrreryApp.cs")
if ($LASTEXITCODE -ne 0) { throw "Failed to compile Orrery.exe" }

Write-Host "==> [2/4] Compiling native x64 Uninstall.exe..." -ForegroundColor Cyan
& $Csc /nologo /target:winexe /platform:x64 /optimize+ /utf8output `
    /win32icon:"$IconPath" /win32manifest:"$Manifest" `
    /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
    /out:"$UninstallExe" (Join-Path $NativeDir "Uninstall.cs")
if ($LASTEXITCODE -ne 0) { throw "Failed to compile Uninstall.exe" }

Copy-Item $IconPath (Join-Path $StageDir "Orrery.ico") -Force
Copy-Item $CoreDll (Join-Path $StageDir "Microsoft.Web.WebView2.Core.dll") -Force
Copy-Item $WinFormsDll (Join-Path $StageDir "Microsoft.Web.WebView2.WinForms.dll") -Force
Copy-Item $LoaderDll (Join-Path $StageDir "WebView2Loader.dll") -Force

Write-Host "==> [3/4] Packing portable ZIP and embedded installer payload..." -ForegroundColor Cyan
$PayloadZip = Join-Path $NativeDir "payload.zip"
$PortableZip = Join-Path $DistDir "Orrery-7.0.0-win-x64-portable.zip"
if (Test-Path $PayloadZip) { Remove-Item -Force $PayloadZip }
if (Test-Path $PortableZip) { Remove-Item -Force $PortableZip }

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($StageDir, $PayloadZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

# Portable ZIP wraps files inside a clean top-level Orrery/ folder
$PortableStage = Join-Path $NativeDir "portable_stage"
if (Test-Path $PortableStage) { Remove-Item -Recurse -Force $PortableStage }
$PortableSub = Join-Path $PortableStage "Orrery"
New-Item -ItemType Directory -Force -Path $PortableSub | Out-Null
Copy-Item (Join-Path $StageDir "*") $PortableSub -Force
@"
Orrery 桌面端（Windows 64位绿色便携版 v7.0.0）
================================================
1. 解压后直接双击 Orrery.exe 即可使用，无需安装 Python 或其他运行环境。
2. 默认直连云端正式服务（http://8.153.84.171:3210），支持多账号独立保存笔记、错题与个人资料库。
3. 如需切换其他服务器，可在软件内点击右上角「连接服务器」，或在本目录新建 server.txt 写入目标网址。
"@ | Set-Content -Encoding UTF8 (Join-Path $PortableSub "使用说明.txt")
[System.IO.Compression.ZipFile]::CreateFromDirectory($PortableStage, $PortableZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)
Remove-Item -Recurse -Force $PortableStage

Write-Host "==> [4/4] Compiling single-file GUI Installer Orrery-Setup-7.0.0-win-x64.exe..." -ForegroundColor Cyan
$SetupExe = Join-Path $DistDir "Orrery-Setup-7.0.0-win-x64.exe"
if (Test-Path $SetupExe) { Remove-Item -Force $SetupExe }
& $Csc /nologo /target:winexe /platform:x64 /optimize+ /utf8output `
    /win32icon:"$IconPath" /win32manifest:"$Manifest" `
    /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
    /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:Microsoft.CSharp.dll `
    /resource:"$PayloadZip",Orrery.payload.zip `
    /out:"$SetupExe" (Join-Path $NativeDir "Installer.cs")
if ($LASTEXITCODE -ne 0) { throw "Failed to compile Orrery-Setup-7.0.0-win-x64.exe" }

Remove-Item -Force $PayloadZip
Remove-Item -Recurse -Force $StageDir

$setupInfo = Get-Item $SetupExe
$portInfo = Get-Item $PortableZip
$setupSha = (Get-FileHash $SetupExe -Algorithm SHA256).Hash.ToLower()
$portSha = (Get-FileHash $PortableZip -Algorithm SHA256).Hash.ToLower()

Write-Host ""
Write-Host "BUILD SUCCEEDED!" -ForegroundColor Green
Write-Host ("  Setup EXE   : {0} ({1:N2} KB) sha256={2}" -f $setupInfo.FullName, ($setupInfo.Length / 1KB), $setupSha)
Write-Host ("  Portable ZIP: {0} ({1:N2} KB) sha256={2}" -f $portInfo.FullName, ($portInfo.Length / 1KB), $portSha)
