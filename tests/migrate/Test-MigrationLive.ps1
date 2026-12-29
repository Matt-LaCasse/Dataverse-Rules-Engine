<#
.SYNOPSIS
  Runs the migration in a disposable environment that has both versions, the sample app and the rules
  the fixtures were exported from. It moves those rules, and makes and deletes rules named MIG.
.DESCRIPTION
  Sign in first with Connect-AzAccount as an application user or a person who is a System Administrator there.
#>
param(
  [Parameter(Mandatory)] [string] $EnvironmentUrl,
  [Parameter(Mandatory)] [string] $TestEnvironment
)
$ErrorActionPreference = 'Stop'
if (([uri]$EnvironmentUrl).Host -ne $TestEnvironment) { throw '-TestEnvironment must be the host name of -EnvironmentUrl.' }
$script = Join-Path $PSScriptRoot '../../scripts/migrate/Migrate-FromAscentix.ps1'
. $script -EnvironmentUrl $EnvironmentUrl
$report = Join-Path ([IO.Path]::GetTempPath()) "migration-live-$PID.csv"
$failed = 0
function Check([string] $Name, $Passed, $Detail) {
  Write-Host "$($Passed ? 'PASS' : 'FAIL')  $Name$($Passed ? '' : "  ($Detail)")"
  if (!$Passed) { $script:failed++ }
}

# ---- Helpers for making and reading rules ----

function New-Row([string] $Set, $Body) {
  $response = Send-Request POST $Set (ConvertTo-Json $Body -Depth 5) @{}
  if ($response.Status -ge 400) { throw "${Set}: $(Get-ErrorText $response)" }
  return [regex]::Match("$(@($response.Headers['OData-EntityId'])[0])", '\(([^)]+)\)').Groups[1].Value
}
function Update-Row([string] $Path, $Body) {
  $response = Send-Request PATCH $Path (ConvertTo-Json $Body) @{ 'If-Match' = '*' }
  if ($response.Status -ge 400) { throw "${Path}: $(Get-ErrorText $response)" }
}
$navigation = @{}
function Link([string] $Table, [string] $Column, [string] $Set, [string] $Id) {
  $key = "$Table.$Column"
  if (!$navigation[$key]) {
    $relations = Invoke-Dataverse GET "EntityDefinitions(LogicalName='$Table')/ManyToOneRelationships?`$select=ReferencingAttribute,ReferencingEntityNavigationPropertyName&`$filter=ReferencingAttribute eq '$Column'"
    $navigation[$key] = "$($relations['value'][0]['ReferencingEntityNavigationPropertyName'])"
  }
  return @{ "$($navigation[$key])@odata.bind" = "/$Set($Id)" }
}
# A published rule that refuses an order whose contact phone is $Phone.
function New-BlockingRule([string] $Prefix, [string] $Name, [string] $Phone, [string] $Table = 'sample_order') {
  $column = $Table -eq 'sample_order' ? 'sample_contactphone' : 'asx_name'
  $root = New-Row "${Prefix}_tableconfigs" @{ "${Prefix}_name" = "$Name root"; "${Prefix}_tablelogicalname" = $Table; "${Prefix}_tableconfigtype" = 1 }
  $rule = New-Row "${Prefix}_rules" (@{ "${Prefix}_name" = $Name; "${Prefix}_tablelogicalname" = $Table; "${Prefix}_triggers" = '1' } + (Link "${Prefix}_rule" "${Prefix}_roottableconfig" "${Prefix}_tableconfigs" $root))
  $group = New-Row "${Prefix}_conditiongroups" (@{ "${Prefix}_name" = 'Blocked'; "${Prefix}_logicaloperator" = 1; "${Prefix}_isexecutioncondition" = $false } + (Link "${Prefix}_conditiongroup" "${Prefix}_rule" "${Prefix}_rules" $rule))
  New-Row "${Prefix}_ruleconditions" (@{ "${Prefix}_name" = 'Phone'; "${Prefix}_conditiontype" = 1; "${Prefix}_comparisoncolumn" = $column; "${Prefix}_comparisonoperator" = 1; "${Prefix}_comparisonvalue" = $Phone; "${Prefix}_comparisonvaluesource" = 1 } +
    (Link "${Prefix}_rulecondition" "${Prefix}_conditiongroup" "${Prefix}_conditiongroups" $group) + (Link "${Prefix}_rulecondition" "${Prefix}_tableconfig" "${Prefix}_tableconfigs" $root)) | Out-Null
  $action = New-Row "${Prefix}_ruleactions" (@{ "${Prefix}_name" = 'Block'; "${Prefix}_actiontype" = 4; "${Prefix}_message" = "blocked by $Prefix $Name. Créance refusée $([char]::ConvertFromUtf32(0x1F6D1)) asx_ruleset"; "${Prefix}_severity" = 3; "${Prefix}_order" = 1; "${Prefix}_isactive" = $true } + (Link "${Prefix}_ruleaction" "${Prefix}_rule" "${Prefix}_rules" $rule))
  $tree = New-Row "${Prefix}_actionconditiongroups" (@{ "${Prefix}_name" = 'All'; "${Prefix}_logicaloperator" = 1; "${Prefix}_order" = 1 } + (Link "${Prefix}_actionconditiongroup" "${Prefix}_ruleaction" "${Prefix}_ruleactions" $action))
  New-Row "${Prefix}_actionconditiontests" (@{ "${Prefix}_name" = 'Blocked'; "${Prefix}_expected" = $true; "${Prefix}_order" = 1 } + (Link "${Prefix}_actionconditiontest" "${Prefix}_actionconditiongroup" "${Prefix}_actionconditiongroups" $tree) + (Link "${Prefix}_actionconditiontest" "${Prefix}_outcome" "${Prefix}_conditiongroups" $group)) | Out-Null
  Update-Row "${Prefix}_rules($rule)" @{ statuscode = $Published }
  return $rule
}
# What refuses an order with this phone: the error text, or '' when it is saved.
function Get-Refusal([string] $Phone) {
  $response = Send-Request POST 'sample_orders' (ConvertTo-Json @{ sample_name = 'ZZ_MIG'; sample_contactphone = $Phone }) @{}
  if ($response.Status -ge 400) { return Get-ErrorText $response }
  $id = [regex]::Match("$(@($response.Headers['OData-EntityId'])[0])", '\(([^)]+)\)').Groups[1].Value
  Send-Request DELETE "sample_orders($id)" '' @{} | Out-Null
  return ''
}
# A published rule can take a moment to be enforced, so this waits up to a minute.
function Wait-Refusal([string] $Phone, [string] $Pattern) {
  foreach ($attempt in 1..12) { $text = Get-Refusal $Phone; if ($text -like $Pattern) { return $text }; Start-Sleep 5 }
  return "last answer: '$text'"
}
function Get-Status([string] $Prefix, [string] $Id) { return Get-StatusName "$(@(Get-Row "${Prefix}_rules?`$select=statuscode&`$filter=${Prefix}_ruleid eq $Id")[0]?['statuscode'])" }
function Get-Snapshot {
  return (@(foreach ($prefix in 'asx', 'mlc') { foreach ($row in Get-Row "${prefix}_rules?`$select=statuscode,modifiedon&`$orderby=${prefix}_ruleid") { "$($row["${prefix}_ruleid"]) $($row['statuscode']) $($row['modifiedon'])" } }) -join "`n")
}
function Run([hashtable] $Options = @{}) {
  $output = & $script -EnvironmentUrl $EnvironmentUrl -ReportPath $report @Options 6>&1 | Out-String
  return @{ output = $output; exit = $LASTEXITCODE; rows = @(Import-Csv $report) }
}
function Result($Run, [string] $Id) { return $Run.rows | Where-Object RuleId -eq $Id }

# ---- Prepare ----

$ids = @{}
function Remove-TestRow([string] $Prefix, [string] $Table, [string] $Extra) {
  foreach ($row in @(Get-Row "${Prefix}_${Table}s?`$select=${Prefix}_name&`$filter=startswith(${Prefix}_name,'MIG ')$Extra")) {
    $response = Send-Request DELETE "${Prefix}_${Table}s($($row["${Prefix}_${Table}id"]))" '' @{}
    if ($response.Status -ge 400) { throw "Deleting $($row["${Prefix}_name"]): $(Get-ErrorText $response)" }
  }
}
function Remove-TestRule {
  foreach ($prefix in 'asx', 'mlc') { Remove-TestRow $prefix 'rule' " and _${prefix}_draftof_value eq null"; Remove-TestRow $prefix 'ruleset' '' }
}
Remove-TestRule
foreach ($name in 'MIG collision', 'MIG import error', 'MIG changed', 'MIG drafted') { $ids[$name] = New-BlockingRule asx $name "BLOCK $name" }
$ids['same 1'] = New-BlockingRule asx 'MIG same' 'BLOCK same 1'
$ids['same 2'] = New-BlockingRule asx 'MIG Same' 'BLOCK same 2'
$ids['engine'] = New-BlockingRule asx 'MIG on asx_ruleset' 'never' 'asx_ruleset'
Invoke-Dataverse POST 'asx_OpenRuleDraft' @{ RuleId = $ids['MIG drafted'] } | Out-Null
$enforced = Wait-Refusal 'BLOCK MIG collision' '*blocked by asx*'
Check 'an old rule enforces before the migration' ($enforced -like '*blocked by asx*') $enforced

# ---- Dry run ----

$before = Get-Snapshot
$run = Run
Check 'the dry run changes no rule' ((Get-Snapshot) -ceq $before) 'the rules differ'
$notReady = @($run.rows | Where-Object Result -notin 'Ready', 'Not carried over')
Check 'only the prepared rules are not ready' ($notReady.Count -eq 3) (($notReady | ForEach-Object { "$($_.Name): $($_.Result) $($_.Message)" }) -join '; ')
Check 'the rule with a draft is skipped' ((Result $run $ids['MIG drafted']).Result -eq 'Skipped') (Result $run $ids['MIG drafted'])
Check 'one of two rules with the same name fails' ((@((Result $run $ids['same 1']).Result, (Result $run $ids['same 2']).Result) | Sort-Object) -join ',' -eq 'Failed,Ready') (Result $run $ids['same 2'])
Check 'the rule on asx_ruleset fails' ((Result $run $ids['engine']).Message -like '*asx_ruleset*') (Result $run $ids['engine'])

$run = Run @{ Apply = $true }
Check 'apply stops at the gates' ($run.output -like '*Nothing was moved.*' -and (Get-Snapshot) -ceq $before) $run.output

# ---- Forced failures: only one rule is listed, and something happens just before its change set ----

function Run-Forced([string] $Name, [scriptblock] $JustBefore) {
  $global:forced = @{ id = $ids[$Name]; before = $JustBefore; send = $WebSend }
  $wrapped = {
    param($Method, $Path, $Body, $Headers)
    if ($Path -eq '$batch') { $changed = & $global:forced.before $Body; if ($changed) { $Body = $changed } }
    $response = & $global:forced.send $Method $Path $Body $Headers
    if ($Path -like 'asx_rules`?*') {
      $node = [System.Text.Json.Nodes.JsonNode]::Parse($response.Text); $rows = $node['value']
      for ($i = $rows.Count - 1; $i -ge 0; $i--) { if ("$($rows[$i]['asx_ruleid'])" -ne $global:forced.id) { $rows.RemoveAt($i) } }
      $response.Text = $node.ToJsonString()
    }
    return $response
  }
  $run = Run @{ Apply = $true; Send = $wrapped }
  $row = Result $run $ids[$Name]
  Write-Host "      $($row.Result): $($row.Message)"
  Check "${Name}: reported as failed" ($row.Result -eq 'Failed' -and $run.exit -eq 1) $row
  Check "${Name}: the old rule is still published" ((Get-Status asx $ids[$Name]) -eq 'published') (Get-Status asx $ids[$Name])
  Check "${Name}: nothing was imported" ((Get-Status mlc $ids[$Name]) -eq 'missing') (Get-Status mlc $ids[$Name])
  $text = Wait-Refusal "BLOCK $Name" "*blocked by asx $Name*"
  Check "${Name}: the old rule still enforces" ($text -like "*blocked by asx $Name*") $text
  return $row
}
$row = Run-Forced 'MIG collision' { $script:other = New-BlockingRule mlc 'MIG collision' 'other phone'; $null }
Check 'MIG collision: for the expected reason' ($row.Message -like '*Another rule named*') $row.Message
$row = Run-Forced 'MIG import error' {
  param($Body)
  $line = [regex]::Match($Body, '(?m)^\{(?=.*"Entry").*?(?=\r?$)').Value
  $import = [System.Text.Json.Nodes.JsonNode]::Parse($line); $entry = [System.Text.Json.Nodes.JsonNode]::Parse("$($import['Entry'])"); $rows = $entry['Definition']['Rows']
  for ($i = $rows.Count - 1; $i -ge 0; $i--) { if ("$($rows[$i]['Entity'])" -eq 'mlc_tableconfig') { $rows.RemoveAt($i) } }
  $import['Entry'] = $entry.ToJsonString()
  $Body.Replace($line, $import.ToJsonString())
}
Check 'MIG import error: for the expected reason' ($row.Message -like '*outside the rule*') $row.Message
$set = New-Row 'asx_rulesets' @{ asx_name = 'MIG set' }
$row = Run-Forced 'MIG changed' { Update-Row "asx_rules($($ids['MIG changed']))" (Link asx_rule asx_ruleset asx_rulesets $set); $null }
Check 'MIG changed: for the expected reason' ($row.Message -like 'The rule changed after the dry run*') $row.Message

# ---- Apply ----

$exports = @{}
foreach ($item in (Run).rows | Where-Object Result -eq 'Ready') { $exports[$item.RuleId] = "$((Invoke-Dataverse POST 'asx_ExportRule' @{ RuleId = $item.RuleId })['Entry'])" }
$run = Run @{ Apply = $true; SkipFailed = $true; FormsReady = $true; SchedulerReady = $true }
$moved = @($run.rows | Where-Object Result -eq 'Moved')
Check "every ready rule moved ($($exports.Count))" ($moved.Count -eq $exports.Count -and $exports.Count -ge 3) $run.output
# The rules the fixtures came from, whichever run moved them.
foreach ($file in Get-ChildItem (Join-Path $PSScriptRoot 'fixtures') -Filter *.json) {
  $text = [IO.File]::ReadAllText($file.FullName); $id = "$([System.Text.Json.Nodes.JsonNode]::Parse($text)['Id'])"
  if ((Get-Status mlc $id) -eq 'published') { $exports[$id] = $text }
}
function Get-Comparable([string] $Text) {
  if ($Text -match '^[\[{]') { try { return [System.Text.Json.Nodes.JsonNode]::Parse($Text).ToJsonString() } catch { } }
  return $Text
}
foreach ($item in $run.rows | Where-Object { $exports[$_.RuleId] }) {
  $old = [System.Text.Json.Nodes.JsonNode]::Parse((ConvertTo-NewEntry $exports[$item.RuleId]))
  $new = [System.Text.Json.Nodes.JsonNode]::Parse("$((Invoke-Dataverse POST 'mlc_ExportRule' @{ RuleId = $item.RuleId })['Entry'])")
  $same = { param($Node) @(
      "$($Node['Id'])", "$($Node['Name'])", "$($Node['RuleSet'])", "$($Node['Schedule']?.ToJsonString())"
      foreach ($row in $Node['Definition']['Rows']) { foreach ($a in $row['Attributes']) { $v = $a['Value']; if ("$($v['Kind'])" -notin 'reference', 'null' -and "$($a['Key'])" -ne 'mlc_isprivate') { "$($row['Entity']).$($a['Key'])=$(Get-Comparable "$($v['Value'])")" } } }) | Sort-Object }
  # The import gives the rule its own copy of the data model, so node IDs inside text differ.
  $ids1 = (& $same $old) -replace '[0-9a-f]{8}-[0-9a-f-]{27}', 'ID'; $ids2 = (& $same $new) -replace '[0-9a-f]{8}-[0-9a-f-]{27}', 'ID'
  $difference = @(Compare-Object ($ids1 | Sort-Object) ($ids2 | Sort-Object) -CaseSensitive)
  Check "$($item.Name): same ID, name, set, schedule and values" ("$($new['Id'])" -eq $item.RuleId -and !$difference) (($difference | ForEach-Object { "$($_.SideIndicator) $($_.InputObject)" }) -join '; ')
}
$message = "blocked by asx MIG import error. Créance refusée $([char]::ConvertFromUtf32(0x1F6D1)) asx_ruleset"
$text = Wait-Refusal 'BLOCK MIG import error' "*$message*"
Check 'a moved rule refuses the order, with its French text, emoji and asx_ text' ($text.Contains($message)) $text
# With the new rule off, nothing refuses the order for this reason, so the old engine is no longer enforcing it.
$message = 'blocked by asx MIG changed'
$text = Wait-Refusal 'BLOCK MIG changed' "*$message*"
Check 'a second moved rule is enforced' ($text -like "*$message*") $text
Update-Row "mlc_rules($($ids['MIG changed']))" @{ statuscode = 1 }
foreach ($attempt in 1..12) { $text = Get-Refusal 'BLOCK MIG changed'; if ($text -notlike "*$message*") { break }; Start-Sleep 5 }
Check 'the old engine no longer enforces it' ($text -notlike "*$message*") $text

# ---- Second run ----

$snapshot = Get-Snapshot
$run = Run @{ Apply = $true; SkipFailed = $true; FormsReady = $true; SchedulerReady = $true }
Check 'the second run moves nothing' (!($run.rows | Where-Object Result -eq 'Moved') -and (Get-Snapshot) -ceq $snapshot) $run.output
Check 'the second run still reports the prepared rules' (($run.rows | Where-Object Result -in 'Failed', 'Skipped').Count -eq 4) (($run.rows | Where-Object Result -in 'Failed', 'Skipped' | ForEach-Object { "$($_.Name): $($_.Message)" }) -join '; ')
Remove-Item $report
Remove-TestRule
if ($failed) { throw "$failed live checks failed." }
'All live migration checks passed.'
