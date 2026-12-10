# Run by the installer (see close-running.iss) so an update can replace files that are in use.
# Only processes whose program file is one of this install's own files are stopped, each by process id.
#   Check    exit 1 and list them when something from this install is running
#   Prepare  stop them and move the program files aside (*.old); on failure put everything back
#   Restore  put the old files back (the install did not finish)
#   Cleanup  delete the old files (the install finished)
param(
  [Parameter(Mandatory = $true)][ValidateSet("Check", "Prepare", "Restore", "Cleanup")][string]$Mode,
  [Parameter(Mandatory = $true)][string]$Dir,
  [string]$Report,
  [int]$GraceSeconds = 8
)
$ErrorActionPreference = "Stop"

# the last two are the product's earlier names, which an upgrade removes
$names = "tinkerdeck.exe", "tdk.exe", "lite-commander.exe", "lcmd.exe"
$files = @($names | ForEach-Object { [IO.Path]::GetFullPath((Join-Path $Dir $_)) })
$ours = $files + @($files | ForEach-Object { "$_.old" })

function Get-Ours($paths) {
  $filter = ($names | ForEach-Object { "Name='$_' OR Name='$_.old'" }) -join " OR "
  @(Get-CimInstance Win32_Process -Filter $filter | Where-Object { $_.ExecutablePath -and ($paths -contains $_.ExecutablePath) })
}
function Describe($processes) { @($processes | ForEach-Object { "$($_.Name) (process $($_.ProcessId))" }) }

function Stop-Ours {
  foreach ($p in Get-Ours $ours) {
    # it may have exited meanwhile, or belong to someone else; what is left is checked below
    try { $live = Get-Process -Id $p.ProcessId; $live.Kill(); [void]$live.WaitForExit(5000) } catch { }
  }
}

function Restore-Old {
  foreach ($f in $files) {
    if (-not (Test-Path -LiteralPath "$f.old")) { continue }
    if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force }
    Rename-Item -LiteralPath "$f.old" -NewName (Split-Path -Leaf $f)
  }
}

function Fail($lines) {
  if ($Report) { [IO.File]::WriteAllText($Report, (@($lines) -join "`r`n")) }
  exit 1
}

try {
  switch ($Mode) {
    "Check" {
      $running = Get-Ours $files
      if ($running.Count) { Fail (Describe $running) }
    }
    "Prepare" {
      # the app starts the installer and then exits: give it the time to do that cleanly
      $app = $files[0]
      $until = (Get-Date).AddSeconds($GraceSeconds)
      while ((Get-Date) -lt $until -and (Get-Ours @($app)).Count) { Start-Sleep -Milliseconds 200 }

      # a helper can be started again by whatever launched it, so look more than once
      for ($try = 0; $try -lt 3; $try++) {
        Stop-Ours
        if (-not (Get-Ours $ours).Count) { break }
      }
      $left = Get-Ours $ours
      if ($left.Count) { Fail (Describe $left) }

      foreach ($f in $files) {
        if (-not (Test-Path -LiteralPath $f)) { continue }
        try {
          if (Test-Path -LiteralPath "$f.old") { Remove-Item -LiteralPath "$f.old" -Force }
          Rename-Item -LiteralPath $f -NewName ((Split-Path -Leaf $f) + ".old")
        } catch {
          Restore-Old
          Fail "$(Split-Path -Leaf $f) (the file is held open by another program, for example a virus scanner)"
        }
      }
      Stop-Ours
    }
    "Restore" { Restore-Old }
    "Cleanup" {
      foreach ($f in $files) { Remove-Item -LiteralPath "$f.old" -Force -ErrorAction SilentlyContinue }
    }
  }
} catch {
  Fail "$($_.Exception.Message)"
}
exit 0
