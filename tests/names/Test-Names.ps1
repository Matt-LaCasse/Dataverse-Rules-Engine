# Fails when a tracked file, or its name, holds one of the product's old names.
param([string] $Root = (Join-Path $PSScriptRoot '../..'))
$ErrorActionPreference = 'Stop'
$old = 'ascentix|asx|dataverse rules engine|dataverserulesengine'

# These strings are allowed anywhere: the migration script's name, and the write tag both versions share.
$allowed = 'Migrate-FromAscentix|MigrateFromAscentix|asx:rulesengine-write'

$skipped = @(
  '(^|/)package-lock\.json$'                               # integrity hashes match by chance
  '^scripts/migrate/', '^tests/migrate/'                   # the migration tool reads the old version
  '^docs/guide/03-administering/10-moving-from-0-1-0-5\.md$' # the page about moving from it
  '^client/src/editor/help/generated/docs\.ts$'            # holds a copy of that page
  '^Solutions/.*/mlc_ruleeditor\.js$'                      # holds the same copy
  '^client/test/index\.test\.ts$'                          # checks that the old global is left alone
  '^client/test/migrationPage\.test\.ts$'                  # checks that page
  '^tests/pipelines/Test-PipelineResources\.ps1$'          # looks for the same names in the pipelines
  '^tests/names/'                                          # this check
) -join '|'

$hits = [System.Collections.Generic.List[string]]::new()
$files = @(git -C $Root -c core.quotepath=off ls-files)
if ($LASTEXITCODE -or !$files) { throw "No tracked files found in $Root." }
foreach ($file in $files) {
  if ($file -notmatch $skipped -and ($file -replace $allowed) -match $old) { $hits.Add("${file}: file name") }
}

# Changelog entries for 0.1.0.5 and earlier keep the names they were released with.
$released = [int]::MaxValue
$changelog = Join-Path $Root 'CHANGELOG.md'
if (Test-Path $changelog) {
  $first = Select-String -Path $changelog -Pattern '^## 0\.1\.0\.5\b' | Select-Object -First 1
  if ($first) { $released = $first.LineNumber }
}

# -I leaves out binary files.
$found = @(git -C $Root -c core.quotepath=off grep -I -i -n -E $old)
if ($LASTEXITCODE -gt 1) { throw 'git grep failed.' }
foreach ($line in $found) {
  $file, $number, $text = $line -split ':', 3
  if ($file -match $skipped -or ($file -eq 'CHANGELOG.md' -and [int]$number -ge $released)) { continue }
  if (($text -replace $allowed) -match $old) { $hits.Add("${file}:${number}: $($text.Trim().Substring(0, [Math]::Min(160, $text.Trim().Length)))") }
}

if ($hits.Count) { $hits; "$($hits.Count) old names found."; exit 1 }
'No old names found.'
exit 0
