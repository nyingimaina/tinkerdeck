# Tests for installer/close-running.ps1 and close-running.iss (no framework needed):
#   powershell -ExecutionPolicy Bypass -File scripts/close-running.tests.ps1
# Everything happens in a temp folder with stand-in programs; only processes started here are stopped.
# The installer part needs Inno Setup 6 and is reported as SKIPPED without it.
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$closer = Join-Path $repo "installer\close-running.ps1"

$script:failed = 0
$script:started = New-Object System.Collections.ArrayList
function Check($name, $ok) {
  if ($ok) { Write-Host "  ok   $name" } else { Write-Host "  FAIL $name" -ForegroundColor Red; $script:failed++ }
}

$root = Join-Path (Get-Item ([IO.Path]::GetTempPath())).FullName ("close-test-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force $root | Out-Null

# A stand-in program: leaves a mark when started; with "sleep" it stays running.
$stub = Join-Path $root "stub.exe"
Add-Type -OutputAssembly $stub -OutputType ConsoleApplication -TypeDefinition @"
using System; using System.IO; using System.Reflection;
public static class Stub {
  public static void Main(string[] args) {
    var me = Assembly.GetExecutingAssembly().Location;
    if (args.Length > 0 && args[0] == "sleep") { System.Threading.Thread.Sleep(120000); return; }
    File.WriteAllText(me + ".started", string.Join(" ", args));
  }
}
"@

function New-Install($name) {
  $d = Join-Path $root $name
  New-Item -ItemType Directory -Force $d | Out-Null
  foreach ($n in "tinkerdeck.exe", "tdk.exe") { Copy-Item $stub (Join-Path $d $n) }
  $d
}
function Run-Exe($path) {
  $p = Start-Process $path -ArgumentList "sleep" -PassThru -WindowStyle Hidden
  [void]$script:started.Add($p)
  Start-Sleep -Milliseconds 300
  $p
}
function Close-Running($mode, $dir) {
  $report = Join-Path $root "report.txt"
  if (Test-Path $report) { Remove-Item $report }
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $closer -Mode $mode -Dir $dir -Report $report -GraceSeconds 1 | Out-Null
  $text = if (Test-Path $report) { [IO.File]::ReadAllText($report) } else { "" }
  [pscustomobject]@{ Code = $LASTEXITCODE; Report = $text }
}

try {
  Write-Host "close-running.ps1"
  $dir = New-Install "Lite Commander"
  $other = New-Install "Lite Commander 2"     # same names, a similar path: not ours
  $app = Run-Exe (Join-Path $dir "tinkerdeck.exe")
  $mcp1 = Run-Exe (Join-Path $dir "tdk.exe")
  $mcp2 = Run-Exe (Join-Path $dir "tdk.exe")
  $stranger = Run-Exe (Join-Path $other "tdk.exe")

  $r = Close-Running "Check" $dir
  Check "check: says something is running" ($r.Code -eq 1)
  Check "check: names the program and its process id" ($r.Report -match "tdk\.exe \(process $($mcp1.Id)\)")
  Check "check: stops nothing" (-not $mcp1.HasExited)

  $r = Close-Running "Prepare" $dir
  Check "prepare: succeeds" ($r.Code -eq 0)
  Check "prepare: the app and every helper from this install are stopped" ($app.WaitForExit(3000) -and $mcp1.WaitForExit(3000) -and $mcp2.WaitForExit(3000))
  Check "prepare: the same program name elsewhere is left alone" (-not $stranger.HasExited)
  Check "prepare: files are moved aside so nothing can start them mid-update" ((-not (Test-Path "$dir\tdk.exe")) -and (Test-Path "$dir\tdk.exe.old") -and (Test-Path "$dir\tinkerdeck.exe.old"))

  $r = Close-Running "Restore" $dir
  Check "restore: the old version is back" ($r.Code -eq 0 -and (Test-Path "$dir\tdk.exe") -and (Test-Path "$dir\tinkerdeck.exe") -and -not (Test-Path "$dir\tdk.exe.old"))

  [void](Close-Running "Prepare" $dir)
  Set-Content "$dir\tdk.exe" "new" ; Set-Content "$dir\tinkerdeck.exe" "new"
  $r = Close-Running "Restore" $dir
  Check "restore: a half-written new version is replaced by the old one" ((Get-Item "$dir\tdk.exe").Length -eq (Get-Item $stub).Length)

  [void](Close-Running "Prepare" $dir)
  Copy-Item $stub "$dir\tdk.exe"; Copy-Item $stub "$dir\tinkerdeck.exe"
  $r = Close-Running "Cleanup" $dir
  Check "cleanup: old copies are removed, new files stay" ($r.Code -eq 0 -and -not (Test-Path "$dir\*.old") -and (Test-Path "$dir\tdk.exe"))

  # something holds tdk.exe in a way that cannot be closed from outside
  $hold = [IO.File]::Open("$dir\tdk.exe", "Open", "Read", "Read")
  try {
    $r = Close-Running "Prepare" $dir
    Check "blocked: reports failure" ($r.Code -eq 1)
    Check "blocked: says which file" ($r.Report -match "tdk\.exe")
    Check "blocked: the old version is left complete" ((Test-Path "$dir\tinkerdeck.exe") -and (Test-Path "$dir\tdk.exe") -and -not (Test-Path "$dir\*.old"))
  } finally { $hold.Close() }

  $r = Close-Running "Prepare" (Join-Path $root "nothing here")
  Check "fresh install: nothing to do" ($r.Code -eq 0)

  # ---------------------------------------------------------------- the real installer code
  $iscc = @(
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe",
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1

  Write-Host "tinkerdeck.iss wiring"
  $iss = Get-Content (Join-Path $repo "installer\tinkerdeck.iss") -Raw
  Check "includes the close-running code" ($iss -match '#include "close-running\.iss"')
  Check "marks a successful install" ($iss -match 'ssPostInstall[\s\S]{0,80}CloseRunningDone')
  Check "leaves closing to our code, not Restart Manager" ($iss -match '(?m)^CloseApplications=no')

  if (-not $iscc) { Write-Host "  SKIPPED installer runs: Inno Setup 6 not found" -ForegroundColor Yellow }
  else {
    Write-Host "close-running.iss in a throwaway installer"
    $payload = Join-Path $root "payload"; New-Item -ItemType Directory -Force $payload | Out-Null
    foreach ($n in "tinkerdeck.exe", "tdk.exe") { Copy-Item $stub "$payload\$n"; Add-Content "$payload\$n" "new-version" }
    & $iscc "/Q" "/O$root" "/DPayload=$payload" (Join-Path $PSScriptRoot "close-running.harness.iss")
    Check "harness compiles" ($LASTEXITCODE -eq 0)
    $setup = Join-Path $root "harness.exe"
    $newLength = (Get-Item "$payload\tdk.exe").Length

    function Run-Setup($dir) {
      $p = Start-Process $setup -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/CLOSEAPPLICATIONS", "/update=1", "/DIR=`"$dir`"" -PassThru
      [void]$script:started.Add($p)
      if (-not $p.WaitForExit(90000)) { throw "installer did not finish" }
      $p.ExitCode
    }

    $dir = New-Install "update ok"
    $app = Run-Exe "$dir\tinkerdeck.exe"; $mcp = Run-Exe "$dir\tdk.exe"
    $code = Run-Setup $dir
    Check "update with app and helper running: succeeds" ($code -eq 0)
    Check "update: both stopped" ($app.HasExited -and $mcp.HasExited)
    Check "update: new files are in place" ((Get-Item "$dir\tdk.exe").Length -eq $newLength -and (Get-Item "$dir\tinkerdeck.exe").Length -eq $newLength)
    Check "update: no leftovers" (-not (Test-Path "$dir\*.old"))

    $dir = New-Install "update blocked"
    $hold = [IO.File]::Open("$dir\tdk.exe", "Open", "Read", "Read")
    try {
      $code = Run-Setup $dir
      Check "blocked update: setup reports failure" ($code -ne 0)
      Check "blocked update: old files untouched" ((Get-Item "$dir\tdk.exe").Length -eq (Get-Item $stub).Length -and (Get-Item "$dir\tinkerdeck.exe").Length -eq (Get-Item $stub).Length)
      Start-Sleep -Seconds 2
      Check "blocked update: the old app is started again" (Test-Path "$dir\tinkerdeck.exe.started")
    } finally { $hold.Close() }
  }
}
finally {
  foreach ($p in $script:started) { if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; [void]$p.WaitForExit(3000) } }
  Remove-Item $root -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failed) { Write-Host "$($script:failed) FAILED" -ForegroundColor Red; exit 1 }
Write-Host "all passed"
