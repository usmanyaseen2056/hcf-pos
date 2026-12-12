<#
  Home Comfort POS - restore a backup on the main PC (Phase 10). See docs\RESTORE.md.

  Puts back the database AND the data folder (product photos, logos) from one backup file:
  from the backup folder on the main PC, the USB folder, or a file downloaded from the
  "Home Comfort POS\Backups" folder in the Owner's Google Drive.

  Run in PowerShell as administrator, from the app folder:
    powershell -ExecutionPolicy Bypass -File .\scripts\windows\restore.ps1 -BackupFile "C:\HCF-POS\backups\daily\HCF-backup-2026-12-03-2100.hcfbak"
  Add -Replace to replace data that is already there (this deletes nothing: the old data folder is
  kept next to it as "data.before-restore-...").

  It asks for the backup password and for the PostgreSQL superuser ("postgres") password written
  down at install time (nothing is shown while typing; neither is stored), stops the app's service
  if it runs, restores, and starts the service again. It changes no Windows setting.
  Unattended (tests): -Force skips the typed RESTORE, and the passwords come from
  $env:HCF_BACKUP_PASSWORD and $env:HCF_PG_SUPERPASSWORD.
#>
param(
  [Parameter(Mandatory = $true)][string]$BackupFile,
  [switch]$Replace,
  # The app's Windows service (made by the installer in Phase 11). Empty = no service to stop.
  # Empty = find the service whose display name is HCF-POS (its name is chosen by node-windows).
  [string]$ServiceName = '',
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
if (-not $PSBoundParameters.ContainsKey('ServiceName')) {
  $found = Get-Service -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -eq 'HCF-POS' -or $_.Name -like 'hcfpos*' } | Select-Object -First 1
  if ($found) { $ServiceName = $found.Name }
}
$AppDir = Resolve-Path (Join-Path $PSScriptRoot '..\..')

if (-not (Test-Path -LiteralPath $BackupFile)) {
  Write-Host "The backup file was not found: $BackupFile" -ForegroundColor Red
  exit 1
}

Write-Host ''
Write-Host 'RESTORE replaces ALL current data with the backup.' -ForegroundColor Yellow
Write-Host 'Sales made after the backup time will be lost.' -ForegroundColor Yellow
if (-not $Force) {
  $answer = Read-Host 'Type RESTORE to continue'
  if ($answer -ne 'RESTORE') { Write-Host 'Nothing was changed.'; exit 1 }
}

function Read-Secret([string]$prompt, [string]$fromEnv) {
  if ($fromEnv) { return $fromEnv }
  $secure = Read-Host $prompt -AsSecureString
  [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
}
$plain = Read-Secret 'Backup password' $env:HCF_BACKUP_PASSWORD
# The app's database account may not replace a database: the superuser does it, for this restore only.
$superPlain = Read-Secret 'PostgreSQL superuser (postgres) password, written down at install time' $env:HCF_PG_SUPERPASSWORD

$service = $null
if ($ServiceName) { $service = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue }
if ($service -and $service.Status -eq 'Running') {
  Write-Host "Stopping the app ($ServiceName)..."
  Stop-Service -Name $ServiceName
}

$code = 1
try {
  $env:HCF_BACKUP_PASSWORD = $plain
  $env:HCF_PG_ADMIN_PASSWORD = $superPlain
  $cliArgs = @((Join-Path $AppDir 'apps\api\dist\backup\restore-cli.js'), $BackupFile)
  if ($Replace) { $cliArgs += '--replace' }
  Push-Location (Join-Path $AppDir 'apps\api')
  & node @cliArgs
  $code = $LASTEXITCODE
  Pop-Location
} finally {
  Remove-Item Env:\HCF_BACKUP_PASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:\HCF_PG_ADMIN_PASSWORD -ErrorAction SilentlyContinue
  $plain = $null
  $superPlain = $null
  # The restored data folder comes from a temporary folder: give it the app's rights again
  # (the service may write; normal Windows users may not read it).
  $dataDir = Join-Path $AppDir 'data'
  if ($code -eq 0 -and $ServiceName -and (Test-Path -LiteralPath $dataDir)) {
    & icacls.exe $dataDir /inheritance:r /grant:r "NT SERVICE\${ServiceName}:(OI)(CI)(F)" `
      'SYSTEM:(OI)(CI)(F)' 'BUILTIN\Administrators:(OI)(CI)(F)' | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Host 'Could not set the data folder permissions.' -ForegroundColor Red; $code = 1 }
  }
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
