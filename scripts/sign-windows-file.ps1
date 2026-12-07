#Requires -Version 5.1
<#
.SYNOPSIS
    Signs ONE file with SSL.com eSigner (CodeSignTool). Called by Tauri during the build.

.DESCRIPTION
    Used as Tauri's bundle.windows.signCommand by scripts\build-windows-signed.ps1, so Tauri
    signs every binary (the app .exe BEFORE it is packed into the installer, then the
    installer itself) as part of `tauri build`.

    Credentials come from environment variables set by build-windows-signed.ps1:
      CODESIGNTOOL_PATH, SSL_USERNAME, SSL_PASSWORD, SSL_CREDENTIAL_ID, SSL_TOTP_SECRET
    Exits non-zero (failing the Tauri build) if signing fails or the signature is not valid.
#>
param(
    [Parameter(Mandatory = $true)][string]$FilePath
)

$ErrorActionPreference = "Stop"

foreach ($name in "CODESIGNTOOL_PATH", "SSL_USERNAME", "SSL_PASSWORD", "SSL_CREDENTIAL_ID", "SSL_TOTP_SECRET") {
    if (-not [Environment]::GetEnvironmentVariable($name)) {
        Write-Host "  [sign] Missing environment variable $name (run scripts\build-windows-signed.ps1)" -ForegroundColor Red
        exit 1
    }
}

$absFile = (Resolve-Path $FilePath).Path
$toolDir = Split-Path $env:CODESIGNTOOL_PATH -Parent
Write-Host "  [sign] $absFile"

# CodeSignTool must run from its own directory (it loads its bundled JDK/config relative to it).
$origDir = Get-Location
Set-Location $toolDir
try {
    $output = cmd /v:off /c "CodeSignTool.bat sign -username=""$env:SSL_USERNAME"" -password=""$env:SSL_PASSWORD"" -credential_id=""$env:SSL_CREDENTIAL_ID"" -totp_secret=""$env:SSL_TOTP_SECRET"" -input_file_path=""$absFile"" -override=""true""" 2>&1
    $exitCode = $LASTEXITCODE
} finally {
    Set-Location $origDir
}
$output | ForEach-Object { Write-Host "  [sign]   $_" }

if ($exitCode -ne 0) {
    Write-Host "  [sign] CodeSignTool failed (exit $exitCode) for $absFile" -ForegroundColor Red
    exit 1
}

# CodeSignTool can report errors with exit code 0; trust only a valid Authenticode signature.
$sig = Get-AuthenticodeSignature $absFile
if ($sig.Status -ne "Valid") {
    Write-Host "  [sign] Signature not valid for ${absFile}: $($sig.Status) $($sig.StatusMessage)" -ForegroundColor Red
    exit 1
}
Write-Host "  [sign] OK - $($sig.SignerCertificate.Subject)" -ForegroundColor Green
exit 0
