<#
  Builds a signed, distributable Color Swapper package: dist\ColorSwapper-<version>.zxp

  1. Downloads Adobe's ZXPSignCmd into tools\ if it isn't there yet.
  2. Creates a self-signed certificate on first run, outside the repo in
     %USERPROFILE%\.colorswapper-signing (cert.p12 + password.txt).
     Back that folder up: future updates must be signed with the same certificate.
  3. Copies only the files the panel needs into build\ (no .debug, scripts or docs),
     signs it with a timestamp, and verifies the result.

  Usage:  .\package.ps1
#>
param(
    [string]$SigningDir = (Join-Path $HOME '.colorswapper-signing'),
    [string]$Country = 'US',
    [string]$State = '-',
    [string]$Organization = 'cwpark.dev',
    [string]$CommonName = 'cwpark.dev',
    [int]$ValidityDays = 3650,
    [string]$TimestampUrl = 'http://timestamp.digicert.com'
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

# Files and folders that make up the installed panel.
$include = @('CSXS', 'index.html', 'css', 'js', 'jsx', 'LICENSE')

function Invoke-Tool {
    param([string[]]$Arguments, [string]$Action)
    $output = & $script:tool @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) { throw "$Action failed:`n$($output -join "`n")" }
    return $output
}

# --- Version from the manifest ---
[xml]$manifest = Get-Content (Join-Path $root 'CSXS\manifest.xml')
$version = $manifest.ExtensionManifest.ExtensionBundleVersion
$shortVersion = $version -replace '\.0$', ''
Write-Host "Packaging Color Swapper $shortVersion ($($manifest.ExtensionManifest.ExtensionBundleId))"

# --- Signing tool ---
$script:tool = Join-Path $root 'tools\ZXPSignCmd.exe'
if (-not (Test-Path $script:tool)) {
    New-Item -ItemType Directory -Force (Split-Path $script:tool) | Out-Null
    $url = 'https://raw.githubusercontent.com/Adobe-CEP/CEP-Resources/master/ZXPSignCMD/4.1.3/x64/ZXPSignCmd.exe'
    Write-Host "Downloading ZXPSignCmd from $url"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $script:tool
}

# --- Certificate ---
$cert = Join-Path $SigningDir 'cert.p12'
$passwordFile = Join-Path $SigningDir 'password.txt'
if (-not (Test-Path $cert)) {
    New-Item -ItemType Directory -Force $SigningDir | Out-Null
    $chars = [char[]]'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
    $password = -join (1..32 | ForEach-Object { $chars[[System.Security.Cryptography.RandomNumberGenerator]::GetInt32($chars.Length)] })
    Invoke-Tool -Action 'Creating certificate' -Arguments @(
        '-selfSignedCert', $Country, $State, $Organization, $CommonName, $password, $cert,
        '-validityDays', $ValidityDays) | Out-Null
    Set-Content -Path $passwordFile -Value $password -NoNewline
    Write-Host "Created certificate $cert (back up $SigningDir)"
}
$password = (Get-Content $passwordFile -Raw).Trim()

# --- Clean copy of the panel ---
$build = Join-Path $root 'build\color-swapper'
if (Test-Path (Split-Path $build)) { Remove-Item -Recurse -Force (Split-Path $build) }
New-Item -ItemType Directory -Force $build | Out-Null
foreach ($item in $include) {
    Copy-Item -Recurse -Path (Join-Path $root $item) -Destination $build
}
# Signatures break on links and macOS metadata files; make sure there are none.
Get-ChildItem -Recurse -Force $build | Where-Object { $_.LinkType } | ForEach-Object { throw "Link found in build: $($_.FullName)" }
Get-ChildItem -Recurse -Force $build -Include '.DS_Store', '__MACOSX', 'Thumbs.db' | Remove-Item -Recurse -Force

# --- Sign and verify ---
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
$zxp = Join-Path $dist "ColorSwapper-$shortVersion.zxp"
if (Test-Path $zxp) { Remove-Item -Force $zxp }

Invoke-Tool -Action 'Signing' -Arguments @('-sign', $build, $zxp, $cert, $password, '-tsa', $TimestampUrl) | Out-Null
$verify = Invoke-Tool -Action 'Verifying' -Arguments @('-verify', $zxp, '-certinfo')

Write-Host ($verify -join "`n")
Write-Host ""
Write-Host "Built $zxp ($([math]::Round((Get-Item $zxp).Length / 1KB)) KB)"
