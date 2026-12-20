<#
Windows install smoke test (GitHub Actions, windows-latest, Windows PowerShell 5.1).

On a clean runner, the way the main PC is set up: the package is checked (Windows password library,
  nothing from the build machine) -> install.ps1 (real PostgreSQL 16 installer, unattended) ->
  health.ps1 -> checks (service starts at boot, folders locked, app database account is not a
  superuser) -> first Owner + sign-in over HTTP -> backup -> upgrade.ps1 (backup first) ->
  restore.ps1 into a fresh database -> sign-in again, the data from the backup is back -> a sale and
  its invoice PDF -> the sign-in limit is on.

Never run this on the shop's PC: it installs services and creates a test Owner.
#>
param(
  [Parameter(Mandatory = $true)][string]$Package,
  [Parameter(Mandatory = $true)][string]$PgInstaller
)

$ErrorActionPreference = 'Stop'
$AppDir = 'C:\HCF-POS'
$Base = 'http://127.0.0.1:3000/api'
$H = @{ 'X-HCF-Request' = '1' }
$Script:failures = 0

function Step([string]$text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Check([bool]$ok, [string]$what) {
  if ($ok) { Write-Host "  ok   $what" -ForegroundColor Green }
  else { Write-Host "  FAIL $what" -ForegroundColor Red; $Script:failures++ }
}
function Run-Script([string]$file, [string[]]$scriptArgs) {
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $file @scriptArgs
  if ($LASTEXITCODE -ne 0) { throw "$(Split-Path $file -Leaf) failed with exit code $LASTEXITCODE" }
}
function Wait-Healthy([int]$seconds = 180) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $AppDir 'scripts\windows\health.ps1') | Out-Null
    if ($LASTEXITCODE -eq 0) { return $true }
    Start-Sleep -Seconds 3
  }
  return $false
}
function Json($o) { $o | ConvertTo-Json -Depth 5 }
function Post([string]$path, $body, $session) {
  $p = @{ Uri = "$Base$path"; Method = 'Post'; Headers = $H; ContentType = 'application/json'; Body = (Json $body) }
  if ($session) { $p.WebSession = $session }
  Invoke-RestMethod @p
}
function Sign-In {
  $s = $null
  Invoke-RestMethod -Uri "$Base/auth/sign-in" -Method Post -Headers $H -ContentType 'application/json' `
    -Body (Json @{ username = 'owner'; password = 'Owner-pass-2026' }) -SessionVariable s | Out-Null
  return $s
}
function Business([string]$name) {
  @{ businessName = $name; addressLine = '4504 1st Street SE'; city = 'Calgary'; province = 'AB';
     postalCode = 'T2G 2L3'; phone = '403-481-1717'; email = $null; gstNumber = '123456789 RT0001';
     returnPolicyText = 'Policy'; thankYouText = $null; timeZone = 'America/Edmonton' }
}
function Env-Map {
  $m = @{}
  Get-Content (Join-Path $AppDir '.env') | Where-Object { $_ -match '=' } | ForEach-Object {
    $pair = $_ -split '=', 2; $m[$pair[0].Trim()] = $pair[1].Trim()
  }
  return $m
}
function Psql-As-App([string]$database, [string]$sql) {
  $url = [Uri](((Env-Map)['DATABASE_URL'] -split '\?', 2)[0])
  $user, $password = $url.UserInfo -split ':', 2
  $env:PGPASSWORD = [Uri]::UnescapeDataString($password)
  # psql's refusals arrive on stderr: expected here, so they must not stop the script.
  $ErrorActionPreference = 'Continue'
  try {
    $out = & 'C:\Program Files\PostgreSQL\16\bin\psql.exe' -h 127.0.0.1 -U $user -d $database -tAc $sql 2>&1
    return @{ code = $LASTEXITCODE; out = ($out | Out-String) }
  } finally { $env:PGPASSWORD = $null }
}

# The superuser password: typed by the person installing; here it comes from the environment.
$env:HCF_PG_SUPERPASSWORD = 'Ci-Super-' + [guid]::NewGuid().ToString('N')

Step 'The runner before installing'
Get-Service | Where-Object { $_.Name -like 'postgresql*' } | Format-Table Name, Status, StartType -AutoSize | Out-String | Write-Host
Get-NetTCPConnection -LocalPort 5432 -State Listen -ErrorAction SilentlyContinue | Format-Table -AutoSize | Out-String | Write-Host

$pgFile = Get-Item $PgInstaller
Write-Host "PostgreSQL installer: $($pgFile.Length) bytes"
$sig = Get-AuthenticodeSignature $PgInstaller
Write-Host "Signature: $($sig.Status) $($sig.SignerCertificate.Subject)"
$v = Start-Process -FilePath $PgInstaller -ArgumentList '--version' -Wait -PassThru `
  -RedirectStandardOutput "$env:TEMP\pgver.out" -RedirectStandardError "$env:TEMP\pgver.err"
Write-Host "--version exit $($v.ExitCode):"; Get-Content "$env:TEMP\pgver.out", "$env:TEMP\pgver.err" -ErrorAction SilentlyContinue

Step 'The package (what goes on the USB stick)'
$api = Join-Path $Package 'apps\api'
Check (Test-Path (Join-Path $api 'node_modules\@node-rs\argon2-win32-x64-msvc')) 'it has the Windows password library (argon2 win32-x64)'
Check (-not (Test-Path (Join-Path $api 'node_modules\@node-rs\argon2-darwin-x64'))) 'it has no Mac-only password library'
foreach ($local in @('.env', 'data', 'backups', 'secrets', 'test')) {
  Check (-not (Test-Path (Join-Path $api $local))) "it carries no $local from the build machine"
}
Check (Test-Path (Join-Path $Package 'apps\web\dist\index.html')) 'it has the built screens'
Check (Test-Path (Join-Path $Package 'scripts\windows\install.ps1')) 'it has the install scripts'
Check ((Get-Content (Join-Path $Package 'PACKAGE.txt') -Raw) -match 'Commit: ') 'PACKAGE.txt names the commit'
Check ((Test-Path (Join-Path $Package 'RESTORE.md')) -and (Test-Path (Join-Path $Package 'GO-LIVE-CHECKLIST.md'))) 'it has RESTORE.md and GO-LIVE-CHECKLIST.md'

Step 'install.ps1 (unattended, real PostgreSQL 16)'
Run-Script (Join-Path $Package 'scripts\windows\install.ps1') @(
  '-PackageDir', $Package, '-PostgreSQLInstaller', $PgInstaller,
  '-StartingInvoiceNumber', '1001', '-ShopLanCidrs', '10.0.0.0/8')

Check (Test-Path (Join-Path $AppDir 'INSTALLED.txt')) 'the installer finished only after the app answered its health check'

Step 'health.ps1'
Check (Wait-Healthy) 'the app and PostgreSQL run and /api/health says ok'

Step 'Services start at boot, restart after a crash'
$svc = Get-CimInstance Win32_Service | Where-Object { $_.DisplayName -eq 'HCF-POS' } | Select-Object -First 1
$AppService = $svc.Name
Write-Host "  (service name: $AppService)"
Check ($svc -and $svc.StartMode -eq 'Auto') 'the app service starts automatically at boot'
Check ($svc.StartName -eq "NT SERVICE\$AppService") "it runs as its own virtual account (got $($svc.StartName))"
$pg = Get-CimInstance Win32_Service | Where-Object { $_.Name -like 'postgresql-x64-16*' } | Select-Object -First 1
Check ($pg -and $pg.StartMode -eq 'Auto') 'PostgreSQL 16 starts automatically at boot'
$failure = (& sc.exe qfailure $AppService | Out-String)
Check ($failure -match 'RESTART') 'the app service restarts after a crash'

Step 'Folders are not readable by normal Windows users'
foreach ($target in @('.env', 'data', 'backups', 'secrets', 'logs', 'PostgreSQL')) {
  $acl = (& icacls.exe (Join-Path $AppDir $target) | Out-String)
  Check (-not ($acl -match 'BUILTIN\\Users|Everyone|Authenticated Users|\\Users:')) "$target has no Users / Everyone access"
}

Step 'The app database account'
$envMap = Env-Map
Check ($envMap['DATABASE_URL'] -match '^postgresql://hcf_app:') '.env uses the hcf_app account'
Check (-not ((Get-Content (Join-Path $AppDir '.env') -Raw).Contains($env:HCF_PG_SUPERPASSWORD))) 'the superuser password is not stored in .env'
Check ($envMap['NODE_ENV'] -eq 'production') '.env is read as production (no byte-order mark)'
Check ($envMap['ADDRESS_SUGGEST_URL'] -ne $null -and $envMap['ADDRESS_SUGGEST_URL'] -ne '') 'address suggestions are set in .env'
$r = Psql-As-App 'hcf_pos' 'CREATE ROLE intruder LOGIN'
Check ($r.code -ne 0 -and $r.out -match 'permission denied') 'hcf_app cannot create roles'
$r = Psql-As-App 'hcf_pos' 'CREATE DATABASE intruder'
Check ($r.code -ne 0 -and $r.out -match 'permission denied') 'hcf_app cannot create databases'
# Opening it must fail, and PostgreSQL itself must say the account has no right to connect (the words
# of the refusal come through stderr, which Windows PowerShell may break up, so they are only shown).
$open = Psql-As-App 'postgres' 'SELECT 1'
$right = Psql-As-App 'hcf_pos' "SELECT has_database_privilege(current_user, 'postgres', 'CONNECT')"
$closed = $open.code -ne 0 -and $right.code -eq 0 -and $right.out.Trim() -eq 'f'
Check $closed 'hcf_app cannot open the postgres database'
if (-not $closed) { Write-Host "       psql exit $($open.code): $($open.out.Trim()) / right to connect: $($right.out.Trim())" }
$r = Psql-As-App 'hcf_pos' 'SELECT rolsuper FROM pg_roles WHERE rolname = current_user'
Check ($r.code -eq 0 -and $r.out.Trim() -eq 'f') 'hcf_app is not a superuser'

Step 'First Owner and sign-in over plain HTTP'
Post '/setup/owner' @{ fullName = 'CI Owner'; username = 'owner'; password = 'Owner-pass-2026'; workstationName = 'PC-1'; business = (Business 'CI Shop') } | Out-Null
$session = Sign-In
$me = Invoke-RestMethod -Uri "$Base/me" -Headers $H -WebSession $session
Check ($me.user.fullName -eq 'CI Owner' -and $me.permissions -contains 'SETTINGS_MANAGE') 'signed in as the Owner'
Invoke-RestMethod -Uri "$Base/settings/business" -Method Put -Headers $H -ContentType 'application/json' `
  -Body (Json (Business 'Before backup')) -WebSession $session | Out-Null

Step 'Backup (made by the app, as the hcf_app account)'
Post '/backup/password' @{ password = 'Backup-pass-2026'; confirm = 'Backup-pass-2026' } $session | Out-Null
Post '/backup/run' @{} $session | Out-Null
$backup = Get-ChildItem (Join-Path $AppDir 'backups') -Recurse -Filter '*.hcfbak' | Sort-Object LastWriteTime | Select-Object -Last 1
Check ($null -ne $backup -and $backup.Length -gt 0) "a backup file was made ($($backup.FullName))"
Invoke-RestMethod -Uri "$Base/settings/business" -Method Put -Headers $H -ContentType 'application/json' `
  -Body (Json (Business 'After backup')) -WebSession $session | Out-Null

Step 'upgrade.ps1 (backup before migrations)'
Run-Script (Join-Path $AppDir 'scripts\windows\upgrade.ps1') @('-PackageDir', $Package)
$dump = Get-ChildItem $AppDir -Directory -Filter 'upgrade-backup-*' | ForEach-Object { Join-Path $_.FullName 'database.dump' } | Where-Object { Test-Path $_ } | Select-Object -First 1
Check ($null -ne $dump -and (Get-Item $dump).Length -gt 0) 'the upgrade made a database dump first'
Check (Wait-Healthy) 'healthy after the upgrade'

Step 'restore.ps1 into a fresh database (superuser password typed at run time)'
$env:HCF_BACKUP_PASSWORD = 'Backup-pass-2026'
Run-Script (Join-Path $AppDir 'scripts\windows\restore.ps1') @('-BackupFile', $backup.FullName, '-Replace', '-Force')
Remove-Item Env:\HCF_BACKUP_PASSWORD
Check (Wait-Healthy) 'healthy after the restore'
$session = Sign-In
$b = Invoke-RestMethod -Uri "$Base/settings/business" -Headers $H -WebSession $session
Check ($b.businessName -eq 'Before backup') "the data from the backup is back (got '$($b.businessName)')"
$r = Psql-As-App 'hcf_pos' 'SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database()'
Check ($r.code -eq 0 -and $r.out.Trim() -eq 'hcf_app') 'the restored database still belongs to hcf_app'
$acl = (& icacls.exe (Join-Path $AppDir 'data') | Out-String)
Check ($acl -match [regex]::Escape("NT SERVICE\$AppService") -and -not ($acl -match 'BUILTIN\\Users|Everyone')) 'the restored data folder has the app''s rights only'

Step 'A sale and its invoice PDF (Chromium printing on Windows)'
$customer = Post '/customers' @{ firstName = 'Test'; lastName = 'Customer'; phone = '(403) 555-0101'; type = 'REGULAR' } $session
$services = Invoke-RestMethod -Uri "$Base/sales/services" -Headers $H -WebSession $session
$assembly = $services | Where-Object { $_.name -eq 'Assembly' } | Select-Object -First 1
Check ($null -ne $assembly) 'the base services are there (Assembly)'
$sale = Post '/sales' @{ customerId = $customer.id; billDiscount = $null; deliveryCharge = '0';
  lines = @(@{ kind = 'SERVICE'; serviceId = $assembly.id; price = '75.00'; quantity = 1; discount = $null }) } $session
Check ($sale.number -eq 1001) "the first invoice has the starting number 1001 (got $($sale.number))"
Check ($sale.total -eq '78.75') "75.00 + GST 3.75 = 78.75 (got $($sale.total))"
$pdf = Join-Path $env:TEMP 'hcf-invoice.pdf'
try {
  Invoke-WebRequest -Uri "$Base/documents/invoice/$($sale.id).pdf" -Headers $H -WebSession $session -OutFile $pdf -UseBasicParsing
  $head = [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($pdf), 0, 5)
  Check ($head -eq '%PDF-' -and (Get-Item $pdf).Length -gt 10000) "the invoice PDF was made ($((Get-Item $pdf).Length) bytes)"
} catch {
  Check $false "the invoice PDF was made ($($_.Exception.Message))"
}
Write-Host '  (Chromium for PDFs:)'
Get-ChildItem (Join-Path $AppDir 'browsers') -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "       $($_.Name)" }
& icacls.exe (Join-Path $AppDir 'browsers') | Select-Object -First 4 | ForEach-Object { Write-Host "       $_" }

Step 'The sign-in limit is on in production'
$limited = $false
for ($i = 0; $i -lt 15 -and -not $limited; $i++) {
  try {
    Invoke-RestMethod -Uri "$Base/auth/sign-in" -Method Post -Headers $H -ContentType 'application/json' `
      -Body (Json @{ username = 'owner'; password = 'wrong' }) | Out-Null
  } catch {
    if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 429) { $limited = $true }
  }
}
Check $limited 'too many sign-ins from one PC are refused (429)'

Write-Host ''
if ($Script:failures -gt 0) {
  Write-Host "$($Script:failures) check(s) failed." -ForegroundColor Red
  Get-ChildItem (Join-Path $AppDir 'logs') -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Host "--- $($_.FullName)"; Get-Content $_.FullName -Tail 80
  }
  exit 1
}
Write-Host 'Windows install smoke test passed.' -ForegroundColor Green
