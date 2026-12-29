param(
  [int]$Port = 5199,
  [switch]$Rebuild = $false,
  [switch]$StopExisting = $false,
  [switch]$NoBrowser = $false
)

# Serves the production build (apps/web/dist) and the library API from one Node process
# (apps/server; data in ~/Nutsight/nutsight.db). Builds first if dist is missing or -Rebuild
# is given. Stop with Ctrl+C or .\stop-prod.ps1.

$ErrorActionPreference = 'Stop'

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$distDir    = Join-Path $scriptRoot 'apps\web\dist'
$stateFile  = Join-Path $scriptRoot '.nutsight-prod-state.json'
$appRun     = Join-Path $scriptRoot 'tools\app-run.ps1'
. $appRun

if ($StopExisting) {
  & (Join-Path $scriptRoot 'stop-prod.ps1')
  Start-Sleep -Milliseconds 500
  if (-not (Test-PortFree $Port)) { Stop-PortListeners @($Port); Start-Sleep -Milliseconds 500 }
}
Assert-PortAvailable $Port 'stop-prod.ps1'

if ($Rebuild -or -not (Test-Path (Join-Path $distDir 'index.html'))) {
  Write-Host "Building production bundle (first run or -Rebuild)..."
  & (Join-Path $scriptRoot 'build-prod.ps1')
}
if (-not (Test-Path (Join-Path $distDir 'index.html'))) { throw "Build output not found: $distDir" }

$url = "http://localhost:$Port/"

Write-Host ""
Write-Host "==============================================="
Write-Host " Nutsight (prod) starting"
Write-Host "   URL   : $url"
Write-Host "   Dist  : $distDir"
Write-Host " Press Ctrl+C (or run .\stop-prod.ps1) to stop."
Write-Host "==============================================="
Write-Host ""

Save-RunState $stateFile @{ port = $Port }
if (-not $NoBrowser) { Start-BrowserWhenReady 'nutsight-prod-open' $appRun $url }

Push-Location $scriptRoot
try {
  & npm.cmd run start -w '@nutsight/server' -- --port $Port --web
} finally {
  Pop-Location
  Get-Job -Name 'nutsight-prod-open' -ErrorAction SilentlyContinue | Remove-Job -Force -ErrorAction SilentlyContinue
  Remove-RunState $stateFile
  Write-Host "Server stopped." -ForegroundColor Yellow
}
