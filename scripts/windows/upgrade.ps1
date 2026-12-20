<#
Home Comfort POS - upgrade the app on the main PC (Phase 11).
Makes a database + data-folder backup before changing anything.
#>
param(
  [Parameter(Mandatory = $true)][string]$PackageDir,
  [string]$AppDir = 'C:\HCF-POS'
)

$ErrorActionPreference = 'Stop'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Right-click PowerShell and choose Run as administrator.'
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$upgradeDir = Join-Path $AppDir ("upgrade-backup-$stamp")
$dataDir = Join-Path $AppDir 'data'
# The app's service: display name HCF-POS (its name is chosen by node-windows); see install.ps1.
$found = Get-Service -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -eq 'HCF-POS' -or $_.Name -like 'hcfpos*' } | Select-Object -First 1
$serviceName = if ($found) { $found.Name } else { 'hcfpos' }
New-Item -ItemType Directory -Force -Path $upgradeDir | Out-Null

$service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
if ($service -and $service.Status -eq 'Running') { Stop-Service -Name $serviceName }

try {
  $envMap = @{}
  Get-Content (Join-Path $AppDir '.env') | Where-Object { $_ -match '=' } | ForEach-Object {
    $pair = $_ -split '=', 2
    $envMap[$pair[0].Trim()] = $pair[1].Trim()
  }
  $pgBin = $envMap['PG_BIN_DIR']
  $pgDump = Join-Path $pgBin 'pg_dump.exe'
  # Prisma's "?schema=public" is not a libpq setting: pg_dump refuses the URL with it.
  $databaseUrl = ($envMap['DATABASE_URL'] -split '\?', 2)[0]
  $dumpFile = Join-Path $upgradeDir 'database.dump'
  & $pgDump "--dbname=$databaseUrl" '--format=custom' "--file=$dumpFile"
  if ($LASTEXITCODE -ne 0) { throw 'The upgrade backup database dump failed.' }
  if (Test-Path -LiteralPath $dataDir) {
    Copy-Item -Recurse -Force $dataDir (Join-Path $upgradeDir 'data')
  }

  Copy-Item -Recurse -Force (Join-Path $PackageDir '*') $AppDir
  Push-Location (Join-Path $AppDir 'apps\api')
  $node = (Get-Command node.exe).Source
  & .\node_modules\.bin\prisma.cmd migrate deploy
  if ($LASTEXITCODE -ne 0) { throw 'Database migrations failed.' }
  & $node dist\seed\seed-cli.js --base-only
  if ($LASTEXITCODE -ne 0) { throw 'Base seed failed.' }
  Pop-Location
  Start-Service -Name $serviceName
  # health.ps1 ends with "exit <code>": run it as its own PowerShell, so its code reaches us in
  # $LASTEXITCODE (and its exit cannot end this script). Tried for up to 2 minutes.
  $health = Join-Path $PSScriptRoot 'health.ps1'
  $healthCode = -1
  for ($i = 0; $i -lt 12 -and $healthCode -ne 0; $i++) {
    Start-Sleep -Seconds 10
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $health
    $healthCode = $LASTEXITCODE
  }
  if ($healthCode -ne 0) {
    Write-Host "The app did not answer the health check within 2 minutes (code $healthCode). Wait a minute and run health.ps1 again; if it still fails, send the newest file in $AppDir\logs." -ForegroundColor Yellow
  }
  Write-Host "Upgrade finished. Pre-upgrade backup: $upgradeDir" -ForegroundColor Green
} catch {
  if ($service) { Start-Service -Name $serviceName -ErrorAction SilentlyContinue }
  throw
}
