param(
    [Parameter(Mandatory = $true)][string]$OutputDirectory,
    [ValidateSet('x64', 'arm64')][string]$Architecture = 'x64',
    [string]$Publisher = 'CN=AI Sales Copilot',
    [string]$MakeAppx
)

$ErrorActionPreference = 'Stop'
if (-not $MakeAppx) {
    $command = Get-Command MakeAppx.exe -ErrorAction SilentlyContinue
    if ($command) { $MakeAppx = $command.Source }
}
if (-not $MakeAppx) {
    throw 'Run the script in a Windows SDK developer shell or pass -MakeAppx with the full path.'
}

$output = [System.IO.Path]::GetFullPath($OutputDirectory)
$layout = Join-Path $output 'package-layout'
$package = Join-Path $output "SalesCopilotReceiver-$Architecture.msix"
if ((Test-Path -LiteralPath $layout) -or (Test-Path -LiteralPath $package)) {
    throw 'Use a new output directory.'
}
New-Item -ItemType Directory -Path $layout -Force | Out-Null
$project = Join-Path $PSScriptRoot 'SalesCopilot.Receiver.csproj'
$artifacts = Join-Path $output 'artifacts'
dotnet publish $project --configuration Release --runtime "win-$Architecture" --self-contained --output $layout --artifacts-path $artifacts
if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed.' }

$manifest = [xml](Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'AppxManifest.xml') -Encoding UTF8)
$manifest.Package.Identity.ProcessorArchitecture = $Architecture
$manifest.Package.Identity.Publisher = $Publisher
$manifest.Save((Join-Path $layout 'AppxManifest.xml'))

Add-Type -AssemblyName System.Drawing
$assets = Join-Path $layout 'Assets'
New-Item -ItemType Directory -Path $assets | Out-Null
$sourceIcon = [System.Drawing.Image]::FromFile((Join-Path $PSScriptRoot '../../src/app/icon.png'))
try {
    foreach ($asset in @(@('StoreLogo.png', 50), @('Square150x150Logo.png', 150), @('Square44x44Logo.png', 44))) {
        $bitmap = [System.Drawing.Bitmap]::new($sourceIcon, [int]$asset[1], [int]$asset[1])
        try {
            $bitmap.Save((Join-Path $assets $asset[0]), [System.Drawing.Imaging.ImageFormat]::Png)
        } finally { $bitmap.Dispose() }
    }
} finally { $sourceIcon.Dispose() }

& $MakeAppx pack /d $layout /p $package
if ($LASTEXITCODE -ne 0) { throw 'MakeAppx package validation failed.' }
Get-Item -LiteralPath $package
