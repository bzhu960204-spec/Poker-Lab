param(
  [int]$Port = 5199,
  [switch]$StopExisting = $false,
  [switch]$NoBrowser = $false
)

# Starts the Vite dev server (apps/web, hot reload) in the foreground on a fixed port. Vite also
# runs the library API (apps/server, data in ~/Nutsight/nutsight.db) on port + 1000.
# Stop with Ctrl+C or .\stop-dev.ps1, which finds this run through .nutsight-dev-state.json.

$ErrorActionPreference = 'Stop'

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$stateFile  = Join-Path $scriptRoot '.nutsight-dev-state.json'
$appRun     = Join-Path $scriptRoot 'tools\app-run.ps1'
. $appRun

if ($StopExisting) {
  & (Join-Path $scriptRoot 'stop-dev.ps1')
  Start-Sleep -Milliseconds 500
  if (-not (Test-PortFree $Port)) { Stop-PortListeners @($Port); Start-Sleep -Milliseconds 500 }
}
Assert-PortAvailable $Port 'stop-dev.ps1'
Install-NodeModulesIfMissing $scriptRoot

$url = "http://localhost:$Port/"

Write-Host ""
Write-Host "=== Nutsight - Dev Start ===" -ForegroundColor Cyan
Write-Host "  URL : $url" -ForegroundColor Green
Write-Host "  Stop: Ctrl+C or .\stop-dev.ps1" -ForegroundColor DarkGray
Write-Host ""

Save-RunState $stateFile @{ port = $Port }
if (-not $NoBrowser) { Start-BrowserWhenReady 'nutsight-dev-open' $appRun $url }

Push-Location $scriptRoot
try {
  & npm.cmd run dev -w '@nutsight/web' -- --port $Port --strictPort
} finally {
  Pop-Location
  Get-Job -Name 'nutsight-dev-open' -ErrorAction SilentlyContinue | Remove-Job -Force -ErrorAction SilentlyContinue
  Remove-RunState $stateFile
  Write-Host "Dev server stopped." -ForegroundColor Yellow
}
