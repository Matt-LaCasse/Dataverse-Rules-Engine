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

# Real exports kept outside the repository can be checked too: set MIGRATION_EXTRA_FIXTURES to their folder.
if ($env:MIGRATION_EXTRA_FIXTURES) {
  $extra = @(Get-ChildItem $env:MIGRATION_EXTRA_FIXTURES -Filter *.json)
  foreach ($file in $extra) { AssertConverted (Get-Content $file.FullName -Raw) $file.Name }
  "Checked $($extra.Count) extra exports."
}

'All migration tool tests passed.'
