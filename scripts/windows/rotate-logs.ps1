<#
Remove old HCF and PostgreSQL installer logs. Run manually or through normal Windows maintenance.
#>
param([string]$AppDir = 'C:\HCF-POS', [int]$KeepDays = 30)

$cutoff = (Get-Date).AddDays(-$KeepDays)
$logDir = Join-Path $AppDir 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
Get-ChildItem -LiteralPath $logDir -File -Filter '*.log' -ErrorAction SilentlyContinue |
  Where-Object { $_.LastWriteTime -lt $cutoff } |
  Remove-Item -Force
