<#
  Installs the Color Swapper panel for development on Windows.

  1. Turns on PlayerDebugMode for CEP 9-12 so Illustrator loads unsigned panels.
  2. Links this folder into %APPDATA%\Adobe\CEP\extensions\color-swapper
     (a directory junction, so edits here show up after reopening the panel).

  Usage:   .\install.ps1            install
           .\install.ps1 -Uninstall remove the link (leaves PlayerDebugMode on)
  Restart Illustrator afterwards, then open Window > Extensions > Color Swapper.
#>
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$target = Join-Path $env:APPDATA 'Adobe\CEP\extensions\color-swapper'

if ($Uninstall) {
    if (Test-Path $target) {
        # Removing the junction itself; the project folder is untouched.
        (Get-Item $target).Delete()
        Write-Host "Removed $target"
    } else {
        Write-Host 'Not installed.'
    }
    return
}

foreach ($v in 9..12) {
    $key = "HKCU:\Software\Adobe\CSXS.$v"
    if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
    Set-ItemProperty -Path $key -Name PlayerDebugMode -Value '1' -Type String
}
Write-Host 'PlayerDebugMode enabled for CSXS 9-12.'

$parent = Split-Path $target
if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }

if (Test-Path $target) {
    $item = Get-Item $target
    if ($item.LinkType -eq 'Junction' -or $item.LinkType -eq 'SymbolicLink') {
        $item.Delete()
    } else {
        throw "$target already exists and is not a link. Move it away and run again."
    }
}
New-Item -ItemType Junction -Path $target -Target $PSScriptRoot | Out-Null
Write-Host "Linked $target -> $PSScriptRoot"
Write-Host 'Restart Illustrator, then open Window > Extensions > Color Swapper.'
