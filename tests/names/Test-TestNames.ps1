# Tests Test-Names.ps1 against a small temporary repository.
$ErrorActionPreference = 'Stop'
$check = Join-Path $PSScriptRoot 'Test-Names.ps1'
function Assert($Condition, $Message) { if (!$Condition) { throw $Message } }
$repo = Join-Path ([IO.Path]::GetTempPath()) "names-test-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory $repo | Out-Null

# Checks a repository that holds only these files, and returns the exit code and the output.
function Check([System.Collections.IDictionary] $Files) {
  Get-ChildItem $repo -Force | Remove-Item -Recurse -Force
  git -C $repo init -q
  foreach ($name in $Files.Keys) {
    $path = Join-Path $repo $name
    New-Item -ItemType Directory -Force (Split-Path $path) | Out-Null
    if ($Files[$name] -is [byte[]]) { [IO.File]::WriteAllBytes($path, $Files[$name]) } else { [IO.File]::WriteAllText($path, $Files[$name]) }
  }
  git -C $repo -c core.autocrlf=false -c core.safecrlf=false add -A
  $output = pwsh -NoProfile -File $check -Root $repo 2>&1 | Out-String
  return @{ exit = $LASTEXITCODE; output = $output }
}

try {
  Assert ((Check @{ 'a.txt' = "Rules Engine`nmlc_rule`n" }).exit -eq 0) 'clean files pass'

  # All bad lines in one repository: each must be reported with its place.
  $bad = [ordered]@{
    'one.txt' = "fine`nBuilt by Ascentix`n"; 'two.txt' = 'the ASX_Rule table'; 'three.md' = 'Dataverse Rules Engine'; 'four.json' = '{"n":"dataverserulesengine-dev"}'
    'five.ps1' = '# Migrate-FromAscentix.ps1 moves asx_rule'; 'docs/asx_notes.txt' = 'x'; 'dir/Ascentix.Core/a.cs' = 'x'
    'CHANGELOG.md' = "# Changelog`nThe Ascentix Rules Engine`n## 0.1.0.5 (2026-11-18)`n- asx_RunRules`n"
  }
  $run = Check $bad
  Assert ($run.exit -eq 1) 'old names fail'
  foreach ($hit in 'one.txt:2:', 'two.txt:1:', 'three.md:1:', 'four.json:1:', 'five.ps1:1:', 'docs/asx_notes.txt: file name', 'dir/Ascentix.Core/a.cs: file name', 'CHANGELOG.md:2:') {
    Assert ($run.output.Contains($hit)) "$hit is reported, got $($run.output)"
  }
  Assert (!$run.output.Contains('CHANGELOG.md:4:')) 'old changelog entries are allowed'

  $good = @{
    'a.txt' = 'Run Migrate-FromAscentix.ps1 or Test-MigrateFromAscentix.ps1'; 'b.cs' = 'const string Tag = "asx:rulesengine-write";'
    'scripts/migrate/Migrate-FromAscentix.ps1' = 'asx_rule'; 'client/package-lock.json' = '"integrity": "sha512-abASXcd"'
    'image.bin' = [byte[]](0, 1, 97, 115, 120, 0, 2); 'CHANGELOG.md' = "# Changelog`n## 0.1.0.5 (2026-11-18)`nAscentix`n"
  }
  $run = Check $good
  Assert ($run.exit -eq 0) "allowed names pass, got $($run.output)"
  'All name check tests passed.'
}
finally { Remove-Item $repo -Recurse -Force }
