#Requires -Version 7.4
<#
.SYNOPSIS
  Moves published rules from Ascentix Rules Engine v0.1.0.5 to Rules Engine in the same environment.
.DESCRIPTION
  Without -Apply, nothing in the environment changes. Each published rule is exported, converted and
  checked against the new version, and the result is written to a CSV report.

  With -Apply, the same checks run first. Each rule is then archived in the old version and published
  in the new one in a single transaction. The old solution is not uninstalled.

  Requires v0.1.0.5 exactly, Rules Engine 0.2.0.0 or later, and the Az.Accounts PowerShell module.
  Run it as a System Administrator, or with the author role of both versions and a role with Read on
  Solution.

  Each moved rule gets its own copy of its data model, including when several rules shared one.

  Nested condition groups gave wrong results in v0.1.0.5. A rule that uses them can fire differently
  after the move, and the report marks it.

  Not carried over: working drafts, archived and unpublished rules, revision and run history,
  rule set descriptions, diagnostics, environment variable values, role assignments, rule owners, and
  your own forms or code that call the old version.
.PARAMETER EnvironmentUrl
  The environment, for example https://contoso.crm.dynamics.com
.PARAMETER Apply
  Moves the rules. Stops before the first one if any rule failed its check.
.PARAMETER SkipFailed
  With -Apply, moves the rules that passed and leaves the others in the old version.
.PARAMETER FormsReady
  Confirms that the new form library is on every form that has the old one. -Apply needs it when a rule runs On form.
.PARAMETER SchedulerReady
  Confirms that the new scheduler is installed and turned on. -Apply needs it when a rule has a schedule.
.PARAMETER ReportPath
  Where to write the CSV report. Default: rules-engine-migration-<date and time>.csv in the current folder.
.PARAMETER TenantId
  The Microsoft Entra tenant to sign in to, when your account belongs to more than one.
.PARAMETER Send
  Replaces the web request. Used by the tests.
.EXAMPLE
  ./Migrate-FromAscentix.ps1 -EnvironmentUrl https://contoso.crm.dynamics.com

  Checks every published rule and writes the report.
.EXAMPLE
  ./Migrate-FromAscentix.ps1 -EnvironmentUrl https://contoso.crm.dynamics.com -Apply -FormsReady

  Moves the rules, some of which run On form.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [ValidatePattern('^https://[^/]+/?$')] [string] $EnvironmentUrl,
  [switch] $Apply,
  [switch] $SkipFailed,
  [switch] $FormsReady,
  [switch] $SchedulerReady,
  [string] $ReportPath,
  [string] $TenantId,
  [scriptblock] $Send
)
$ErrorActionPreference = 'Stop'
$EnvironmentUrl = $EnvironmentUrl.TrimEnd('/')
$Published = 753840000
$Archived = 2
$OnFormTrigger = '2'

function ConvertTo-JsonText($Node) {
  $options = [System.Text.Json.JsonSerializerOptions]::new()
  $options.Encoder = [System.Text.Encodings.Web.JavaScriptEncoder]::UnsafeRelaxedJsonEscaping
  return $Node.ToJsonString($options)
}

# JsonNode, not ConvertFrom-Json, which turns text that looks like a date into a date.
function Read-Entry([string] $Entry) {
  $node = $null
  try { $node = [System.Text.Json.Nodes.JsonNode]::Parse($Entry) } catch { }
  if ($node -isnot [System.Text.Json.Nodes.JsonObject] -or "$($node['Format'])" -ne '1' -or
      $node['Definition'] -isnot [System.Text.Json.Nodes.JsonObject] -or "$($node['Definition']['Format'])" -ne '1' -or
      $node['Definition']['Rows'] -isnot [System.Text.Json.Nodes.JsonArray]) {
    throw 'The export of this rule cannot be read.'
  }
  return , $node
}

# Converts only the names the engine owns: tables, columns and reference targets. Values are the user's.
function ConvertTo-NewEntry([string] $Entry) {
  $node = Read-Entry $Entry
  function Rename($Owner, $Property) {
    $name = "$($Owner[$Property])"
    if ($name.StartsWith('asx_', [StringComparison]::Ordinal)) { $Owner[$Property] = [System.Text.Json.Nodes.JsonValue]::Create('mlc_' + $name.Substring(4)) }
  }
  foreach ($row in $node['Definition']['Rows']) {
    Rename $row 'Entity'
    foreach ($attribute in $row['Attributes']) {
      Rename $attribute 'Key'
      if ($attribute['Value'] -is [System.Text.Json.Nodes.JsonObject]) { Rename $attribute['Value'] 'Entity' }
    }
  }
  return ConvertTo-JsonText $node
}

# The old solution's own tables that a rule runs on, reads or writes. They go when that solution is uninstalled.
function Get-OldTable([string] $Entry) {
  $node = Read-Entry $Entry
  $tables = foreach ($row in $node['Definition']['Rows']) {
    foreach ($attribute in $row['Attributes']) {
      if ("$($attribute['Key'])" -cin 'asx_tablelogicalname', 'asx_targettable') { "$($attribute['Value']['Value'])" }
    }
  }
  return @($tables | Where-Object { $_ -like 'asx_*' } | Sort-Object -Unique)
}

function Get-Token {
  $tenant = if ($TenantId) { @{ TenantId = $TenantId } } else { @{} }
  if (!(Get-AzContext)) { Connect-AzAccount @tenant | Out-Null }
  $token = (Get-AzAccessToken -ResourceUrl $EnvironmentUrl -AsSecureString @tenant).Token
  return $token -is [securestring] ? (ConvertFrom-SecureString $token -AsPlainText) : $token
}

# One request. Returns any HTTP answer, and throws only when there is none.
$WebSend = {
  param($Method, $Path, $Body, $Headers)
  $request = @{
    Method = $Method; Uri = "$EnvironmentUrl/api/data/v9.2/$Path"; SkipHttpErrorCheck = $true; TimeoutSec = 600; MaximumRedirection = 0
    Headers = @{ Authorization = "Bearer $(Get-Token)"; Accept = 'application/json'; 'OData-Version' = '4.0'; 'OData-MaxVersion' = '4.0' }
    ContentType = 'application/json; charset=utf-8'
  }
  foreach ($name in $Headers.Keys) { if ($name -eq 'Content-Type') { $request.ContentType = $Headers[$name] } else { $request.Headers[$name] = $Headers[$name] } }
  if ($Body) { $request.Body = [Text.Encoding]::UTF8.GetBytes($Body) }
  $ProgressPreference = 'SilentlyContinue'
  $response = Invoke-WebRequest @request -Debug:$false # Debug output shows the token.
  return @{ Status = [int]$response.StatusCode; Headers = $response.Headers; Text = [Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray()) }
}
if (!$Send) { $Send = $WebSend }

# Sends a request and waits out throttling. -Once is for a request that must not be repeated when its outcome is unknown.
function Send-Request([string] $Method, [string] $Path, [string] $Body, [hashtable] $Headers = @{}, [switch] $Once) {
  $throttled = 0; $failed = 0
  while ($true) {
    $response = $null; $lost = $null
    try { $response = & $Send $Method $Path $Body $Headers } catch { $lost = $_ }
    if ($response -and $response.Status -eq 429 -and $throttled -lt 5) {
      $throttled++
      $wait = "$(@($response.Headers['Retry-After'])[0])" -as [int]
      Start-Sleep -Seconds ($wait ? $wait : 10)
    }
    elseif (!$Once -and ($lost -or $response.Status -in 502, 503, 504) -and $failed -lt 3) { $failed++; Start-Sleep -Seconds (5 * $failed) }
    elseif ($lost) { throw $lost }
    else { return $response }
  }
}

# The message in a failed answer, wherever the error is nested.
function Get-ErrorText($Response) {
  $match = [regex]::Match($Response.Text, '"message"\s*:\s*("(?:[^"\\]|\\.)*")')
  if ($match.Success) { return [System.Text.Json.Nodes.JsonNode]::Parse($match.Groups[1].Value).ToString() }
  return "The environment answered with HTTP status $($Response.Status)."
}

function Invoke-Dataverse([string] $Method, [string] $Path, $Body) {
  $json = if ($Body) { ConvertTo-Json $Body -Depth 5 -Compress } else { '' }
  $response = Send-Request $Method $Path $json
  if ($response.Status -ge 400) {
    $failure = [InvalidOperationException]::new((Get-ErrorText $response))
    $failure.Data['Status'] = $response.Status
    throw $failure
  }
  return , [System.Text.Json.Nodes.JsonNode]::Parse($response.Text)
}

function Get-Row([string] $Path) {
  $marker = '/api/data/v9.2/'
  while ($Path) {
    $page = Invoke-Dataverse GET $Path
    foreach ($row in $page['value']) { , $row }
    $next = "$($page['@odata.nextLink'])"
    $Path = $next ? $next.Substring($next.IndexOf($marker) + $marker.Length) : ''
  }
}

function Assert-Ready {
  $versions = @{}
  try { $rows = @(Get-Row "solutions?`$select=uniquename,version&`$filter=uniquename eq 'AscentixRulesEngine' or uniquename eq 'mlc_RulesEngine'") }
  catch {
    if ($_.Exception.Data['Status'] -ne 403) { throw }
    throw 'Your account cannot read solution versions. Use a System Administrator, or add a role with Read on Solution.'
  }
  foreach ($row in $rows) {
    $versions["$($row['uniquename'])"] = "$($row['version'])"
  }
  $old = $versions['AscentixRulesEngine']; $new = $versions['mlc_RulesEngine']
  if (!$old) { throw 'The AscentixRulesEngine solution was not found in this environment.' }
  if ($old -ne '0.1.0.5') { throw "AscentixRulesEngine is at version $old. Update it to 0.1.0.5 first." }
  if (!$new) { throw 'The mlc_RulesEngine solution was not found in this environment. Install Rules Engine first.' }
  if ([version]$new -lt [version]'0.2.0.0') { throw "mlc_RulesEngine is at version $new. Update it to 0.2.0.0 or later first." }
  # Off after an import without them. A moved rule would then be published but never enforced.
  $off = @(Get-Row "sdkmessageprocessingsteps?`$select=sdkmessageprocessingstepid&`$filter=statecode eq 1 and ismanaged eq true and startswith(plugintypeid/typename,'MLC.RulesEngine.Plugin.')")
  if ($off) { throw "Rules Engine has plug-in steps that are turned off ($($off.Count)), so it would not enforce your rules. Import its solution again with plug-in steps enabled. With pac solution import, add --activate-plugins." }
  foreach ($side in @(@('asx', 'Ascentix Rules Engine'), @('mlc', 'Rules Engine'))) {
    $status = Invoke-Dataverse POST "$($side[0])_ApplyDataUpdates" @{ Mode = 'Status' }
    if ("$($status['Done'])" -ne 'true') { throw "$($side[1]) has a data update to apply. Open its Rule Builder and apply it first." }
  }
}

# Both versions compare rule and rule set names without regard to case or accents.
function Get-NameKey([string] $Name) {
  $letters = $Name.Trim().Normalize('FormD').ToCharArray() | Where-Object { [Globalization.CharUnicodeInfo]::GetUnicodeCategory($_) -ne 'NonSpacingMark' }
  return (-join $letters).ToUpperInvariant()
}

# Without a sign-in or a connection every rule would fail for the same reason, so the run stops instead.
function Test-StopsRun($ErrorRecord) {
  return $ErrorRecord.Exception.Data['Status'] -in $null, 401
}

function Test-Rule($Item, [hashtable] $Names) {
  try {
    $entry = "$((Invoke-Dataverse POST 'asx_ExportRule' @{ RuleId = $Item.RuleId })['Entry'])"
  }
  catch { if (Test-StopsRun $_) { throw }; $Item.Result = 'Failed'; $Item.Message = "Export: $($_.Exception.Message)"; return }
  try { $node = Read-Entry $entry; $Item.Entry = ConvertTo-NewEntry $entry; $tables = @(Get-OldTable $entry) }
  catch { $Item.Result = 'Failed'; $Item.Message = $_.Exception.Message; return }

  $Item.RuleSet = "$($node['RuleSet'])"
  $Item.Scheduled = "$($node['Schedule']?['On'])" -eq 'true'
  $nested = $false
  $triggers = foreach ($row in $node['Definition']['Rows']) {
    if ("$($row['Entity'])" -ceq 'asx_conditiongroup') {
      foreach ($attribute in $row['Attributes']) { if ("$($attribute['Key'])" -ceq 'asx_parentconditiongroup' -and $attribute['Value']?['Value']) { $nested = $true } }
    }
    if ("$($row['Entity'])" -ceq 'asx_rule') {
      foreach ($attribute in $row['Attributes']) { if ("$($attribute['Key'])" -ceq 'asx_triggers') { "$($attribute['Value']['Value'])" -split ',' } }
    }
  }
  $Item.OnForm = $OnFormTrigger -in $triggers

  if ($tables) { $Item.Result = 'Failed'; $Item.Message = "The rule uses $($tables -join ', '), which belongs to the old version."; return }
  $key = "$(Get-NameKey $Item.RuleSet)`n$(Get-NameKey $Item.Name)"
  if ($Names[$key]) { $Item.Result = 'Failed'; $Item.Message = "Rule $($Names[$key]) has the same name in the same rule set, or outside any set. Rename one of them."; return }

  try {
    $answer = Invoke-Dataverse POST 'mlc_ImportRule' @{ Entry = $Item.Entry; SourceEnvironment = $EnvironmentUrl; ValidateOnly = $true }
    $result = [System.Text.Json.Nodes.JsonNode]::Parse("$($answer['Result'])")
  }
  catch { if (Test-StopsRun $_) { throw }; $Item.Result = 'Failed'; $Item.Message = "Import: $($_.Exception.Message)"; return }
  $messages = @($result['Messages'] | ForEach-Object { "$_" })
  if ($nested) { $messages += 'The rule has nested condition groups, which can fire differently in the new version.' }
  $Item.Message = $messages -join ' '
  if ("$($result['Outcome'])" -in 'wouldCreate', 'wouldUpdate', 'unchanged') { $Item.Result = 'Ready'; $Names[$key] = $Item.RuleId }
  else { $Item.Result = 'Failed' }
}

function Get-MigrationPlan {
  $sets = @{}
  foreach ($row in Get-Row 'asx_rulesets?$select=asx_name') { $sets["$($row['asx_rulesetid'])"] = "$($row['asx_name'])" }
  $rows = @(Get-Row 'asx_rules?$select=asx_name,asx_tablelogicalname,statuscode,asx_publishedversion,_asx_draftof_value,_asx_ruleset_value')
  $drafts = @{}
  foreach ($row in $rows) { if ($row['_asx_draftof_value']) { $drafts["$($row['_asx_draftof_value'])"] = $true } }
  $items = foreach ($row in $rows) {
    if ($row['_asx_draftof_value']) { continue }
    [pscustomobject]@{
      RuleId = "$($row['asx_ruleid'])"; Name = "$($row['asx_name'])"; RuleSet = $sets["$($row['_asx_ruleset_value'])"]; Table = "$($row['asx_tablelogicalname'])"
      Version = "$($row['asx_publishedversion'])"; OnForm = $null; Scheduled = $null; Result = $null; Message = $null
      Status = [int]"$($row['statuscode'])"; ETag = "$($row['@odata.etag'])"; Entry = $null
    }
  }
  $items = @($items | Sort-Object Name, RuleId)
  $names = @{}; $done = 0
  foreach ($item in $items) {
    Write-Progress -Activity 'Checking rules' -Status $item.Name -PercentComplete (100 * $done++ / $items.Count)
    if ($item.Status -ne $Published) { $item.Result = 'Not carried over'; $item.Message = $item.Status -eq $Archived ? 'The rule is archived.' : 'The rule is not published.' }
    elseif ($drafts[$item.RuleId]) { $item.Result = 'Skipped'; $item.Message = 'Publish or discard its draft, then run this again.' }
    else { Test-Rule $item $names }
  }
  Write-Progress -Activity 'Checking rules' -Completed
  return $items
}

function New-MoveBatch($Item, [string] $Batch, [string] $ChangeSet) {
  $api = "$EnvironmentUrl/api/data/v9.2"
  $import = ConvertTo-Json -Compress @{ Entry = $Item.Entry; SourceEnvironment = $EnvironmentUrl; FailOnRefusal = $true; OverwriteTargetChanges = $false }
  $part = "--$ChangeSet", 'Content-Type: application/http', 'Content-Transfer-Encoding: binary'
  return (@(
      "--$Batch", "Content-Type: multipart/mixed; boundary=$ChangeSet", ''
      $part; 'Content-ID: 1', '', "PATCH $api/asx_rules($($Item.RuleId)) HTTP/1.1", 'Content-Type: application/json', "If-Match: $($Item.ETag)", ''
      "{`"statecode`":1,`"statuscode`":$Archived}"
      $part; 'Content-ID: 2', '', "POST $api/mlc_ImportRule HTTP/1.1", 'Content-Type: application/json', ''
      $import
      "--$ChangeSet--", "--$Batch--", ''
    ) -join "`r`n")
}

function Get-StatusName([string] $Status) {
  switch ($Status) { '' { 'missing' } "$Published" { 'published' } "$Archived" { 'archived' } default { 'not published' } }
}

# Moves one rule and sets its result. Returns whether the run can go on to the next rule.
function Move-Rule($Item) {
  $drafts = @(Get-Row "asx_rules?`$select=_asx_draftof_value&`$filter=_asx_draftof_value eq $($Item.RuleId)")
  if (@($drafts | Where-Object { "$($_['_asx_draftof_value'])" -eq $Item.RuleId }).Count) {
    $Item.Result = 'Skipped'; $Item.Message = 'Publish or discard its draft, then run this again.'; return $true
  }
  # The ETag in the change set does not cover the rule's schedule, which is a row of its own.
  try { $now = ConvertTo-NewEntry "$((Invoke-Dataverse POST 'asx_ExportRule' @{ RuleId = $Item.RuleId })['Entry'])" }
  catch { if (Test-StopsRun $_) { throw }; $Item.Result = 'Failed'; $Item.Message = "Export: $($_.Exception.Message)"; return $true }
  if ($now -cne $Item.Entry) { $Item.Result = 'Failed'; $Item.Message = 'The rule changed after the dry run. Run this again.'; return $true }
  $batch = "batch_$([guid]::NewGuid())"
  $response = $null
  try { $response = Send-Request POST '$batch' (New-MoveBatch $Item $batch "changeset_$([guid]::NewGuid())") @{ 'Content-Type' = "multipart/mixed; boundary=$batch" } -Once }
  catch { Write-Verbose $_.Exception.Message }
  $answered = $response -and $response.Status -lt 500

  # The rules themselves say what happened, whatever the answer was.
  try {
    $old = Get-StatusName "$((Invoke-Dataverse GET "asx_rules($($Item.RuleId))?`$select=statuscode")['statuscode'])"
    $new = Get-StatusName "$(@(Get-Row "mlc_rules?`$select=statuscode&`$filter=mlc_ruleid eq $($Item.RuleId)")[0]?['statuscode'])"
  }
  catch {
    $Item.Result = 'Check by hand'; $Item.Message = "The rules could not be read after the move: $($_.Exception.Message)"; return $false
  }
  if ($old -eq 'archived' -and $new -eq 'published') { $Item.Result = 'Moved'; return $answered }
  if ($old -ne 'published' -or $new -eq 'published') {
    $Item.Result = 'Check by hand'; $Item.Message = "The old rule is $old and the new rule is $new."; return $false
  }
  $Item.Result = 'Failed'
  if (!$answered) { $Item.Message = 'No answer arrived, so the move may still be running. Run this again in a few minutes.'; return $false }
  $changed = $response.Status -eq 412 -or $response.Text -match 'HTTP/1\.1 412'
  $Item.Message = $changed ? 'The rule changed after the dry run. Run this again.' : "Import: $(Get-ErrorText $response)"
  return $true
}

function Write-Report($Items) {
  $Items | Select-Object RuleId, Name, RuleSet, Table, Version, OnForm, Scheduled, Result, Message | Export-Csv $ReportPath -Encoding utf8BOM
}

function Show-EnvironmentVariable {
  $names = 'asx_BulkWrites', 'asx_CaptureDiagnostics'
  try {
    $rows = @(Get-Row "environmentvariabledefinitions?`$select=schemaname,defaultvalue&`$filter=schemaname eq '$($names[0])' or schemaname eq '$($names[1])'&`$expand=environmentvariabledefinition_environmentvariablevalue(`$select=value)")
  }
  catch { if (Test-StopsRun $_) { throw }; $rows = @() }
  if ($rows.Count -ne $names.Count) { Write-Host 'Environment variable values were not checked.'; return }
  foreach ($row in $rows) {
    $value = "$(@($row['environmentvariabledefinition_environmentvariablevalue'])[0]?['value'])"
    if ($value -and $value -ne "$($row['defaultvalue'])") {
      $name = "$($row['schemaname'])"
      Write-Host "$name is set to $value. Set $($name -replace '^asx_', 'mlc_') to the same value if you want to keep it."
    }
  }
}

if ($MyInvocation.InvocationName -eq '.') { return }

if ($Send -eq $WebSend -and !(Get-Command Get-AzAccessToken -ErrorAction Ignore)) {
  throw 'Install the Az.Accounts module: Install-Module Az.Accounts -Scope CurrentUser'
}
if (!$ReportPath) { $ReportPath = "rules-engine-migration-$(Get-Date -Format 'yyyyMMdd-HHmmss').csv" }
$user = Invoke-Dataverse GET "systemusers($((Invoke-Dataverse GET 'WhoAmI')['UserId']))?`$select=domainname"
Write-Host "Environment: $EnvironmentUrl"
Write-Host "Signed in as: $($user['domainname'])"
Assert-Ready
$items = @(Get-MigrationPlan)
Write-Report $items

function Show-Count { $items | Group-Object Result | Sort-Object Name | ForEach-Object { Write-Host "$($_.Name): $($_.Count)" } }
Show-Count
Show-EnvironmentVariable
$ready = @($items | Where-Object Result -eq 'Ready')
$needed = @(
  if (!$FormsReady -and $ready.OnForm -contains $true) { '-FormsReady, after the new form library is on every form that has the old one' }
  if (!$SchedulerReady -and $ready.Scheduled -contains $true) { '-SchedulerReady, after the new scheduler is installed and turned on' }
  if (!$SkipFailed -and $items.Result -contains 'Failed') { '-SkipFailed, to leave the failed rules in the old version' }
)
foreach ($switch in $needed) { Write-Host "-Apply needs $switch." }

if ($Apply -and $needed) { Write-Host 'Nothing was moved.' }
elseif ($Apply -and $ready) {
  $done = 0
  foreach ($item in $ready) {
    Write-Progress -Activity 'Moving rules' -Status $item.Name -PercentComplete (100 * $done++ / $ready.Count)
    $continue = Move-Rule $item
    Write-Host "$($item.Result): $($item.Name) $($item.Message)"
    try { Write-Report $items }
    catch {
      # The file is probably open in another program. The rest goes to a new one.
      Write-Host "The report could not be written: $($_.Exception.Message)"
      $ReportPath = $ReportPath -replace '(\.[^.\\/]*)?$', "-$(Get-Date -Format 'HHmmssfff')`$1"
      try { Write-Report $items } catch { Write-Host "The new report could not be written either: $($_.Exception.Message)" }
    }
    if (!$continue) { Write-Host 'Stopped. The rules still marked Ready were not moved.'; break }
  }
  Write-Progress -Activity 'Moving rules' -Completed
  Show-Count
}
Write-Host "Report: $ReportPath"
$good = 'Not carried over', ($Apply ? 'Moved' : 'Ready')
exit (@($items | Where-Object Result -notin $good).Count ? 1 : 0)
