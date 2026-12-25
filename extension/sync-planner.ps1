<#
  Copy the planner from the website (wwwroot) into the extension, so both run the same code.

    .\sync-planner.ps1

  Always edit the planner in wwwroot, never the copies here. Then run this script (build.ps1 runs it
  for you) and reload the extension in edge://extensions.
#>
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$www = Join-Path (Split-Path -Parent $here) "wwwroot"
if (-not (Test-Path "$www\index.html")) { throw "Can't find the planner at $www" }

$files = @("app.css", "engine.js", "g4s-import.js", "notes-codes.js", "planner.js", "store.js", "img\sp-circle.svg", "img\q-white.svg")
New-Item -ItemType Directory -Force "$here\assets\img" | Out-Null
foreach ($f in $files) { Copy-Item "$www\assets\$f" "$here\assets\$f" -Force }
Copy-Item "$www\index.html" "$here\planner.html" -Force
Set-Content "$here\assets\GENERATED.txt" "These files are copied from ..\wwwroot by sync-planner.ps1 – edit them there, not here." -Encoding utf8NoBOM

# check the page loads nothing that wasn't copied
$html = Get-Content "$here\planner.html" -Raw
$missing = [regex]::Matches($html, '(?:src|href)="/(assets/[^"]+)"') | ForEach-Object { $_.Groups[1].Value } | Where-Object { -not (Test-Path (Join-Path $here $_)) }
if ($missing) { throw "planner.html uses files that aren't copied: $($missing -join ', ') – add them to sync-planner.ps1" }
"Planner copied into the extension ($($files.Count + 1) files)."
