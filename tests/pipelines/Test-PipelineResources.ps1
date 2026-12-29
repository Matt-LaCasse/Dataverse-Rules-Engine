# Checks the names, keys and paths the workflows depend on. No environment or credentials required.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
function Assert($Condition, $Message) { if (!$Condition) { throw $Message } }

# A workflow or script that still names an old resource would deploy to the old environment.
foreach ($file in Get-ChildItem (Join-Path $root 'pipelines'), (Join-Path $root '.github/workflows') -Recurse -File) {
  $number = 0
  foreach ($line in [IO.File]::ReadAllLines($file.FullName)) {
    $number++
    $rest = $line -replace 'Migrate-?FromAscentix', ''
    Assert ($rest -notmatch 'dataverse-dev|DataverseRulesEngine|ascentix|asx') "$($file.Name):$number still has an old name: $($line.Trim())"
  }
}

$workflows = Join-Path $root '.github/workflows'
$deploy = Get-Content (Join-Path $workflows 'deploy.yml') -Raw
$release = Get-Content (Join-Path $workflows 'release.yml') -Raw
$live = Get-Content (Join-Path $workflows 'live-tests.yml') -Raw

# The signing check, README.md and the published key agree on the release token.
$token = 'afa001a03347422c'
Assert ((Get-Content (Join-Path $root 'pipelines/Assert-PluginIdentity.ps1') -Raw).Contains("'$token'")) 'Assert-PluginIdentity.ps1 has the release token'
Assert ((Get-Content (Join-Path $root 'README.md') -Raw).Contains($token)) 'README.md has the release token'
$hash = [Security.Cryptography.SHA1]::HashData([IO.File]::ReadAllBytes((Join-Path $root 'MLC.RulesEngine.Plugin/MLC.Release.publickey')))
[array]::Reverse($hash)
Assert ((($hash[0..7] | ForEach-Object { $_.ToString('x2') }) -join '') -ceq $token) 'MLC.Release.publickey matches the release token'
Assert ($deploy.IndexOf('Assert-PluginIdentity.ps1') -lt $deploy.IndexOf('Deploy-PluginAssembly.ps1') -and $deploy.Contains('Assert-PluginIdentity.ps1')) 'deploy.yml checks the signature before it deploys'

# Everything that touches the environment shares one queue, so runs never overlap or replace each other.
foreach ($workflow in $deploy, $release) {
  Assert ($workflow -match '(?m)^concurrency:\r?\n  group: rules-engine-dev\r?\n  queue: max\r?$') 'deploy.yml and release.yml share the rules-engine-dev queue'
}
Assert ($live -match '(?m)^    environment: rules-engine-dev\r?$' -and $deploy -match '(?m)^    environment: rules-engine-dev\r?$') 'deploys and live tests use the rules-engine-dev environment'
Assert ($release -match '(?m)^    environment: release\r?$') 'the export uses the release environment'
Assert ($release -match '(?m)^    needs: live-tests\r?$') 'nothing is exported before the live tests pass'
Assert ($release -match 'gh release create .* --draft ') 'the release is created as a draft'

# No workflow that a pull request can start sees a secret.
foreach ($file in Get-ChildItem $workflows -Filter *.yml) {
  $text = Get-Content $file.FullName -Raw
  Assert ($text -notmatch 'pull_request_target') "$($file.Name) runs on pull_request_target"
  Assert ($text -notmatch '(?m)^\s+pull_request:' -or $text -notmatch 'secrets\.|secrets: inherit|id-token') "$($file.Name) gives a pull request access to secrets"
  foreach ($match in [regex]::Matches($text, '(?<![\w/.-])(?:\./)?((?:MLC\.[\w.]+/|tests/|pipelines/)[\w./-]*\.(?:csproj|ps1|json))')) {
    $path = $match.Groups[1].Value
    Assert (Test-Path (Join-Path $root $path)) "$($file.Name): $path exists"
  }
}

# Web resources named by the deploy exist. client/dist is built.
foreach ($path in (Get-Content (Join-Path $root 'pipelines/webresources.json') -Raw | ConvertFrom-Json).path | Where-Object { $_ -and $_ -notlike 'client/dist/*' }) {
  Assert (Test-Path (Join-Path $root $path)) "$path exists"
}

# A deploy finds steps and web resources by name, so another name would add a second copy.
$solution = Join-Path $root 'Solutions/mlc_RulesEngine/mlc_RulesEngine_unmanaged'
$steps = @(Get-ChildItem (Join-Path $solution 'SdkMessageProcessingSteps') -Filter *.xml | Get-Content -Raw | Select-String '\w+ revision (?:guard|cleanup)' -AllMatches | ForEach-Object { $_.Matches.Value } | Sort-Object -Unique)
Assert ($steps.Count -eq 2) "the solution has guard and cleanup steps, got $($steps -join ', ')"
$configure = Get-Content (Join-Path $root 'pipelines/Configure-RuleAuthoring.ps1') -Raw
foreach ($step in $steps) { Assert ($configure.Contains("`"${step}: ")) "Configure-RuleAuthoring.ps1 registers '$step'" }
foreach ($resource in Get-Content (Join-Path $root 'pipelines/webresources.json') -Raw | ConvertFrom-Json | Where-Object name) {
  $data = Join-Path $solution "WebResources/$($resource.name).data.xml"
  Assert (Test-Path $data) "$($resource.name) is in the solution"
  $shown = ([xml](Get-Content $data -Raw)).WebResource.DisplayName
  Assert ($shown -ceq $resource.displayName) "$($resource.name) is called '$shown' in the solution, not '$($resource.displayName)'"
}

'All pipeline resource checks passed.'
