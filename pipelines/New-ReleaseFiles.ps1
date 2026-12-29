<#
.SYNOPSIS
  Gathers the files of a GitHub Release: the versioned solution zips, the migration script, LICENSE,
  NOTICE and SHA256SUMS.txt.
.OUTPUTS
  The paths to attach.
#>
param(
  [Parameter(Mandatory)] [string] $ExportDir,
  [Parameter(Mandatory)] [string] $OutDir,
  [Parameter(Mandatory)] [string] $Version,
  [string[]] $Solutions = @('mlc_RulesEngine', 'mlc_RulesEngineScheduler')
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
New-Item -ItemType Directory -Force $OutDir | Out-Null

foreach ($solution in $Solutions) {
  foreach ($flavor in 'managed', 'unmanaged') {
    Copy-Item "$ExportDir/${solution}_$flavor.zip" "$OutDir/${solution}_${Version}_$flavor.zip"
  }
}
Copy-Item "$root/scripts/migrate/Migrate-FromAscentix.ps1" $OutDir
# sha256sum format with LF line endings, so downloaders can run `sha256sum -c SHA256SUMS.txt`.
$sums = Get-ChildItem $OutDir -File | Where-Object { $_.Extension -in '.zip', '.ps1' } | Sort-Object Name | ForEach-Object {
  '{0}  {1}' -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(), $_.Name
}
[IO.File]::WriteAllText((Join-Path (Resolve-Path $OutDir).Path 'SHA256SUMS.txt'), ($sums -join "`n") + "`n")
# The copies bundled into the release, not the repository's own.
Copy-Item "$root/distribution/LICENSE", "$root/distribution/NOTICE" $OutDir
(Get-ChildItem $OutDir -File | Sort-Object Name).FullName
