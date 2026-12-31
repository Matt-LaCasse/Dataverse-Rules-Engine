# Tests pipelines/Get-LastDeploy.ps1 and Assert-DeployedSource.ps1.
$ErrorActionPreference = 'Stop'
$pipelines = Join-Path $PSScriptRoot '../../pipelines'
function Assert($Condition, $Message) { if (!$Condition) { throw $Message } }

$last = & "$pipelines/Get-LastDeploy.ps1" -Repository owner/repo -Api { "success`tabc123" }
Assert ($last.Succeeded -and $last.Sha -eq 'abc123') 'A passed run is the last good deploy'
foreach ($conclusion in 'failure', 'cancelled', 'timed_out') {
  $last = & "$pipelines/Get-LastDeploy.ps1" -Repository owner/repo -Api { "$conclusion`tabc123" }.GetNewClosure()
  Assert (-not $last.Succeeded) "A $conclusion run is not a good deploy"
}
Assert ($null -eq (& "$pipelines/Get-LastDeploy.ps1" -Repository owner/repo -Api { })) 'No runs give nothing'

function Refusal($Last, [string[]] $Changed) {
  try { & "$pipelines/Assert-DeployedSource.ps1" -Last $Last -Changed { $Changed }.GetNewClosure() 6>$null; '' } catch { $_.Exception.Message }
}
$good = [pscustomobject]@{ Sha = 'abc123'; Succeeded = $true }
Assert ((Refusal $good @()) -eq '') 'The same source passes'
Assert ((Refusal $good @('README.md', 'Solutions/mlc_RulesEngine/x.xml')) -eq '') 'A difference that deploys nothing passes'
Assert ((Refusal $good @('README.md', 'MLC.RulesEngine.Core/Rule.cs')) -like '*MLC.RulesEngine.Core/Rule.cs*') 'Plug-in source that differs is refused'
Assert ((Refusal $good @('client/src/index.ts')) -like '*client/src/index.ts*') 'Client source that differs is refused'
Assert ((Refusal ([pscustomobject]@{ Sha = 'abc123'; Succeeded = $false }) @()) -like '*did not pass*') 'A failed last deploy is refused'
Assert ((Refusal $null @()) -like '*did not pass*') 'No deploy at all is refused'

# deploy.yml deploys everything when the last run did not pass, even when nothing changed since a good one.
$deploy = Get-Content (Join-Path $PSScriptRoot '../../.github/workflows/deploy.yml') -Raw
Assert ($deploy.Contains('Get-LastDeploy.ps1') -and -not $deploy.Contains('status=success')) 'deploy.yml must compare with the last run, passed or not'
$release = Get-Content (Join-Path $PSScriptRoot '../../.github/workflows/release.yml') -Raw
Assert ($release.Contains('Assert-DeployedSource.ps1')) 'release.yml must check the deployed source'
'PASS: a release needs a passed deploy of the same source.'
