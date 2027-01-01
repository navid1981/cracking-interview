#Requires -Version 5.1
<#
.SYNOPSIS
    Build and timestamp the x64 Windows app and NSIS installer with Azure Artifact Signing.
.EXAMPLE
    powershell -NoProfile -File .\scripts\build-windows-azure.ps1
.NOTES
    Run az login first. Use the same metadata.json as your successful SignTool test.
    Output: src-tauri\target\azure\release\bundle\nsis
#>
param(
    [string]$MetadataPath = "$HOME\AzureSigning\metadata.json",
    [string]$SignToolPath,
    [string]$DlibPath
)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Run this build on Windows x64.' }

$MetadataPath = (Resolve-Path -LiteralPath $MetadataPath).Path
$metadata = Get-Content -LiteralPath $MetadataPath -Raw | ConvertFrom-Json
if ($metadata.Endpoint -notmatch '^https://eus\.codesigning\.azure\.net/?$' -or
    $metadata.CodeSigningAccountName -ne 'crackinginterview' -or
    $metadata.CertificateProfileName -ne 'crackinginterview-prod') {
    throw "Expected the East US crackinginterview/crackinginterview-prod profile in $MetadataPath."
}

if (-not $SignToolPath) {
    $sdk = "${env:ProgramFiles(x86)}\Windows Kits\10\bin"
    $SignToolPath = Get-ChildItem -LiteralPath $sdk -Directory |
        Where-Object { $_.Name -match '^10\.0\.\d+\.\d+$' } |
        Sort-Object { [version]$_.Name } -Descending |
        ForEach-Object { Join-Path $_.FullName 'x64\signtool.exe' } |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
        Select-Object -First 1
}
if (-not $DlibPath) {
    $DlibPath = @(
        "$env:LOCALAPPDATA\Microsoft\MicrosoftArtifactSigningClientTools\Azure.CodeSigning.Dlib.dll"
        "${env:ProgramFiles(x86)}\Microsoft\ArtifactSigningClientTools\bin\Azure.CodeSigning.Dlib.dll"
    ) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}
if (-not $SignToolPath) { throw 'Install Windows SDK signing tools or supply -SignToolPath.' }
if (-not $DlibPath) { throw 'Install Azure Artifact Signing Client Tools or supply -DlibPath.' }
$SignToolPath = (Resolve-Path -LiteralPath $SignToolPath).Path
$DlibPath = (Resolve-Path -LiteralPath $DlibPath).Path

# Check the current CLI session without printing or storing the access token.
az account get-access-token --resource https://codesigning.azure.net --output none
if ($LASTEXITCODE -ne 0) { throw 'Run az login with your Azure signing account and retry.' }

# Tauri replaces %1 for each binary, signing the app before NSIS packages it.
$signCommand = @{
    cmd = $SignToolPath
    args = @(
        'sign', '/v', '/fd', 'SHA256', '/tr', 'http://timestamp.acs.microsoft.com',
        '/td', 'SHA256', '/dlib', $DlibPath, '/dmdf', $MetadataPath, '%1'
    )
}
$override = @{ bundle = @{ windows = @{ signCommand = $signCommand } } }
$configPath = Join-Path $env:TEMP "tauri-azure-$([guid]::NewGuid()).json"
$previousTarget = $env:CARGO_TARGET_DIR
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $conf = Get-Content -LiteralPath 'src-tauri\tauri.conf.json' -Raw | ConvertFrom-Json
    $env:CARGO_TARGET_DIR = Join-Path $PWD 'src-tauri\target\azure'
    $release = Join-Path $env:CARGO_TARGET_DIR 'release'
    $app = Join-Path $release 'cracking-interview.exe'
    $installer = Join-Path $release "bundle\nsis\$($conf.productName)_$($conf.version)_x64-setup.exe"

    # Avoid a UTF-8 BOM on Windows PowerShell 5.1 and keep the shared config intact.
    $json = $override | ConvertTo-Json -Depth 6
    [IO.File]::WriteAllText($configPath, $json)
    if (Test-Path -LiteralPath $installer) { Remove-Item -LiteralPath $installer -Force }
    npm.cmd run tauri '--' build --bundles nsis --config $configPath
    if ($LASTEXITCODE -ne 0) { throw 'Tauri build or Azure signing failed.' }

    foreach ($file in @($app, $installer)) {
        $signature = Get-AuthenticodeSignature -LiteralPath $file
        if ($signature.Status -ne 'Valid' -or -not $signature.TimeStamperCertificate -or
            $signature.SignerCertificate.Subject -notmatch '^CN=Cracking Interview LLC(,|$)') {
            throw "Signature, publisher or timestamp check failed for ${file}: $($signature.StatusMessage)"
        }
        Write-Host "Verified: $file"
    }
    Write-Host "Azure-signed installer ready: $installer"
}
finally {
    $env:CARGO_TARGET_DIR = $previousTarget
    Pop-Location
    Remove-Item -LiteralPath $configPath -Force -ErrorAction SilentlyContinue
}
