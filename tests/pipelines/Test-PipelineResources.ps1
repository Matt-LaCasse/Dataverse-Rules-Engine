# Checks the names, keys and paths the pipelines depend on. No environment or credentials required.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
function Assert($Condition, $Message) { if (!$Condition) { throw $Message } }

# A pipeline that still names an old resource would deploy to the old environment.
foreach ($file in Get-ChildItem (Join-Path $root 'pipelines') -Recurse -File) {
  $number = 0
  foreach ($line in [IO.File]::ReadAllLines($file.FullName)) {
    $number++
    $rest = $line.Replace('Migrate-FromAscentix', '')
    Assert ($rest -notmatch 'dataverse-dev|DataverseRulesEngine|ascentix|asx') "$($file.Name):$number still has an old name: $($line.Trim())"
  }
}

$plugin = Get-Content (Join-Path $root 'pipelines/plugin-ci.yml') -Raw
Assert ($plugin -match '(?m)^\s+- name: releasePublicKeyToken\r?\n\s+value: (\S+)') 'plugin-ci.yml has a release token'
$token = $Matches[1]
Assert ($token -ceq 'afa001a03347422c') "plugin-ci.yml has the release token, got $token"
Assert ($plugin -match '(?m)^\s+secureFile: MLC\.Release\.snk\r?$') 'plugin-ci.yml signs with MLC.Release.snk'
$keyFile = 'MLC.RulesEngine.Plugin/MLC.Release.publickey'
Assert ($plugin.Contains("/$keyFile`"")) "plugin-ci.yml checks $keyFile"
$hash = [Security.Cryptography.SHA1]::HashData([IO.File]::ReadAllBytes((Join-Path $root $keyFile)))
[array]::Reverse($hash)
Assert ((($hash[0..7] | ForEach-Object { $_.ToString('x2') }) -join '') -ceq $token) "$keyFile matches the release token"

# Every variable group and connection in use is a new one.
$yaml = Get-ChildItem (Join-Path $root 'pipelines') -Recurse -Filter *.yml | ForEach-Object { Get-Content $_.FullName -Raw }
$groups = @($yaml | Select-String '(?m)^\s*- group: (\S+)' -AllMatches | ForEach-Object { $_.Matches } | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
Assert (($groups -join ',') -ceq 'rules-engine-dev') "the variable group is rules-engine-dev, got $($groups -join ',')"

# Projects, scripts and web resources named by the pipelines exist. client/dist is built.
$paths = @($yaml | Select-String '(?<![\w/.])((?:\./)?(?:MLC\.|tests/|pipelines/|scripts/migrate/)[\w./-]*\.(?:csproj|ps1|json|publickey))' -AllMatches | ForEach-Object { $_.Matches } | ForEach-Object { $_.Groups[1].Value })
$paths += (Get-Content (Join-Path $root 'pipelines/webresources.json') -Raw | ConvertFrom-Json).path | Where-Object { $_ -and $_ -notlike 'client/dist/*' }
Assert ($paths.Count -ge 8) "the paths were found, got $($paths.Count)"
foreach ($path in $paths | Sort-Object -Unique) {
  $found = (Test-Path (Join-Path $root $path)) -or (Test-Path (Join-Path $root "MLC.RulesEngine.Plugin/$path"))
  Assert $found "$path exists"
}

$release = Get-Content (Join-Path $root 'pipelines/solution-release.yml') -Raw
Assert ($release -match 'value: mlc_RulesEngineScheduler\b') 'solution-release.yml exports the new scheduler'
Assert ($release -match "gitHubConnection: '?github\.com_Matt-LaCasse'?") 'solution-release.yml publishes with the new connection'
Assert ($release -match 'value: RulesEngine-DEV\b') 'solution-release.yml exports with the new connection'
Assert ($release.Contains('Copy-Item "scripts/migrate/Migrate-FromAscentix.ps1"')) 'the release copies the migration script from the checkout'
Assert ($release -match 'Get-ChildItem "\$\(outDir\)/\*" -Include \*\.zip, Migrate-FromAscentix\.ps1') 'the checksums cover the zips and the migration script'
Assert ($release -match '(?m)^\s+\$\(outDir\)/Migrate-FromAscentix\.ps1\r?$') 'the release attaches the migration script'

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
