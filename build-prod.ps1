# Builds the production bundle (type-check + vite build) into apps/web/dist.
# Run this after changing code; start-prod.cmd serves the result.

$ErrorActionPreference = 'Stop'

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptRoot 'tools\app-run.ps1')

Install-NodeModulesIfMissing $scriptRoot

Write-Host "Building web app..."
Push-Location $scriptRoot
try {
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw "Build failed" }
} finally {
  Pop-Location
}

Write-Host ""
Write-Host "==============================================="
Write-Host " Production build ready"
Write-Host "   Output: $(Join-Path $scriptRoot 'apps\web\dist')"
Write-Host " Launch with start-prod.cmd"
Write-Host "==============================================="
