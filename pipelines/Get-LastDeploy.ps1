<#
.SYNOPSIS
  Returns the last finished Deploy run on develop, passed or not.
.OUTPUTS
  An object with Sha and Succeeded, or nothing when no run has finished.
#>
param(
  [Parameter(Mandatory)] [string] $Repository,
  # Seam for tests: the run's conclusion and commit, separated by a tab.
  [scriptblock] $Api = {
    gh api "repos/$Repository/actions/workflows/deploy.yml/runs?branch=develop&status=completed&per_page=1" --jq '.workflow_runs[] | [.conclusion, .head_sha] | @tsv'
    if ($LASTEXITCODE -ne 0) { throw 'Could not read the earlier deploy runs.' }
  }
)
$ErrorActionPreference = 'Stop'
$run = & $Api | Select-Object -First 1
if ($run) {
  $conclusion, $sha = $run -split "`t"
  [pscustomobject]@{ Sha = $sha; Succeeded = $conclusion -eq 'success' }
}
