param(
    [string]$OutputDir = (Join-Path $PSScriptRoot "dist-full")
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$native = Join-Path $PSScriptRoot "windows-native"
$python = Join-Path $root "backend/.venv/Scripts/python.exe"
$compiler = Join-Path $env:WINDIR "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
if (-not (Test-Path -LiteralPath $compiler)) { throw "The x64 .NET Framework C# compiler is required." }
if (-not (Test-Path -LiteralPath $python)) { throw "Install backend requirements and PyInstaller into backend/.venv." }

$build = Join-Path ([IO.Path]::GetTempPath()) ("orrery-full-" + [Guid]::NewGuid().ToString("N"))
$payload = Join-Path $build "payload"
$icon = Join-Path $root "Orrery.ico"
$manifest = Join-Path $native "app.manifest"
$previousFrontend = $env:ORRERY_WINDOWS_FRONTEND
$env:ORRERY_WINDOWS_FRONTEND = Join-Path $build "web"
New-Item -Path $payload -ItemType Directory -Force | Out-Null

try {
    npm.cmd --prefix (Join-Path $root "frontend") run build -- --outDir $env:ORRERY_WINDOWS_FRONTEND
    if ($LASTEXITCODE) { throw "Frontend build failed." }

    & $python -m PyInstaller --noconfirm --workpath (Join-Path $build "work") --distpath $payload (Join-Path $PSScriptRoot "OrreryFull.spec")
    if ($LASTEXITCODE) { throw "Full Windows runtime build failed." }

    $common = @("/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/utf8output",
        "/define:ORRERY_FULL", "/win32icon:$icon", "/win32manifest:$manifest",
        "/r:System.dll", "/r:System.Core.dll", "/r:System.Drawing.dll", "/r:System.Windows.Forms.dll")
    $uninstaller = Join-Path $payload "Uninstall.exe"
    & $compiler @common "/out:$uninstaller" (Join-Path $native "Uninstall.cs")
    if ($LASTEXITCODE) { throw "Uninstaller build failed." }
    Copy-Item -LiteralPath $icon -Destination (Join-Path $payload "Orrery.ico")

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $package = Join-Path $build "Orrery.payload.zip"
    [IO.Compression.ZipFile]::CreateFromDirectory($payload, $package, [IO.Compression.CompressionLevel]::Fastest, $false)

    $installer = Join-Path $build "Orrery-Full-Setup-7.0.1-win-x64.exe"
    $packageArgs = @("/r:System.IO.Compression.dll", "/r:System.IO.Compression.FileSystem.dll",
        "/r:Microsoft.CSharp.dll", "/resource:$package,Orrery.payload.zip", "/out:$installer")
    & $compiler @common @packageArgs (Join-Path $native "Installer.cs")
    if ($LASTEXITCODE) { throw "Installer build failed." }

    New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
    $outputFile = Join-Path $OutputDir (Split-Path -Leaf $installer)
    Copy-Item -LiteralPath $installer -Destination $outputFile
    Get-FileHash -LiteralPath $outputFile -Algorithm SHA256
}
finally {
    $env:ORRERY_WINDOWS_FRONTEND = $previousFrontend
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    $resolvedBuild = (Resolve-Path -LiteralPath $build).Path
    if ($resolvedBuild.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
        (Split-Path -Leaf $resolvedBuild) -match '^orrery-full-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $resolvedBuild -Recurse -Force
    }
}
