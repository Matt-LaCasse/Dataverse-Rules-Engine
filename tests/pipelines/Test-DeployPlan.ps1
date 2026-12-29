# Tests pipelines/Get-DeployPlan.ps1.
$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot '../../pipelines/Get-DeployPlan.ps1'
function Check($Files, $Plugin, $Client) {
  $plan = & $script -Changed $Files
  if ($plan.Plugin -ne $Plugin -or $plan.Client -ne $Client) {
    throw "$($Files -join ', '): expected plug-in $Plugin and client $Client, got $($plan.Plugin) and $($plan.Client)"
  }
}
Check @('MLC.RulesEngine.Core/Rule.cs') $true $false
Check @('MLC.RulesEngine.Plugin/RunRules.cs') $true $false
Check @('pipelines/plugintypes.json') $true $false
Check @('client/src/editor/ui/Hub.tsx') $false $true
Check @('docs/guide/images/hub.png') $false $true
Check @('pipelines/webresources.json') $false $true
Check @('README.md', 'client/package.json', 'pipelines/Configure-RuleAuthoring.ps1') $true $true
Check @('.github/workflows/deploy.yml') $true $true
Check @('README.md', 'docs/guide/00-start.md', 'Solutions/mlc_RulesEngine/client/x.xml', '.github/workflows/release.yml') $false $false
Check @() $false $false

# Every script the deploy step runs triggers a deploy when it changes.
$deploy = Get-Content (Join-Path $PSScriptRoot '../../.github/workflows/deploy.yml') -Raw
$scripts = [regex]::Matches($deploy, 'pipelines/[\w-]+\.(?:ps1|json)').Value | Sort-Object -Unique
if ($scripts.Count -lt 7) { throw "Found only $($scripts.Count) deploy files" }
foreach ($file in $scripts) {
  $plan = & $script -Changed $file
  if (-not ($plan.Plugin -or $plan.Client)) { throw "A change to $file deploys nothing" }
}
'PASS: Get-DeployPlan picks the plug-in and client halves.'
