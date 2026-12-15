<#
Check the API and PostgreSQL services. Exit 0 only when both are running and /api/health is OK.
#>
param([string]$ApiUrl = 'http://127.0.0.1:3000/api/health')

# The app's service: display name HCF-POS (its name is chosen by node-windows).
$app = Get-Service -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -eq 'HCF-POS' -or $_.Name -like 'hcfpos*' } | Select-Object -First 1
$pg = Get-Service | Where-Object { $_.Name -like 'postgresql-x64-16*' } | Select-Object -First 1
if (-not $app -or $app.Status -ne 'Running') { exit 2 }
if (-not $pg -or $pg.Status -ne 'Running') { exit 3 }

try {
  $response = Invoke-RestMethod -Uri $ApiUrl -TimeoutSec 5
  if ($response.database -eq 'connected' -and $response.status -eq 'ok') {
    Write-Host 'HCF POS is healthy.'
    exit 0
  }
} catch {}
exit 4
