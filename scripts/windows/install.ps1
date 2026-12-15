<# 
Home Comfort POS - main-PC installer (Phase 11).
Run once as administrator. This script does not change Windows user accounts or power settings.

Database accounts: you type a password for PostgreSQL's superuser ("postgres") while installing.
WRITE IT DOWN and keep it with the Owner: it is never stored on this PC, and only a restore asks for
it. The app uses its own account "hcf_app" (not a superuser; owns only the hcf_pos database), whose
random password is kept in the protected .env file.
Unattended install (tests): set $env:HCF_PG_SUPERPASSWORD first instead of typing it.
Works in the Windows PowerShell 5.1 that comes with Windows 11 (and in PowerShell 7):
  powershell -ExecutionPolicy Bypass -File .\scripts\windows\install.ps1 ...
(-ExecutionPolicy Bypass applies to this one run only; no Windows setting is changed.)
#>
param(
  [Parameter(Mandatory = $true)][string]$PackageDir,
  [Parameter(Mandatory = $true)][string]$PostgreSQLInstaller,
  [string]$AppDir = 'C:\HCF-POS',
  [string]$PgDataDir = 'C:\HCF-POS\PostgreSQL',
  # No default: the shop's first invoice number is never guessed (CLAUDE.md rule 5).
  [Parameter(Mandatory = $true)][ValidateRange(1, 999999999)][int]$StartingInvoiceNumber,
  [string]$NodeInstaller = '',
  [Parameter(Mandatory = $true)][string]$ShopLanCidrs,
  # Optional email (Phase 06). The SMTP password is asked for while installing (never typed on the
  # command line) and goes only into the protected .env.
  [string]$SmtpHost = '',
  [int]$SmtpPort = 587,
  [string]$SmtpUser = '',
  [string]$SmtpFrom = ''
)

$ErrorActionPreference = 'Stop'
$lanCidrs = $ShopLanCidrs.Split(',') | ForEach-Object { $_.Trim() }
foreach ($cidr in $lanCidrs) {
  if ($cidr -notmatch '^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)/(?:[0-9]|[12]\d|3[0-2])$') {
    throw "Invalid shop LAN CIDR '$cidr'. Use an exact subnet such as 192.168.1.0/24, never guest Wi-Fi."
  }
}
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Right-click PowerShell and choose Run as administrator.'
}
if ([Environment]::OSVersion.Version.Major -lt 10) { throw 'Windows 10 or 11 is required.' }
if (-not (Test-Path -LiteralPath $PackageDir)) { throw "Package folder not found: $PackageDir" }
if (-not (Test-Path -LiteralPath $PostgreSQLInstaller)) { throw "PostgreSQL installer not found: $PostgreSQLInstaller" }

function New-RandomPassword([int]$bytes = 32) {
  $b = New-Object byte[] $bytes
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  # [Convert]::ToHexString does not exist in Windows PowerShell 5.1 (.NET Framework).
  ([BitConverter]::ToString($b) -replace '-', '').ToLowerInvariant()
}

function Find-AppService {
  # The app's Windows service, registered by node-windows (display name "HCF-POS").
  Get-Service -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -eq 'HCF-POS' -or $_.Name -like 'hcfpos*' } | Select-Object -First 1
}
# Its real name is read after registering (node-windows decides it; the display name is HCF-POS).
$serviceName = 'hcfpos'
$serviceAccount = "NT SERVICE\$serviceName"

Write-Host 'Installing Home Comfort POS...' -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $AppDir, $PgDataDir, (Join-Path $AppDir 'backups'), (Join-Path $AppDir 'usb') | Out-Null
& icacls.exe $AppDir /inheritance:r /grant:r 'SYSTEM:(OI)(CI)(F)' 'BUILTIN\Administrators:(OI)(CI)(F)' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not restrict the application folder during installation.' }

if ($NodeInstaller -and -not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
  Start-Process msiexec.exe -ArgumentList "/i `"$NodeInstaller`" /qn /norestart" -Wait
  # The new PATH is in the registry, not in this PowerShell window yet.
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
    [Environment]::GetEnvironmentVariable('Path', 'User')
}
$node = (Get-Command node.exe -ErrorAction SilentlyContinue)
if (-not $node) { throw 'Node.js 22 is required. Pass -NodeInstaller C:\path\to\node.msi.' }

function Read-SuperPassword {
  if ($env:HCF_PG_SUPERPASSWORD) { return $env:HCF_PG_SUPERPASSWORD }
  while ($true) {
    $a = Read-Host 'Choose a password for the PostgreSQL superuser "postgres" (at least 12 characters; nothing is shown)' -AsSecureString
    $b = Read-Host 'Type it again' -AsSecureString
    $pa = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($a))
    $pb = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($b))
    if ($pa -ne $pb) { Write-Host 'The two passwords are not the same. Try again.' -ForegroundColor Yellow; continue }
    if ($pa.Length -lt 12) { Write-Host 'Use at least 12 characters.' -ForegroundColor Yellow; continue }
    if ($pa -match '["\s]') { Write-Host 'Do not use spaces or quotation marks.' -ForegroundColor Yellow; continue }
    return $pa
  }
}

Write-Host 'Installing PostgreSQL 16...' -ForegroundColor Cyan
# The superuser password: typed now, written down by the installer person, never stored.
$superPassword = Read-SuperPassword
# The app's own account (not a superuser): a random password, kept only in the protected .env.
$appRole = 'hcf_app'
$appPassword = New-RandomPassword 32
if ([IO.Path]::GetExtension($PostgreSQLInstaller) -ine '.exe') {
  throw 'Use the official PostgreSQL 16 Windows .exe installer.'
}
# The PostgreSQL installer's own trace goes to TEMP, so a failure can be explained.
$pgTrace = Join-Path $env:TEMP 'hcf-postgresql-install.log'
$pgInstallerExit = (Start-Process -FilePath $PostgreSQLInstaller -ArgumentList @('--mode', 'unattended',
  # The PostgreSQL (BitRock) installer wants "--option value", never "--option=value".
  '--unattendedmodeui', 'none', '--superpassword', $superPassword, '--serverport', '5432',
  '--prefix', '"C:\Program Files\PostgreSQL\16"', '--datadir', "`"$PgDataDir`"",
  '--debuglevel', '2', '--debugtrace', "`"$pgTrace`"") -Wait -PassThru `
  -RedirectStandardOutput "$pgTrace.out" -RedirectStandardError "$pgTrace.err").ExitCode
if ($pgInstallerExit -ne 0) {
  # Show the end of the installer's logs (its trace and its own install-postgresql.log).
  @(Get-Item $pgTrace, "$pgTrace.out", "$pgTrace.err" -ErrorAction SilentlyContinue) +
    @(Get-ChildItem $env:TEMP -Filter '*postgres*.log' -ErrorAction SilentlyContinue) |
    Where-Object { $_ } | Sort-Object FullName -Unique | ForEach-Object {
      Write-Host "--- $($_.FullName)" -ForegroundColor Yellow
      Get-Content $_.FullName -Tail 60
    }
  throw "PostgreSQL installer exited with code $pgInstallerExit (see the log above)."
}

$pgBin = 'C:\Program Files\PostgreSQL\16\bin'
if (-not (Test-Path (Join-Path $pgBin 'psql.exe'))) { throw "PostgreSQL 16 was not installed at $pgBin." }
$pgService = Get-CimInstance Win32_Service | Where-Object { $_.Name -like 'postgresql-x64-16*' } | Select-Object -First 1
if (-not $pgService) { throw 'The PostgreSQL 16 Windows service was not found.' }
$null = & sc.exe config $pgService.Name start= auto
if ($LASTEXITCODE -ne 0) { throw 'Could not configure PostgreSQL to start at boot.' }
$null = & sc.exe failure $pgService.Name reset= 86400 actions= restart/5000/restart/10000/restart/30000
if ($LASTEXITCODE -ne 0) { throw 'Could not configure PostgreSQL restart-on-failure.' }
& icacls.exe $PgDataDir /inheritance:r /grant:r "$($pgService.StartName):(OI)(CI)(F)" `
  'SYSTEM:(OI)(CI)(F)' 'BUILTIN\Administrators:(OI)(CI)(F)' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not protect the PostgreSQL data folder.' }
Start-Service -Name $pgService.Name
(Get-Service -Name $pgService.Name).WaitForStatus(
  [System.ServiceProcess.ServiceControllerStatus]::Running,
  [TimeSpan]::FromSeconds(60)
)

Copy-Item -Recurse -Force (Join-Path $PackageDir '*') $AppDir
New-Item -ItemType Directory -Force -Path (Join-Path $AppDir 'data'), (Join-Path $AppDir 'secrets'),
  (Join-Path $AppDir 'logs') | Out-Null

$smtp = ''
if ($SmtpHost) {
  $secure = Read-Host "SMTP password for $SmtpUser (nothing is shown while typing)" -AsSecureString
  $smtpPassword = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
  $smtp = "SMTP_HOST=$SmtpHost`nSMTP_PORT=$SmtpPort`nSMTP_USER=$SmtpUser`nSMTP_PASS=$smtpPassword`nSMTP_FROM=$SmtpFrom`n"
  $smtpPassword = $null
}

$envFile = @"
NODE_ENV=production
DATABASE_URL=postgresql://${appRole}:$appPassword@127.0.0.1:5432/hcf_pos?schema=public
API_PORT=3000
LOG_LEVEL=info
COOKIE_SECURE=https-only
SHOP_LAN_CIDRS=$ShopLanCidrs
DATA_DIR=$AppDir\data
BACKUP_DIR=$AppDir\backups
SECRETS_DIR=$AppDir\secrets
PG_BIN_DIR=$pgBin
PG_DOCKER_CONTAINER=
PLAYWRIGHT_BROWSERS_PATH=$AppDir\browsers
JOBS_ENABLED=true
ADDRESS_SUGGEST_URL=https://photon.komoot.io
"@
$envFile = $envFile + "`n" + $smtp
$envPath = Join-Path $AppDir '.env'
# UTF-8 WITHOUT a byte-order mark: Windows PowerShell 5.1's "Set-Content -Encoding utf8" adds one,
# and Node then does not see the first line (NODE_ENV=production).
[IO.File]::WriteAllText($envPath, $envFile, (New-Object Text.UTF8Encoding $false))
& icacls.exe $envPath /inheritance:r /grant:r 'SYSTEM:(F)' 'BUILTIN\Administrators:(F)' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not protect the database password file.' }
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $AppDir 'browsers'
$playwrightCli = Join-Path $AppDir 'apps\api\node_modules\playwright-core\cli.js'
& $node.Source $playwrightCli install chromium
if ($LASTEXITCODE -ne 0) { throw 'Installing Chromium for PDF printing failed.' }

if (Find-AppService) {
  throw "The HCF-POS service already exists. Use the upgrade script instead of reinstalling."
}
& $node.Source (Join-Path $PSScriptRoot 'register-service.mjs') $AppDir
if ($LASTEXITCODE -ne 0) { throw 'Registering the HCF-POS service failed.' }
# node-windows reports "registered" even when its service wrapper failed: check Windows itself.
$svc = $null
for ($i = 0; $i -lt 30 -and -not $svc; $i++) { $svc = Find-AppService; if (-not $svc) { Start-Sleep -Seconds 2 } }
if (-not $svc) {
  $wrapper = Get-ChildItem (Join-Path $AppDir 'apps\api\dist\daemon') -Filter '*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($wrapper) {
    Write-Host "Registering with the service wrapper directly: $($wrapper.FullName)"
    & $wrapper.FullName install 2>&1 | Out-String | Write-Host
    $svc = Find-AppService
  }
}
if (-not $svc) { throw 'The HCF-POS Windows service was not created (see the messages above).' }
$serviceName = $svc.Name
$serviceAccount = "NT SERVICE\$serviceName"
Write-Host "Windows service: $serviceName"
# A virtual service account has no password (and Windows PowerShell 5.1 drops an empty '' argument).
$out = & sc.exe config $serviceName obj= $serviceAccount start= auto
if ($LASTEXITCODE -ne 0) { throw "Could not set the HCF-POS virtual service account: $out" }
$null = & sc.exe config $serviceName depend= $pgService.Name
if ($LASTEXITCODE -ne 0) { throw 'Could not order the API service after PostgreSQL.' }
$null = & sc.exe sidtype $serviceName unrestricted
if ($LASTEXITCODE -ne 0) { throw 'Could not enable the HCF-POS service security identity.' }
$null = & sc.exe failure $serviceName reset= 86400 actions= restart/5000/restart/10000/restart/30000
if ($LASTEXITCODE -ne 0) { throw 'Could not configure HCF-POS restart-on-failure.' }

# The app's database account and the shop database (scripts\windows\app-role.sql), made with the
# superuser. From here on everything (migrations, the app, nightly backups) uses the app account.
$psql = Join-Path $pgBin 'psql.exe'
$env:PGPASSWORD = $superPassword
try {
  & $psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -q `
    -v "app_role=$appRole" -v 'app_db=hcf_pos' -v "app_password=$appPassword" `
    -f (Join-Path $PSScriptRoot 'app-role.sql')
  if ($LASTEXITCODE -ne 0) { throw 'Creating the app database account and the hcf_pos database failed.' }
} finally {
  $env:PGPASSWORD = $null
  $superPassword = $null
}
Push-Location (Join-Path $AppDir 'apps\api')
& .\node_modules\.bin\prisma.cmd migrate deploy
if ($LASTEXITCODE -ne 0) { throw 'Database migrations failed.' }
& $node.Source dist\seed\seed-cli.js --base-only --invoice-start=$StartingInvoiceNumber
if ($LASTEXITCODE -ne 0) { throw 'Base seed failed.' }
Pop-Location

# Protect app secrets and uploaded data from normal Windows users.
$aclTargets = @(
  (Join-Path $AppDir '.env'),
  (Join-Path $AppDir 'secrets'),
  (Join-Path $AppDir 'data'),
  (Join-Path $AppDir 'backups'),
  (Join-Path $AppDir 'logs'),
  $PgDataDir
)
foreach ($target in $aclTargets) {
  if (Test-Path -LiteralPath $target) {
    $grant = if ($target -eq $PgDataDir) {
      @("$($pgService.StartName):(OI)(CI)(F)", 'SYSTEM:(OI)(CI)(F)', 'BUILTIN\Administrators:(OI)(CI)(F)')
    } elseif (Test-Path -LiteralPath $target -PathType Leaf) {
      # A file (.env): no folder inheritance flags.
      @("${serviceAccount}:(R)", 'SYSTEM:(F)', 'BUILTIN\Administrators:(F)')
    } else {
      @("${serviceAccount}:(OI)(CI)(F)", 'SYSTEM:(OI)(CI)(F)', 'BUILTIN\Administrators:(OI)(CI)(F)')
    }
    & icacls.exe $target /inheritance:r /grant:r $grant | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Could not apply protected permissions to $target." }
  }
}
& icacls.exe $AppDir /inheritance:r /grant:r 'SYSTEM:(OI)(CI)(F)' "${serviceAccount}:(OI)(CI)(RX)" 'BUILTIN\Administrators:(OI)(CI)(F)' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not protect the application folder.' }

$ruleName = 'HCF-POS Shop LAN'
Remove-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Action Allow -Protocol TCP `
  -LocalPort 3000 -RemoteAddress $lanCidrs | Out-Null

Start-Service -Name $serviceName

Write-Host ''
Write-Host 'Installation finished.' -ForegroundColor Green
Write-Host "Open http://$(hostname):3000 and finish the first-run setup."
Write-Host "Windows service: $serviceName (shown as HCF-POS in Services)"
Write-Host 'Invoice sequence will start at:' $StartingInvoiceNumber
Write-Host 'Keep the PostgreSQL superuser password you typed in a safe place: only a restore asks for it.' -ForegroundColor Yellow
