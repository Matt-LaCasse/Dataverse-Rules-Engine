# Tests scripts/migrate/Migrate-FromAscentix.ps1 without an environment.
$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot '../../scripts/migrate/Migrate-FromAscentix.ps1'
function Assert($Condition, $Message) { if (!$Condition) { throw $Message } }
function AssertThrows([scriptblock] $Action, $Expected, $Message) {
  try { & $Action | Out-Null } catch { Assert ($_.Exception.Message -like "*$Expected*") "$Message, got: $($_.Exception.Message)"; return }
  throw "$Message, nothing was thrown"
}
. $script -EnvironmentUrl 'https://test.example'

# ---- Converting a rule ----

function Value($Kind, $Value, $Entity) {
  $v = [ordered]@{ Kind = $Kind; Value = $Value }
  if ($Entity) { $v.Entity = $Entity }
  return $v
}
function Row($Entity, $Id, $Attributes) {
  return [ordered]@{ Entity = $Entity; Id = $Id
    Attributes = @($Attributes.GetEnumerator() | ForEach-Object { [ordered]@{ Key = $_.Key; Value = $_.Value } }) }
}
$ruleId = '11111111-1111-1111-1111-111111111111'
$nodeId = '22222222-2222-2222-2222-222222222222'
function Entry([string] $Name = 'Credit check', [string] $Table = 'account', $RuleSet = 'Billing', $Extra = @(),
  [string] $Id = $ruleId, [string] $Triggers = '1,4', $Schedule = $null, [int] $Format = 1) {
  return [ordered]@{ EngineVersion = '0.1.0.5'; Format = $Format; Hash = 'abc'; Id = $Id; Name = $Name
    RecordReferences = @(); RuleSet = $RuleSet; Schedule = $Schedule; Version = 3
    Definition = [ordered]@{ Format = 1; RuleId = $Id; Rows = @(
      (Row 'asx_rule' $Id ([ordered]@{ asx_name = (Value 'string' $Name); asx_tablelogicalname = (Value 'string' $Table)
        asx_triggers = (Value 'options' $Triggers); asx_roottableconfig = (Value 'reference' $nodeId 'asx_tableconfig')
        statuscode = (Value 'option' '753840000') }))
      (Row 'asx_tableconfig' $nodeId ([ordered]@{ asx_tablelogicalname = (Value 'string' $Table) }))
      $Extra) } } | ConvertTo-Json -Depth 20 -Compress
}
# Every node of an entry as "path=value", read with a parser that never reinterprets text.
function Flatten([System.Text.Json.JsonElement] $Element, [string] $Path) {
  switch ($Element.ValueKind.ToString()) {
    'Object' { foreach ($p in $Element.EnumerateObject()) { Flatten $p.Value "$Path/$($p.Name)" } }
    'Array' { $i = 0; foreach ($e in $Element.EnumerateArray()) { Flatten $e "$Path/$i"; $i++ } }
    'String' { "$Path=" + $Element.GetString() }
    default { "$Path=" + $Element.GetRawText() }
  }
}
function Nodes([string] $Json) { return @(Flatten ([System.Text.Json.JsonDocument]::Parse($Json).RootElement) '') }

$structural = '^/Definition/Rows/\d+/(Entity|Attributes/\d+/Key|Attributes/\d+/Value/Entity)='
function AssertConverted([string] $Old, [string] $Name) {
  $before = Nodes $Old; $after = Nodes (ConvertTo-NewEntry $Old)
  Assert ($before.Count -eq $after.Count) "$Name keeps every row and value"
  for ($i = 0; $i -lt $before.Count; $i++) {
    $expected = if ($before[$i] -cmatch $structural) { $before[$i] -creplace '=asx_', '=mlc_' } else { $before[$i] }
    Assert ($after[$i] -ceq $expected) "$Name converts only structural names: expected $expected, got $($after[$i])"
  }
}

AssertConverted (Entry) 'a plain rule'
$text = 'Set asx_ruleset first. Créance refusée ' + [char]::ConvertFromUtf32(0x1F6D1) + ' <b>"100%"</b> & c:\asx_\'
AssertConverted (Entry -Name $text -Extra @((Row 'asx_ruleaction' $nodeId ([ordered]@{ asx_message = (Value 'string' $text) })))) 'asx_ in a name and message, French text and emoji'
AssertConverted (Entry -Extra @((Row 'asx_rulecondition' $nodeId ([ordered]@{ asx_comparisonvalue = (Value 'string' '2026-01-31T00:00:00Z') })))) 'text that looks like a date'
AssertConverted (Entry -Extra @((Row 'asx_rulecondition' $nodeId ([ordered]@{ asx_comparisonvalue = (Value 'string' 'asx_value') })))) 'asx_ in a comparison value'
AssertConverted (Entry -Extra @((Row 'asx_rulecondition' $nodeId ([ordered]@{ asx_owner = (Value 'reference' $nodeId 'account'); my_asx_column = (Value 'null' $null) })))) 'a reference to a user table and asx_ in the middle of a column name'

AssertThrows { ConvertTo-NewEntry (Entry -Format 2) } 'The export of this rule cannot be read.' 'an unknown format is refused'
AssertThrows { ConvertTo-NewEntry '{"Format":1,"Definition":{"Format":1}}' } 'The export of this rule cannot be read.' 'an entry without rows is refused'
AssertThrows { ConvertTo-NewEntry 'not json' } 'The export of this rule cannot be read.' 'text that is not JSON is refused'

Assert (@(Get-OldTable (Entry)).Count -eq 0) 'Get-OldTable finds nothing in a rule on a user table'
Assert ((Get-OldTable (Entry -Table 'asx_ruleset')) -join ',' -ceq 'asx_ruleset') 'Get-OldTable finds the rule table once'
$create = Row 'asx_ruleaction' $nodeId ([ordered]@{ asx_targettable = (Value 'string' 'asx_rulerun'); asx_message = (Value 'string' 'asx_other') })
Assert ((Get-OldTable (Entry -Extra @($create))) -join ',' -ceq 'asx_rulerun') 'Get-OldTable finds a CreateRecord target and ignores asx_ in a message'
$node = Row 'asx_tableconfig' '33333333-3333-3333-3333-333333333333' ([ordered]@{ asx_tablelogicalname = (Value 'string' 'asx_rule') })
Assert ((Get-OldTable (Entry -Extra @($node))) -join ',' -ceq 'asx_rule') 'Get-OldTable finds a data model table'

# Rules exported by v0.1.0.5, and what they must go on covering.
$fixtures = @(Get-ChildItem (Join-Path $PSScriptRoot 'fixtures') -Filter *.json | ForEach-Object { @{ name = $_.Name; text = [IO.File]::ReadAllText($_.FullName) } })
foreach ($fixture in $fixtures) { AssertConverted $fixture.text $fixture.name }
$all = @($fixtures | ForEach-Object { Nodes $_.text })
$coverage = [ordered]@{
    'a nested condition group' = '/Key=asx_parentconditiongroup$'; 'a Rows filter' = '/Entity=asx_nodefiltercriterion$'
    'a field mapping' = '=\[\{"target":'; 'a localized message' = '/Entity=asx_localizedmessage$'
    'a schedule' = '^/Schedule/On=true$'; 'a rule set' = '^/RuleSet=.+'; 'a date expression' = '/Value=\{"anchor":'
    'a record reference' = '^/RecordReferences/0/'; 'asx_ in a name' = '^/Name=.*asx_'; 'asx_ in a message' = '/Value/Value=.*vérifiez asx_'
    'asx_ in a comparison value' = '/Value/Value=asx_value$'; 'an emoji' = [char]::ConvertFromUtf32(0x1F6D1); 'text that looks like a date' = '=2026-01-31T00:00:00Z$'
}
foreach ($need in $coverage.GetEnumerator()) { Assert ($all -cmatch $need.Value) "the fixtures cover $($need.Key)" }

# Real exports kept outside the repository can be checked too: set MIGRATION_EXTRA_FIXTURES to their folder.
if ($env:MIGRATION_EXTRA_FIXTURES) {
  $extra = @(Get-ChildItem $env:MIGRATION_EXTRA_FIXTURES -Filter *.json)
  foreach ($file in $extra) { AssertConverted (Get-Content $file.FullName -Raw) $file.Name }
  "Checked $($extra.Count) extra exports."
}

# ---- The whole script against a fake environment ----

# The fake keeps its state in one global, because the script calls it from another scope.
function Id([int] $N) { return '{0:d8}-0000-0000-0000-000000000000' -f $N }
function Rule([int] $N, [string] $Name, [int] $Status = 753840000, $RuleSet = $null, $DraftOf = $null) {
  return @{ id = (Id $N); name = $Name; status = $Status; set = $RuleSet; draftOf = $DraftOf; etag = "W/`"$N`""; table = 'account' }
}
function NewFake([hashtable[]] $Rules) {
  $global:fake = @{ calls = [System.Collections.Generic.List[object]]::new(); rules = $Rules; new = @{}; import = @{}; export = @{}; refuse = @{}
    entry = @{}; hook = $null; slept = @(); versions = @{ AscentixRulesEngine = '0.1.0.5'; mlc_RulesEngine = '0.2.0.0' }
    pending = @{ asx = '[]'; mlc = '[]' }; variables = @{ asx_BulkWrites = $null; asx_CaptureDiagnostics = $null }; variableStatus = 200; pageSize = 5000; steps = @(@{ managed = $true; off = $false }) }
}
function global:Start-Sleep([double] $Seconds) { $global:fake.slept += $Seconds }
function Reply([int] $Status, $Body, $Headers = @{}) {
  return @{ Status = $Status; Headers = $Headers; Text = $(if ($null -eq $Body) { '' } elseif ($Body -is [string]) { $Body } else { ConvertTo-Json $Body -Depth 30 -Compress }) }
}
function Refuse([int] $Status, [string] $Message) { return Reply $Status @{ error = @{ code = '0x0'; message = $Message } } }
function RuleRow($Rule) {
  return [ordered]@{ '@odata.etag' = $Rule.etag; asx_ruleid = $Rule.id; asx_name = $Rule.name; asx_tablelogicalname = $Rule.table
    statuscode = $Rule.status; asx_publishedversion = 3; _asx_draftof_value = $Rule.draftOf; _asx_ruleset_value = $(if ($Rule.set) { $Rule.set.id }) }
}
function Import([string] $Entry, [bool] $ValidateOnly) {
  $parsed = $Entry | ConvertFrom-Json
  $answer = $global:fake.import[$parsed.Id] ?? 'wouldCreate'
  if ($answer -like 'throw:*') { return Refuse 400 $answer.Substring(6) }
  return Reply 200 @{ Result = (@{ RuleId = $parsed.Id; Name = $parsed.Name; Outcome = $answer; Messages = @($(if ($answer -in 'conflict', 'collision') { "The $answer message." })) } | ConvertTo-Json -Compress) }
}
# Applies the archive and the import together, or neither, as Dataverse does.
function ChangeSet([string] $Body) {
  $f = $global:fake
  $id = [regex]::Match($Body, 'PATCH \S+/asx_rules\(([^)]+)\) HTTP/1.1').Groups[1].Value
  $rule = $f.rules | Where-Object id -eq $id
  $refuse = { param($Status, $Message) Reply 200 "--batchresponse_x`r`nContent-Type: application/http`r`n`r`nHTTP/1.1 $Status Error`r`nContent-Type: application/json`r`n`r`n$(@{ error = @{ code = '0x0'; message = $Message } } | ConvertTo-Json -Compress)`r`n--batchresponse_x--" }
  if ([regex]::Match($Body, 'If-Match: (\S+)').Groups[1].Value -cne $rule.etag) { return & $refuse 412 'The version of the existing record does not match.' }
  if ($f.refuse[$id]) { return & $refuse 400 $f.refuse[$id] }
  $rule.status = 2; $rule.etag += 'x'; $f.new[$id] = 753840000
  return Reply 200 "--batchresponse_x`r`nHTTP/1.1 204 No Content`r`n`r`nHTTP/1.1 200 OK`r`n--batchresponse_x--"
}
$send = {
  param($Method, $Path, $Body, $Headers)
  $f = $global:fake
  $call = [pscustomobject]@{ method = $Method; path = $Path; body = $Body; headers = $Headers }
  $f.calls.Add($call)
  if ($f.hook) { $special = & $f.hook $call; if ($special) { return $special } }
  switch -Regex ($Path) {
    '^WhoAmI$' { return Reply 200 @{ UserId = (Id 900) } }
    '^systemusers\(' { return Reply 200 @{ domainname = 'admin@test.example' } }
    '^solutions\?' { return Reply 200 @{ value = @($f.versions.GetEnumerator() | Where-Object Value | ForEach-Object { @{ uniquename = $_.Key; version = $_.Value } }) } }
    '^(asx|mlc)_ApplyDataUpdates$' { $prefix = $Matches[1]; Assert ($Body -like '*"Status"*') 'data updates are only read'; return Reply 200 @{ Pending = $f.pending[$prefix]; Done = $f.pending[$prefix] -eq '[]' } }
    '^sdkmessageprocessingsteps\?' {
      Assert ($Path -like "*startswith(plugintypeid/typename,'MLC.RulesEngine.Plugin.')*") 'only the steps of the new version are read'
      return Reply 200 @{ value = @($f.steps | Where-Object { ($Path -notlike '*ismanaged eq true*' -or $_.managed) -and ($Path -notlike '*statecode eq 1*' -or $_.off) } | ForEach-Object { @{ sdkmessageprocessingstepid = (Id 700) } }) }
    }
    '^environmentvariabledefinitions\?' {
      if ($f.variableStatus -ne 200) { return Refuse $f.variableStatus 'Missing privilege.' }
      return Reply 200 @{ value = @($f.variables.GetEnumerator() | ForEach-Object { @{ schemaname = $_.Key; defaultvalue = 'no'
        environmentvariabledefinition_environmentvariablevalue = @($(if ($_.Value) { @{ value = $_.Value } })) } }) }
    }
    '^asx_rulesets\?' { return Reply 200 @{ value = @($f.rules | Where-Object { $_.set } | ForEach-Object { $_.set } | ForEach-Object { @{ asx_rulesetid = $_.id; asx_name = $_.name } }) } }
    '^asx_rules\?' {
      $skip = if ($Path -match 'skip=(\d+)') { [int]$Matches[1] } else { 0 }
      $page = @{ value = @($f.rules | Select-Object -Skip $skip -First $f.pageSize | ForEach-Object { RuleRow $_ }) }
      if ($skip + $f.pageSize -lt $f.rules.Count) { $page['@odata.nextLink'] = "https://test.example/api/data/v9.2/asx_rules?skip=$($skip + $f.pageSize)" }
      return Reply 200 $page
    }
    '^asx_ExportRule$' {
      $id = ($Body | ConvertFrom-Json).RuleId
      if ($f.export[$id]) { return Refuse 400 $f.export[$id] }
      $rule = $f.rules | Where-Object id -eq $id
      $arguments = @{ Id = $id; Name = $rule.name; Table = $rule.table; RuleSet = $rule.set.name }
      foreach ($key in ($f.entry[$id] ?? @{}).Keys) { $arguments[$key] = $f.entry[$id][$key] }
      return Reply 200 @{ Entry = (Entry @arguments) }
    }
    '^asx_rules\(([^)]+)\)' {
      $rule = $f.rules | Where-Object id -eq $Matches[1]
      return Reply 200 (RuleRow $rule)
    }
    '^mlc_rules\?' {
      $id = [regex]::Match($Path, 'mlc_ruleid eq ([0-9a-f-]+)').Groups[1].Value
      return Reply 200 @{ value = @($(if ($f.new[$id]) { @{ mlc_ruleid = $id; statuscode = $f.new[$id] } })) }
    }
    '^\$batch$' { return ChangeSet $Body }
    '^mlc_ImportRule$' { $request = $Body | ConvertFrom-Json; return Import $request.Entry $request.ValidateOnly }
  }
  throw "The fake has no answer for $Method $Path"
}
$report = Join-Path ([IO.Path]::GetTempPath()) "migration-test-$PID.csv"
function Run([hashtable] $Options = @{}) {
  if (Test-Path $report) { Remove-Item $report }
  $output = & $script -EnvironmentUrl 'https://test.example' -ReportPath $report -Send $send @Options 6>&1 | Out-String
  $rows = @(Import-Csv $report)
  $byName = @{}; foreach ($row in $rows) { $byName[$row.Name] = $row }
  return @{ output = $output; exit = $LASTEXITCODE; rows = $rows; byName = $byName }
}
function Calls([string] $Pattern) { return @($global:fake.calls | Where-Object { "$($_.method) $($_.path)" -match $Pattern }) }
function AssertRule($Run, [string] $Name, [string] $Result, [string] $Message = '*') {
  $row = $Run.byName[$Name]
  Assert $row "$Name is in the report"
  Assert ($row.Result -ceq $Result -and $row.Message -like $Message) "$Name should be $Result ($Message), got $($row.Result) ($($row.Message))"
}
$billing = @{ id = (Id 500); name = 'Billing' }

# The default run writes nothing.
NewFake @((Rule 1 'One'), (Rule 2 'Two'))
$run = Run
Assert ((Calls '^(PATCH|DELETE|PUT) ').Count -eq 0 -and (Calls 'batch').Count -eq 0) 'the default run sends no PATCH, DELETE or batch'
Assert ((Calls 'mlc_ImportRule').Count -eq 2) 'every published rule is dry-run'
foreach ($call in Calls 'mlc_ImportRule') { Assert (($call.body | ConvertFrom-Json).ValidateOnly -eq $true) 'every import has ValidateOnly true' }
Assert ((Calls 'mlc_ImportRule')[0].body -notlike '*asx_rule*') 'the converted entry is sent'
Assert ($run.exit -eq 0) 'a clean dry run exits 0'
Assert ($run.output -like '*https://test.example*admin@test.example*') 'the environment and account are shown'

# Versions and pending data updates.
foreach ($case in @(@('AscentixRulesEngine', '0.1.0.4'), @('AscentixRulesEngine', '0.1.0.6'), @('AscentixRulesEngine', $null), @('mlc_RulesEngine', '0.1.9.9'), @('mlc_RulesEngine', $null))) {
  NewFake @((Rule 1 'One')); $fake.versions[$case[0]] = $case[1]
  AssertThrows { Run } $case[0] "$($case[0]) at '$($case[1])' is refused"
  Assert ((Calls 'ExportRule').Count -eq 0) 'a refused version exports nothing'
}
foreach ($version in '0.2.0.0', '0.3.1.0') { NewFake @((Rule 1 'One')); $fake.versions.mlc_RulesEngine = $version; Assert ((Run).exit -eq 0) "$version is accepted" }
foreach ($prefix in 'asx', 'mlc') {
  NewFake @((Rule 1 'One')); $fake.pending[$prefix] = '[{"number":1,"title":"x"}]'
  AssertThrows { Run } 'data update' "a pending data update in $prefix stops the run"
}

# Plug-in steps that are off, which leaves moved rules unenforced.
foreach ($options in @{}, @{ Apply = $true }) {
  NewFake @((Rule 1 'One')); $fake.steps = @(@{ managed = $true; off = $true }, @{ managed = $true; off = $false })
  AssertThrows { Run $options } '--activate-plugins' 'a shipped plug-in step that is off stops the run'
  Assert ((Calls 'ExportRule|batch').Count -eq 0) 'nothing is exported or moved while a step is off'
}
NewFake @((Rule 1 'One')); $fake.steps = @(@{ managed = $true; off = $false }, @{ managed = $false; off = $true })
Assert ((Run).exit -eq 0) 'a step that an administrator turned off on their own table does not stop the run'

NewFake @((Rule 1 'One')); $fake.hook = { param($c) if ($c.path -like 'solutions*') { return Refuse 403 'Principal user is missing prvReadSolution privilege' } }
AssertThrows { Run } 'cannot read solution versions' 'an account that cannot read solutions gets a clear message'

# One case per kind of result.
NewFake @((Rule 1 'Archived' 2), (Rule 2 'Draft' 1), (Rule 3 'Edited'), (Rule 4 'Edited' 1 $null (Id 3)), (Rule 5 'No export'), (Rule 6 'Engine table'),
  (Rule 7 'Same' -RuleSet $billing), (Rule 8 'Same' -RuleSet $billing), (Rule 9 'Update'), (Rule 10 'Unchanged'), (Rule 11 'Conflict'), (Rule 12 'Collision'), (Rule 13 'Throws'))
$fake.export[(Id 5)] = 'Export refused.'; $fake.rules[5].table = 'asx_ruleset'
$fake.import[(Id 9)] = 'wouldUpdate'; $fake.import[(Id 10)] = 'unchanged'; $fake.import[(Id 11)] = 'conflict'; $fake.import[(Id 12)] = 'collision'; $fake.import[(Id 13)] = 'throw:Import refused.'
$run = Run
AssertRule $run 'Archived' 'Not carried over'; AssertRule $run 'Draft' 'Not carried over'
Assert ($run.rows.Count -eq 12) 'a working draft is not a row of its own'
AssertRule $run 'Edited' 'Skipped' 'Publish or discard its draft, then run this again.'
AssertRule $run 'No export' 'Failed' '*Export refused.*'; AssertRule $run 'Engine table' 'Failed' '*asx_ruleset*'
AssertRule $run 'Update' 'Ready'; AssertRule $run 'Unchanged' 'Ready'
AssertRule $run 'Conflict' 'Failed' '*The conflict message.*'; AssertRule $run 'Collision' 'Failed' '*The collision message.*'; AssertRule $run 'Throws' 'Failed' '*Import refused.*'
$same = @($run.rows | Where-Object Name -eq 'Same')
Assert ($same[0].Result -eq 'Ready' -and $same[1].Result -eq 'Failed' -and $same[1].Message -like "*$(Id 7)*") 'the second rule with the same name fails and names the first'
Assert ($run.exit -eq 1) 'failures exit 1'
Assert (@(Calls 'ExportRule' | Where-Object { $_.body -match "$(Id 1)|$(Id 2)|$(Id 3)" }).Count -eq 0) 'rules that are not moved are not exported'

# Nested condition groups count differently in the new version.
NewFake @((Rule 1 'Nested'), (Rule 2 'Flat'), (Rule 3 'Empty parent'))
$fake.entry[(Id 1)] = @{ Extra = @((Row 'asx_conditiongroup' (Id 601) @{ asx_parentconditiongroup = (Value 'reference' (Id 600) 'asx_conditiongroup') })) }
$fake.entry[(Id 2)] = @{ Extra = @((Row 'asx_conditiongroup' (Id 602) @{ asx_rule = (Value 'reference' (Id 2) 'asx_rule') })) }
$fake.entry[(Id 3)] = @{ Extra = @((Row 'asx_conditiongroup' (Id 603) @{ asx_parentconditiongroup = $null })) }
$run = Run @{ Apply = $true }
AssertRule $run 'Nested' 'Moved' '*nested condition groups, which can fire differently*'
AssertRule $run 'Flat' 'Moved' ''; AssertRule $run 'Empty parent' 'Moved' ''

# Names the new side treats as the same.
$other = @{ id = (Id 501); name = 'billing ' }; $shipping = @{ id = (Id 502); name = 'Shipping' }
NewFake @((Rule 1 'Crédit' -RuleSet $billing), (Rule 2 'credit' -RuleSet $other), (Rule 3 'CREDIT' -RuleSet $shipping), (Rule 4 'credit'))
$run = Run
Assert (($run.rows | Where-Object RuleId -eq (Id 2)).Result -eq 'Failed' -or ($run.rows | Where-Object RuleId -eq (Id 1)).Result -eq 'Failed') 'names that differ in case and accents collide across two rule sets with one name'
Assert (($run.rows | Where-Object Result -eq 'Ready').Count -eq 3) 'the same name in another set, or outside any set, passes'
NewFake @((Rule 1 'Same'), (Rule 2 'Same')); $fake.import[(Id 1)] = 'conflict'
$run = Run
Assert (($run.rows | Where-Object RuleId -eq (Id 2)).Result -eq 'Ready') 'a duplicate of a failed rule passes'

# On form and scheduled come from the published version.
NewFake @((Rule 1 'Form'), (Rule 2 'Timer'), (Rule 3 'Twelve'))
$fake.entry[(Id 1)] = @{ Triggers = '1,2' }; $fake.entry[(Id 2)] = @{ Triggers = '3'; Schedule = @{ On = $true; Pattern = 1 } }; $fake.entry[(Id 3)] = @{ Triggers = '12'; Schedule = @{ On = $false; Pattern = 1 } }
$run = Run
Assert ($run.byName['Form'].OnForm -eq 'True' -and $run.byName['Form'].Scheduled -eq 'False') 'an On form rule is marked'
Assert ($run.byName['Timer'].OnForm -eq 'False' -and $run.byName['Timer'].Scheduled -eq 'True') 'a scheduled rule is marked'
Assert ($run.byName['Twelve'].OnForm -eq 'False' -and $run.byName['Twelve'].Scheduled -eq 'False') 'a schedule that is off is not marked'
Assert ($run.output -like '*-FormsReady*' -and $run.output -like '*-SchedulerReady*') 'the switches that -Apply needs are named'

# Paging, environment variables, throttling, report, token.
NewFake @(1..5 | ForEach-Object { Rule $_ "Rule $_" }); $fake.pageSize = 2
Assert ((Run).rows.Count -eq 5) 'rules on later pages are included'
NewFake @((Rule 1 'One')); $fake.variables.asx_BulkWrites = 'yes'; $fake.variables.asx_CaptureDiagnostics = 'no'
$run = Run
Assert ($run.output -like '*asx_BulkWrites*' -and $run.output -notlike '*asx_CaptureDiagnostics*') 'only a changed environment variable is listed'
NewFake @((Rule 1 'One')); $fake.variableStatus = 403
$run = Run
Assert ($run.output -like '*Environment variable values were not checked.*' -and $run.exit -eq 0) 'unreadable environment variables are reported and do not stop the run'
NewFake @((Rule 1 'One')); $fake.throttled = $false
$fake.hook = { param($c) if ($c.path -eq 'asx_ExportRule' -and !$global:fake.throttled) { $global:fake.throttled = $true; return @{ Status = 429; Headers = @{ 'Retry-After' = @('7') }; Text = '' } } }
$run = Run
Assert ($run.exit -eq 0 -and ($fake.slept -join ',') -eq '7') 'a 429 waits as long as Retry-After says and tries again'
NewFake @((Rule 1 'One')); $fake.hook = { param($c) if ($c.path -eq 'asx_ExportRule') { return @{ Status = 401; Headers = @{}; Text = '' } } }
AssertThrows { Run } '401' 'an expired sign-in stops the run'
NewFake @((Rule 1 'Créance')); $run = Run
$bytes = [IO.File]::ReadAllBytes($report)
Assert ($bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) 'the report opens with a UTF-8 byte order mark'
Assert (($run.rows[0].PSObject.Properties.Name -join ',') -ceq 'RuleId,Name,RuleSet,Table,Version,OnForm,Scheduled,Result,Message') 'the report columns'

# ---- Apply ----

# Gates: nothing is written until every reason is dealt with.
NewFake @((Rule 1 'Good'), (Rule 2 'Bad')); $fake.import[(Id 2)] = 'conflict'
$run = Run @{ Apply = $true }
Assert ((Calls 'batch').Count -eq 0 -and $run.exit -eq 1 -and $run.output -like '*-SkipFailed*') 'a failed dry run stops apply with nothing written'
AssertRule $run 'Good' 'Ready'
$run = Run @{ Apply = $true; SkipFailed = $true }
AssertRule $run 'Good' 'Moved'; AssertRule $run 'Bad' 'Failed'
Assert ($fake.rules[0].status -eq 2 -and $fake.rules[1].status -eq 753840000 -and $run.exit -eq 1) '-SkipFailed moves the rest'

function NewPrepared { NewFake @((Rule 1 'Form'), (Rule 2 'Timer')); $fake.entry[(Id 1)] = @{ Triggers = '2' }; $fake.entry[(Id 2)] = @{ Triggers = '3'; Schedule = @{ On = $true; Pattern = 1 } } }
NewPrepared; $run = Run @{ Apply = $true }
Assert ((Calls 'batch').Count -eq 0 -and $run.output -like '*-FormsReady*' -and $run.output -like '*-SchedulerReady*') 'both reasons are listed together'
NewPrepared; $run = Run @{ Apply = $true; FormsReady = $true }
Assert ((Calls 'batch').Count -eq 0 -and $run.exit -eq 1) 'a scheduled rule needs -SchedulerReady'
NewPrepared; $run = Run @{ Apply = $true; SchedulerReady = $true }
Assert ((Calls 'batch').Count -eq 0 -and $run.exit -eq 1) 'an On form rule needs -FormsReady'
NewPrepared; $run = Run @{ Apply = $true; FormsReady = $true; SchedulerReady = $true }
Assert ((Calls 'batch').Count -eq 2 -and $run.exit -eq 0) 'both switches let the rules move'
NewFake @((Rule 1 'Form'), (Rule 2 'Form' 1 $null (Id 1)), (Rule 3 'Plain')); $fake.entry[(Id 1)] = @{ Triggers = '2' }
$run = Run @{ Apply = $true }
AssertRule $run 'Form' 'Skipped'; AssertRule $run 'Plain' 'Moved'

# The change set.
NewFake @((Rule 1 'Créance'))
$run = Run @{ Apply = $true }
$batch = (Calls 'batch')[0]
$boundary = [regex]::Match($batch.headers['Content-Type'], '^multipart/mixed; ?boundary="?([^"]+)"?$').Groups[1].Value
Assert ($boundary -and $batch.body.StartsWith("--$boundary`r`n") -and $batch.body.TrimEnd().EndsWith("--$boundary--")) 'the batch boundary matches its header'
Assert ([regex]::Matches($batch.body, 'multipart/mixed').Count -eq 1) 'there is one change set'
Assert ($batch.body -match "(?s)PATCH https://test\.example/api/data/v9\.2/asx_rules\($(Id 1)\) HTTP/1\.1.*If-Match: W/`"1`"\r\n.*\{`"statecode`":1,`"statuscode`":2\}.*POST https://test\.example/api/data/v9\.2/mlc_ImportRule HTTP/1\.1") 'the archive with its ETag comes first, then the import'
Assert ($batch.body -notmatch '(?<!\r)\n') 'lines end with CRLF'
$import = ([regex]::Match($batch.body, '(?m)^\{"(?!statecode).*\}(?=\r?$)').Value | ConvertFrom-Json)
Assert ($import.FailOnRefusal -eq $true -and $import.OverwriteTargetChanges -eq $false -and !$import.ValidateOnly -and $import.SourceEnvironment -eq 'https://test.example') 'the import raises on refusal and overwrites nothing'
Assert ($import.Entry -ceq (ConvertTo-NewEntry (Entry -Id (Id 1) -Name 'Créance' -RuleSet $null))) 'the import carries the converted entry'

# Failures leave the old rule published and the run goes on.
NewFake @((Rule 1 'A refused'), (Rule 2 'B changed'), (Rule 3 'C drafted'), (Rule 4 'D fine'))
$fake.refuse[(Id 1)] = 'Another rule named "A" is already there.'
$fake.hook = { param($c)
  if ($c.path -eq '$batch' -and $c.body -match 'asx_rules\(00000001') {
    $global:fake.rules[1].etag = 'W/"99"'
    $global:fake.rules += (Rule 5 'C drafted' 1 $null (Id 3))
  } }
$run = Run @{ Apply = $true }
AssertRule $run 'A refused' 'Failed' '*Another rule named "A" is already there.*'
AssertRule $run 'B changed' 'Failed' '*The rule changed after the dry run. Run this again.*'
AssertRule $run 'C drafted' 'Skipped' 'Publish or discard its draft, then run this again.'
AssertRule $run 'D fine' 'Moved'
Assert (($fake.rules[0..2].status | Sort-Object -Unique) -eq 753840000 -and $run.exit -eq 1) 'rules that did not move are still published'

# A schedule is a row of its own, so changing it does not change the rule's ETag.
NewFake @((Rule 1 'First'), (Rule 2 'Timer'), (Rule 3 'Unreadable'), (Rule 4 'Last'))
$fake.entry[(Id 2)] = @{ Schedule = @{ On = $true; Pattern = 1 } }
$fake.hook = { param($c) if ($c.path -eq '$batch') { $global:fake.entry[(Id 2)] = @{ Schedule = @{ On = $false; Pattern = 1 } }; $global:fake.export[(Id 3)] = 'It cannot be exported.' } }
$run = Run @{ Apply = $true; SchedulerReady = $true }
AssertRule $run 'First' 'Moved'; AssertRule $run 'Timer' 'Failed' 'The rule changed after the dry run. Run this again.'
AssertRule $run 'Unreadable' 'Failed' '*It cannot be exported.*'; AssertRule $run 'Last' 'Moved'
Assert ((Calls 'batch').Count -eq 2 -and $fake.rules[1].status -eq 753840000) 'a rule whose schedule changed is not moved'

# A lost response is settled by reading both rules.
NewFake @((Rule 1 'First'), (Rule 2 'Second'))
$fake.hook = { param($c) if ($c.path -eq '$batch') { ChangeSet $c.body | Out-Null; throw 'The connection was closed.' } }
$run = Run @{ Apply = $true }
AssertRule $run 'First' 'Moved'; AssertRule $run 'Second' 'Ready'
Assert ((Calls 'batch').Count -eq 1 -and $run.exit -eq 1) 'no second batch is sent and the run stops'
NewFake @((Rule 1 'First'), (Rule 2 'Second'))
$fake.hook = { param($c) if ($c.path -eq '$batch') { $global:fake.dead = $true }; if ($global:fake.dead) { throw 'The connection was closed.' } }
$run = Run @{ Apply = $true }
AssertRule $run 'First' 'Check by hand' '*could not be read*'; AssertRule $run 'Second' 'Ready'
Assert ((Calls 'batch').Count -eq 1 -and $run.exit -eq 1) 'an unknown outcome stops the run'
NewFake @((Rule 1 'First'), (Rule 2 'Second'))
$fake.hook = { param($c) if ($c.path -eq '$batch') { $global:fake.new[(Id 1)] = 753840000; return Reply 500 '' } }
$run = Run @{ Apply = $true }
AssertRule $run 'First' 'Check by hand' '*old rule*published*new rule*published*'; AssertRule $run 'Second' 'Ready'

# Rerun, and the report after each rule.
NewFake @((Rule 1 'One'), (Rule 2 'Two')); $fake.reports = @()
$fake.hook = { param($c) if ($c.path -eq '$batch') { $global:fake.reports += (@(Import-Csv $report).Result -join ',') } }
$run = Run @{ Apply = $true }
Assert (($fake.reports -join ' ') -ceq 'Ready,Ready Moved,Ready') 'the report on disk is current after each rule'
$fake.calls.Clear(); $run = Run @{ Apply = $true }
Assert ((Calls 'batch').Count -eq 0 -and $run.exit -eq 0 -and $run.output -like '*Not carried over: 2*') 'a second run finds nothing to move'

# A report that is open in another program does not stop the run.
NewFake @((Rule 1 'One'), (Rule 2 'Two'))
$fake.hook = { param($c) if ($c.path -eq '$batch' -and !$global:fake.lock) { $global:fake.lock = [IO.File]::Open($report, 'Open', 'Read', 'Read') } }
try { $run = Run @{ Apply = $true } } finally { if ($fake.lock) { $fake.lock.Dispose() } }
Assert ($run.output -like '*Moved: One*Moved: Two*') 'each result is shown although the report is locked'
$other = [regex]::Match($run.output, '(?m)^Report: (.+?)\r?$').Groups[1].Value
Assert ($other -and $other -ne $report -and (@(Import-Csv $other).Result -join ',') -ceq 'Moved,Moved') 'the results go to another file, and it is named'
Assert ($run.exit -eq 0) 'a locked report is not a failed move'
Remove-Item $other

# The real sender, with the web request and the sign-in replaced.
function global:Get-AzContext { return @{ Account = 'x' } }
function global:Get-AzAccessToken { param($ResourceUrl, [switch] $AsSecureString, $TenantId) return @{ Token = (ConvertTo-SecureString 'SECRET-TOKEN' -AsPlainText -Force) } }
function global:Invoke-WebRequest { [CmdletBinding()] param($Uri, $Method, $Headers, $Body, $ContentType, $TimeoutSec, [switch] $SkipHttpErrorCheck, $MaximumRedirection)
  $global:sent = @{ uri = $Uri; auth = $Headers.Authorization; body = $Body; debug = $PSBoundParameters.Debug }
  return @{ StatusCode = 400; Headers = @{}; RawContentStream = [IO.MemoryStream]::new([Text.Encoding]::UTF8.GetBytes('{"error":{"message":"Créance"}}')) } }
$failure = ''; $output = ''
try { $output = & $script -EnvironmentUrl 'https://test.example/' -ReportPath $report *>&1 | Out-String } catch { $failure = "$_ $($_.Exception)" }
Assert ($sent.auth -ceq 'Bearer SECRET-TOKEN' -and $sent.uri -like 'https://test.example/api/data/v9.2/*') 'the request is signed and goes to the environment'
Assert ($failure -like '*Créance*') 'an answer is read as UTF-8'
Assert ("$output $failure" -notlike '*SECRET-TOKEN*') 'the token is never shown'
Assert ($sent.debug -is [switch] -and !$sent.debug) 'debug output, which shows request headers, is off for the request'
Remove-Item Function:\Invoke-WebRequest, Function:\Get-AzAccessToken, Function:\Get-AzContext
if (Test-Path $report) { Remove-Item $report }

'All migration tool tests passed.'
