<#
  Home Comfort POS - restore a backup on the main PC (Phase 10). See docs\RESTORE.md.

  Puts back the database AND the data folder (product photos, logos) from one backup file:
  from the backup folder on the main PC, the USB folder, or a file downloaded from the
  "Home Comfort POS\Backups" folder in the Owner's Google Drive.

  Run in PowerShell as administrator, from the app folder:
    powershell -ExecutionPolicy Bypass -File .\scripts\windows\restore.ps1 -BackupFile "C:\HCF-POS\backups\daily\HCF-backup-2026-12-03-2100.hcfbak"
  Add -Replace to replace data that is already there (this deletes nothing: the old data folder is
  kept next to it as "data.before-restore-...").

  It asks for the backup password (nothing is shown while typing), stops the app's service if it
  runs, restores, and starts the service again. It changes no Windows setting.
#>
param(
  [Parameter(Mandatory = $true)][string]$BackupFile,
  [switch]$Replace,
  # The app's Windows service (made by the installer in Phase 11). Empty = no service to stop.
  # node-windows names it "hcfpos.exe" (display name HCF-POS).
  [string]$ServiceName = 'hcfpos.exe'
)

$ErrorActionPreference = 'Stop'
$AppDir = Resolve-Path (Join-Path $PSScriptRoot '..\..')

if (-not (Test-Path -LiteralPath $BackupFile)) {
  Write-Host "The backup file was not found: $BackupFile" -ForegroundColor Red
  exit 1
}

Write-Host ''
Write-Host 'RESTORE replaces ALL current data with the backup.' -ForegroundColor Yellow
Write-Host 'Sales made after the backup time will be lost.' -ForegroundColor Yellow
$answer = Read-Host 'Type RESTORE to continue'
if ($answer -ne 'RESTORE') { Write-Host 'Nothing was changed.'; exit 1 }

$secure = Read-Host 'Backup password' -AsSecureString
$plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))

$service = $null
if ($ServiceName) { $service = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue }
if ($service -and $service.Status -eq 'Running') {
  Write-Host "Stopping the app ($ServiceName)..."
  Stop-Service -Name $ServiceName
}

$code = 1
try {
  $env:HCF_BACKUP_PASSWORD = $plain
  $cliArgs = @((Join-Path $AppDir 'apps\api\dist\backup\restore-cli.js'), $BackupFile)
  if ($Replace) { $cliArgs += '--replace' }
  Push-Location (Join-Path $AppDir 'apps\api')
  & node @cliArgs
  $code = $LASTEXITCODE
  Pop-Location
} finally {
  Remove-Item Env:\HCF_BACKUP_PASSWORD -ErrorAction SilentlyContinue
  $plain = $null
  if ($service) {
    Write-Host "Starting the app ($ServiceName)..."
    Start-Service -Name $ServiceName
  }
}

if ($code -eq 0) {
  Write-Host 'Restore finished. Open the POS in Chrome and sign in to check it.' -ForegroundColor Green
} else {
  Write-Host 'The restore did not finish. Nothing was replaced unless a message above says so.' -ForegroundColor Red
}
exit $code
