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

# Tauri captures this script's output and only reports "failed to run powershell.exe", so every
# line also goes to a log file that build-windows-signed.ps1 prints on failure. Never logs secrets.
$LogPath = Join-Path $env:TEMP "cracking-interview-sign.log"
function Log([string]$msg, [string]$color = "Gray") {
    Write-Host $msg -ForegroundColor $color
    Add-Content -Path $LogPath -Value $msg -Encoding UTF8
}
trap {
    Log "  [sign] Unexpected error: $($_.Exception.Message)" "Red"
    exit 1
}
Log "  [sign] ---- $(Get-Date -Format s) signing: $FilePath"

foreach ($name in "CODESIGNTOOL_PATH", "SSL_USERNAME", "SSL_PASSWORD", "SSL_CREDENTIAL_ID", "SSL_TOTP_SECRET") {
    if (-not [Environment]::GetEnvironmentVariable($name)) {
        Log "  [sign] Missing environment variable $name (run scripts\build-windows-signed.ps1)" "Red"
        exit 1
    }
}

$absFile = (Resolve-Path $FilePath).Path
$toolDir = Split-Path $env:CODESIGNTOOL_PATH -Parent
Log "  [sign] $absFile (CodeSignTool: $env:CODESIGNTOOL_PATH)"

# CodeSignTool must run from its own directory (it loads its bundled JDK/config relative to it).
$origDir = Get-Location
Set-Location $toolDir
# Windows PowerShell 5.1 turns any stderr line of a native command into a terminating error under
# ErrorActionPreference=Stop (CodeSignTool's Java writes notices to stderr). Judge success by the
# exit code and the signature check below instead.
$prevEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    $output = cmd /v:off /c "CodeSignTool.bat sign -username=""$env:SSL_USERNAME"" -password=""$env:SSL_PASSWORD"" -credential_id=""$env:SSL_CREDENTIAL_ID"" -totp_secret=""$env:SSL_TOTP_SECRET"" -input_file_path=""$absFile"" -override=""true""" 2>&1
    $exitCode = $LASTEXITCODE
} finally {
    $ErrorActionPreference = $prevEap
    Set-Location $origDir
}
$output | ForEach-Object { Log "  [sign]   $_" }

if ($exitCode -ne 0) {
    Log "  [sign] CodeSignTool failed (exit $exitCode) for $absFile" "Red"
    exit 1
}

# CodeSignTool can report errors with exit code 0; trust only a valid Authenticode signature.
$sig = Get-AuthenticodeSignature $absFile
if ($sig.Status -ne "Valid") {
    Log "  [sign] Signature not valid for ${absFile}: $($sig.Status) $($sig.StatusMessage)" "Red"
    exit 1
}
Log "  [sign] OK - $($sig.SignerCertificate.Subject)" "Green"
exit 0
