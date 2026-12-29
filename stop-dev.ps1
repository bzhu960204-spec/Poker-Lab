param(
  # Stops whatever listens on this port instead of the recorded start-dev run.
  [int]$Port = 0
)

# Stops what start-dev.ps1 started (recorded in .nutsight-dev-state.json) and everything it
# launched (npm, Vite). Without a running start-dev on record, falls back to the port.

$ErrorActionPreference = 'Continue'

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptRoot 'tools\app-run.ps1')

Invoke-StopScript (Join-Path $scriptRoot '.nutsight-dev-state.json') $Port 5199 'start-dev' 'nutsight-dev-open'
