# Shared by start-dev.ps1 / stop-dev.ps1 / start-prod.ps1 / stop-prod.ps1 (dot-sourced).
#
# Each start script records its own PID and start time in a state file; the matching stop
# script ends exactly that process tree. The start time guards against a PID that Windows
# has since given to another process.

function Test-PortFree([int]$Port) {
  <# Nothing listens on the port and it can actually be bound: Windows can reserve ports
     (e.g. Hyper-V ranges) that nobody listens on but nobody may use. #>
  if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { return $false }
  try {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
    $listener.Start()
    $listener.Stop()
    return $true
  } catch {
    return $false
  }
}

function Assert-PortAvailable([int]$Port, [string]$StopScript) {
  <# Keep the app on its usual port so bookmarks keep working (and so an old in-browser copy of the
     library, which is scoped to the origin, is still found for its one-time move into the database). #>
  if (Test-PortFree $Port) { return }
  $owners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique)
  $ownerText = if ($owners) { " (PID $($owners -join ', '))" } else { '' }
  throw ("Port $Port is already in use$ownerText. Run .\$StopScript, or pass -StopExisting.")
}

function Test-HttpResponds([string]$Url) {
  try {
    Invoke-WebRequest $Url -UseBasicParsing -TimeoutSec 3 | Out-Null
    return $true
  } catch {
    return $false
  }
}

function Install-NodeModulesIfMissing([string]$Root) {
  if (Test-Path (Join-Path $Root 'node_modules')) { return }
  Write-Host "node_modules not found, running npm install..." -ForegroundColor Yellow
  Push-Location $Root
  try {
    # npm.cmd, not npm: npm resolves to npm.ps1, which the execution policy may refuse to run.
    & npm.cmd install
    if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
  } finally {
    Pop-Location
  }
}

function Start-BrowserWhenReady([string]$JobName, [string]$AppRun, [string]$Url) {
  <# Opens $Url in the default browser once it responds (background job). #>
  Start-Job -Name $JobName -ScriptBlock {
    param([string]$AppRun, [string]$Url)
    . $AppRun
    for ($i = 0; $i -lt 120; $i++) {
      if (Test-HttpResponds $Url) { Start-Process $Url; break }
      Start-Sleep -Seconds 1
    }
  } -ArgumentList $AppRun, $Url | Out-Null
}

function Save-RunState([string]$Path, [hashtable]$Values) {
  <# Records this process (PID + start time) with $Values, for the matching stop script. #>
  $self = Get-Process -Id $PID
  $state = @{ pid = $PID; startTicks = $self.StartTime.ToUniversalTime().Ticks; startedAt = (Get-Date).ToString('o') }
  foreach ($key in $Values.Keys) { $state[$key] = $Values[$key] }
  $state | ConvertTo-Json | Set-Content -Path $Path -Encoding UTF8
}

function Read-RunState([string]$Path) {
  <# The recorded state with .running = whether that very process is still alive; $null if
     there is no (readable) state file. #>
  if (-not (Test-Path $Path)) { return $null }
  try { $state = Get-Content $Path -Raw | ConvertFrom-Json } catch { return $null }
  $running = $false
  if ($state.pid) {
    $process = Get-Process -Id ([int]$state.pid) -ErrorAction SilentlyContinue
    $running = [bool]($process -and $process.StartTime.ToUniversalTime().Ticks -eq [long]$state.startTicks)
  }
  $state | Add-Member -NotePropertyName running -NotePropertyValue $running -Force
  return $state
}

function Remove-RunState([string]$Path) {
  <# Removes the state file if it describes this process (a newer run may have replaced it). #>
  $state = Read-RunState $Path
  if ($state -and [int]$state.pid -eq $PID) { Remove-Item $Path -ErrorAction SilentlyContinue }
}

function Get-ProcessTreeIds([int]$RootId) {
  <# $RootId and all its descendants. A child counts only if it is not older than its
     parent: ParentProcessId may name a PID that has since been reused. #>
  $created = @{}
  $children = @{}
  foreach ($p in Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate) {
    $created[[int]$p.ProcessId] = $p.CreationDate
    $parent = [int]$p.ParentProcessId
    if (-not $children.ContainsKey($parent)) { $children[$parent] = New-Object System.Collections.Generic.List[int] }
    $children[$parent].Add([int]$p.ProcessId)
  }
  $ids = New-Object System.Collections.Generic.List[int]
  $queue = New-Object System.Collections.Generic.Queue[int]
  $queue.Enqueue($RootId)
  while ($queue.Count) {
    $id = $queue.Dequeue()
    if ($ids.Contains($id)) { continue }
    $ids.Add($id)
    if (-not $children.ContainsKey($id)) { continue }
    foreach ($child in $children[$id]) {
      if ($child -ne $id -and $created[$child] -ge $created[$id]) { $queue.Enqueue($child) }
    }
  }
  return $ids.ToArray()
}

function Stop-ProcessTree([int]$RootId) {
  <# Stops $RootId and everything it started (npm, node/Vite). #>
  $ids = @(Get-ProcessTreeIds $RootId)
  [array]::Reverse($ids)
  foreach ($id in $ids) {
    try {
      Stop-Process -Id $id -Force -ErrorAction Stop
    } catch [Microsoft.PowerShell.Commands.ProcessCommandException] {
      # Already gone: it exited along with its parent.
    }
  }
  return $ids.Count
}

function Stop-PortListeners([int[]]$Ports) {
  <# Fallback when no running start script is recorded: stops whatever listens on the ports. #>
  foreach ($port in $Ports) {
    $connections = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if (-not $connections) {
      Write-Host "No listening process on port $port"
      continue
    }
    foreach ($processId in @($connections | Select-Object -ExpandProperty OwningProcess -Unique)) {
      try {
        Stop-Process -Id $processId -Force -ErrorAction Stop
        Write-Host "Stopped process $processId on port $port"
      } catch {
        Write-Host "Failed to stop process $processId on port ${port}: $($_.Exception.Message)"
      }
    }
  }
}

function Invoke-StopScript([string]$StateFile, [int]$Port, [int]$DefaultPort, [string]$Label, [string]$BrowserJob) {
  <# Shared body of stop-dev.ps1 / stop-prod.ps1. $Port > 0 forces stopping by port. #>
  $state = Read-RunState $StateFile
  if ($Port -le 0 -and $state -and $state.running) {
    $count = Stop-ProcessTree ([int]$state.pid)
    Write-Host "Stopped $Label (PID $($state.pid), port $($state.port)): $count process(es)"
    Remove-Item $StateFile -ErrorAction SilentlyContinue
  } else {
    if ($Port -le 0) {
      $Port = if ($state -and $state.port) { [int]$state.port } else { $DefaultPort }
      Write-Host "No running $Label on record; stopping whatever listens on port $Port"
    }
    Stop-PortListeners @($Port)
    if ($state -and -not $state.running) { Remove-Item $StateFile -ErrorAction SilentlyContinue }
  }

  Get-Job -Name $BrowserJob -ErrorAction SilentlyContinue | ForEach-Object {
    Stop-Job  $_ -ErrorAction SilentlyContinue
    Remove-Job $_ -Force -ErrorAction SilentlyContinue
  }
}
