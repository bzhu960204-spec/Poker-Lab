param(
  # Stops whatever listens on this port instead of the recorded start-prod run.
  [int]$Port = 0
)

# Stops what start-prod.ps1 started (recorded in .nutsight-prod-state.json) and everything it
# launched (npm, vite preview). Without a running start-prod on record, falls back to the port.

$ErrorActionPreference = 'Continue'

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptRoot 'tools\app-run.ps1')

Invoke-StopScript (Join-Path $scriptRoot '.nutsight-prod-state.json') $Port 5199 'start-prod' 'nutsight-prod-open'
