<#
  Package the Seat Planner extension for release.

    .\build.ps1                                                    # planner inside the extension (no website)
    .\build.ps1 -PlannerUrl https://seatplanner.yourschool.org/    # also allow the website, without asking
    .\build.ps1 -PlannerUrl https://… -Target hosted               # open classes in the website by default
    [-Version 1.1.1]

  Copies the planner from ..\wwwroot first (sync-planner.ps1), then zips the extension into
  dist\seat-planner-extension-<version>.zip for the Chrome Web Store / Edge Add-ons, or for IT.
  The development "key" and the optional permissions for testing / any website are removed:
  the stores give the extension its own fixed ID, and reviewers see only what it really uses.
#>
param(
  [string]$PlannerUrl,
  [ValidateSet("builtin", "hosted")][string]$Target = "builtin",
  [string]$Version
)
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
& "$here\sync-planner.ps1"

if ($Target -eq "hosted" -and -not $PlannerUrl) { throw "-Target hosted needs -PlannerUrl." }
$origin = $null
if ($PlannerUrl) {
  $u = [Uri]$PlannerUrl
  if ($u.Scheme -ne "https") { throw "The planner website must be served over https." }
  $origin = "https://$($u.Host)/*"
}

$stage = Join-Path $env:TEMP ("sp-ext-" + [guid]::NewGuid())
New-Item -ItemType Directory $stage | Out-Null
try {
  Get-ChildItem $here -Exclude test, dist, build.ps1, sync-planner.ps1, README.md | Copy-Item -Destination $stage -Recurse
  Remove-Item "$stage\assets\GENERATED.txt" -ErrorAction SilentlyContinue

  $m = Get-Content "$stage\manifest.json" -Raw | ConvertFrom-Json
  $m.PSObject.Properties.Remove("key")
  # Store builds ask for nothing they don't use: no "any website" or localhost permissions (options hides those settings).
  $m.PSObject.Properties.Remove("optional_host_permissions")
  if ($m.description.Length -gt 132) { throw "The manifest description is over the stores' 132-character limit." }
  if ($origin) { $m.host_permissions = @("https://*.go4schools.com/*", $origin) }
  if ($Version) { $m.version = $Version }
  $m | ConvertTo-Json -Depth 10 | Set-Content "$stage\manifest.json" -Encoding utf8NoBOM

  $cfg = Get-Content "$stage\config.js" -Raw
  $cfg = $cfg -replace 'target: "[^"]*"', ('target: "' + $Target + '"')
  if ($PlannerUrl) { $cfg = $cfg -replace 'plannerUrl: "[^"]*"', ('plannerUrl: "' + $u.AbsoluteUri + '"') }
  Set-Content "$stage\config.js" $cfg -Encoding utf8NoBOM -NoNewline

  New-Item -ItemType Directory -Force "$here\dist" | Out-Null
  $zip = "$here\dist\seat-planner-extension-$($m.version).zip"
  if (Test-Path $zip) { Remove-Item $zip }
  Compress-Archive -Path "$stage\*" -DestinationPath $zip
  "Built $zip (classes open in: $Target$(if ($PlannerUrl) { ", website: $($u.AbsoluteUri)" }))"
} finally {
  Remove-Item $stage -Recurse -Force
}
