#Requires -Version 5.1
<#
.SYNOPSIS
    Build CrackingInterview for Windows with every binary signed DURING the build.

.DESCRIPTION
    Same result as scripts\build-windows.ps1 (an NSIS setup .exe signed with SSL.com eSigner),
    but fixes its signing order: build-windows.ps1 signs the app .exe AFTER the installer has
    already been built, so the copy inside the installer (the one users run) stays unsigned.

    Here Tauri itself calls scripts\sign-windows-file.ps1 (bundle.windows.signCommand, passed
    as a one-off --config override; tauri.conf.json is not changed) for:
      - the app .exe, before it is packed into the installer
      - the NSIS installer .exe
    Then both signatures are verified.

.NOTES
    Credentials via environment variables or interactive prompts:
      $env:SSL_USERNAME       - SSL.com account email
      $env:SSL_PASSWORD       - SSL.com account password
      $env:SSL_CREDENTIAL_ID  - eSigner credential ID
      $env:SSL_TOTP_SECRET    - eSigner TOTP secret for automated OTP
      $env:CODESIGNTOOL_PATH  - Path to CodeSignTool.bat (if not in PATH / common locations)
    Run from the project root:
      powershell -ExecutionPolicy Bypass -File scripts\build-windows-signed.ps1
#>

$ErrorActionPreference = "Stop"

# ── Constants ────────────────────────────────────────────────────────────────
$AppName    = "CrackingInterview"
$TauriConf  = "src-tauri\tauri.conf.json"
$SignHelper = Join-Path $PSScriptRoot "sign-windows-file.ps1"

# ── Helpers ──────────────────────────────────────────────────────────────────
function Step($num, $msg) { Write-Host "`n>> Step ${num}: $msg" -ForegroundColor Cyan }
function Ok($msg)         { Write-Host "  [OK] $msg" -ForegroundColor Green }
function Fail($msg)       { Write-Host "  [FAIL] $msg" -ForegroundColor Red; exit 1 }

# ── Pre-flight checks ───────────────────────────────────────────────────────
if (-not (Test-Path $TauriConf)) { Fail "$TauriConf not found. Run this script from the project root." }
if (-not (Test-Path $SignHelper)) { Fail "$SignHelper not found." }

$conf = Get-Content $TauriConf -Raw | ConvertFrom-Json
$Version = $conf.version
if (-not $Version) { Fail "Could not read version from $TauriConf" }

$BundleDir     = "src-tauri\target\release\bundle"
$ExePath       = "src-tauri\target\release\cracking-interview.exe"
$InstallerPath = "$BundleDir\nsis\${AppName}_${Version}_x64-setup.exe"

Write-Host ""
Write-Host "================================================" -ForegroundColor White
Write-Host "  $AppName v$Version - Windows Build (sign during build)"
Write-Host "================================================" -ForegroundColor White

# ── Resolve CodeSignTool ─────────────────────────────────────────────────────
$CodeSignTool = $null
if ($env:CODESIGNTOOL_PATH -and (Test-Path $env:CODESIGNTOOL_PATH)) {
    $CodeSignTool = $env:CODESIGNTOOL_PATH
} else {
    $cmd = Get-Command "CodeSignTool.bat" -ErrorAction SilentlyContinue
    if ($cmd) { $CodeSignTool = $cmd.Source }
}
if (-not $CodeSignTool) {
    $commonPaths = @(
        "$env:USERPROFILE\Desktop\CodeSignTool-v1.3.2-windows\CodeSignTool.bat",
        "$env:USERPROFILE\Downloads\CodeSignTool-v1.3.2-windows\CodeSignTool.bat",
        "C:\CodeSignTool\CodeSignTool.bat"
    )
    foreach ($p in $commonPaths) { if (Test-Path $p) { $CodeSignTool = $p; break } }
}
if (-not $CodeSignTool) {
    $manualPath = Read-Host "CodeSignTool not found. Enter full path to CodeSignTool.bat"
    if ($manualPath -and (Test-Path $manualPath)) { $CodeSignTool = $manualPath }
    else { Fail "CodeSignTool not found at '$manualPath'. Download from: https://www.ssl.com/downloads/" }
}
$CodeSignTool = (Resolve-Path $CodeSignTool).Path
Write-Host "  CodeSignTool: $CodeSignTool"

# ── Collect credentials ──────────────────────────────────────────────────────
$SslUsername = if ($env:SSL_USERNAME) { $env:SSL_USERNAME } else { Read-Host "Enter SSL.com username" }
if (-not $SslUsername) { Fail "SSL.com username is required" }

$SslPassword = if ($env:SSL_PASSWORD) { $env:SSL_PASSWORD } else {
    $secPwd = Read-Host "Enter SSL.com password" -AsSecureString
    [Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secPwd))
}
if (-not $SslPassword) { Fail "SSL.com password is required" }

$SslCredentialId = if ($env:SSL_CREDENTIAL_ID) { $env:SSL_CREDENTIAL_ID } else { Read-Host "Enter eSigner credential ID" }
if (-not $SslCredentialId) { Fail "Credential ID is required" }

$SslTotpSecret = if ($env:SSL_TOTP_SECRET) { $env:SSL_TOTP_SECRET } else {
    $secTotp = Read-Host "Enter eSigner TOTP secret" -AsSecureString
    [Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secTotp))
}
if (-not $SslTotpSecret) { Fail "TOTP secret is required" }

# Hand everything to the sign helper through this process's environment (inherited by
# npm -> tauri -> powershell). Restored/cleared at the end.
$savedEnv = @{}
foreach ($n in "CODESIGNTOOL_PATH", "SSL_USERNAME", "SSL_PASSWORD", "SSL_CREDENTIAL_ID", "SSL_TOTP_SECRET") {
    $savedEnv[$n] = [Environment]::GetEnvironmentVariable($n)
}
$env:CODESIGNTOOL_PATH = $CodeSignTool
$env:SSL_USERNAME      = $SslUsername
$env:SSL_PASSWORD      = $SslPassword
$env:SSL_CREDENTIAL_ID = $SslCredentialId
$env:SSL_TOTP_SECRET   = $SslTotpSecret

# One-off Tauri config override (tauri.conf.json is not modified).
$SignHelperAbs = (Resolve-Path $SignHelper).Path
$overridePath  = Join-Path $env:TEMP "cracking-interview-sign-config.json"
$signLogPath   = Join-Path $env:TEMP "cracking-interview-sign.log"
Remove-Item $signLogPath -Force -ErrorAction SilentlyContinue
$override = @{
    bundle = @{
        windows = @{
            signCommand = @{
                cmd  = "powershell.exe"
                args = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $SignHelperAbs, "%1")
            }
        }
    }
}
$override | ConvertTo-Json -Depth 6 | Set-Content -Path $overridePath -Encoding UTF8

try {
    # ── Step 1: Build (Tauri signs each binary via the helper) ───────────────────
    Step 1 "Build NSIS installer (app .exe and installer signed during the build)"

    if (Test-Path $InstallerPath) { Remove-Item $InstallerPath -Force }
    npm run tauri build -- --config "$overridePath"
    if ($LASTEXITCODE -ne 0) {
        if (Test-Path $signLogPath) {
            Write-Host "`n  ---- signing log ($signLogPath) ----" -ForegroundColor Yellow
            Get-Content $signLogPath | ForEach-Object { Write-Host $_ }
        } else {
            Write-Host "`n  No signing log was written: Tauri could not start the sign helper at all." -ForegroundColor Yellow
        }
        Fail "Tauri build (or signing) failed"
    }

    if (-not (Test-Path $ExePath)) { Fail "Build failed - $ExePath not found" }
    if (-not (Test-Path $InstallerPath)) { Fail "Build failed - $InstallerPath not found" }
    Ok "Built $InstallerPath"

    # ── Step 2: Verify signatures ────────────────────────────────────────────────
    Step 2 "Verify signatures"

    foreach ($f in @($ExePath, $InstallerPath)) {
        $sig = Get-AuthenticodeSignature $f
        if ($sig.Status -ne "Valid") { Fail "Signature invalid for ${f}: $($sig.StatusMessage)" }
        Write-Host "  $f"
        Write-Host "    Subject : $($sig.SignerCertificate.Subject)"
        Write-Host "    Status  : $($sig.Status)"
    }
    Ok "App .exe (packed into the installer) and installer are both signed"
}
finally {
    Remove-Item $overridePath -Force -ErrorAction SilentlyContinue
    foreach ($n in $savedEnv.Keys) { [Environment]::SetEnvironmentVariable($n, $savedEnv[$n], "Process") }
}

# ── Done ─────────────────────────────────────────────────────────────────────
$fileSize = "{0:N1} MB" -f ((Get-Item $InstallerPath).Length / 1MB)

Write-Host ""
Write-Host "================================================" -ForegroundColor White
Write-Host "  Done! Signed installer ready:"
Write-Host "  $InstallerPath ($fileSize)"
Write-Host "  Tip: install it, then check the installed app too:"
Write-Host "    Get-AuthenticodeSignature `"`$env:LOCALAPPDATA\$AppName\cracking-interview.exe`""
Write-Host "================================================" -ForegroundColor White
