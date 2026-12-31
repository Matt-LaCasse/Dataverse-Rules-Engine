<#
.SYNOPSIS
  Refuses a release when the development environment does not hold this commit's plug-in and client.
.DESCRIPTION
  A release exports the development environment, which holds what develop last deployed.
#>
param(
  # The output of Get-LastDeploy.ps1.
  [Parameter(Mandatory)] [AllowNull()] [object] $Last,
  # Seam for tests: the files that differ between the deployed commit and this one.
  [scriptblock] $Changed = {
    git diff --name-only $Last.Sha HEAD
    if ($LASTEXITCODE -ne 0) { throw "Could not compare with the deployed commit $($Last.Sha)." }
  }
)
$ErrorActionPreference = 'Stop'
if (-not $Last -or -not $Last.Succeeded) {
  throw 'The last Deploy run on develop did not pass. Run Deploy on develop, then release.'
}
$files = @(& $Changed | Where-Object { $_ })
$undeployed = @($files | Where-Object { $plan = & "$PSScriptRoot/Get-DeployPlan.ps1" -Changed $_; $plan.Plugin -or $plan.Client })
if ($undeployed) {
  throw "The development environment was deployed from $($Last.Sha), which differs from this commit in: $($undeployed -join ', '). Merge develop and main, then release."
}
Write-Host "The development environment holds this commit's source (deployed from $($Last.Sha))."
