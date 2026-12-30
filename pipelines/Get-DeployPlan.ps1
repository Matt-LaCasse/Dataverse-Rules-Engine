<#
.SYNOPSIS
  Decides which halves of a develop deploy a set of changed files needs.
.OUTPUTS
  An object with Plugin and Client, each true or false.
#>
param([Parameter(Mandatory)] [AllowEmptyCollection()] [AllowEmptyString()] [string[]] $Changed)

$shared = '^\.github/workflows/deploy\.yml$', '^pipelines/Get-(DeployPlan|LastDeploy)\.ps1$'
$plugin = $shared + @(
  '^MLC\.RulesEngine\.(Core|Plugin)/', '^migrations/'
  '^pipelines/(Deploy-PluginAssembly|Configure-RuleAuthoring|Invoke-DataUpdates|Assert-PluginIdentity)\.ps1$'
  '^pipelines/plugintypes\.json$'
)
# The in-app help's screenshots deploy as web resources (pipelines/webresources.json).
$client = $shared + @(
  '^client/', '^docs/guide/images/', '^pipelines/webresources\.json$', '^pipelines/Deploy-WebResources\.ps1$'
)
function Test-Any($Patterns) {
  foreach ($file in $Changed) { foreach ($pattern in $Patterns) { if ($file -match $pattern) { return $true } } }
  return $false
}
[pscustomobject]@{ Plugin = Test-Any $plugin; Client = Test-Any $client }
