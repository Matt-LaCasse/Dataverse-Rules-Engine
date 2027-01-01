---
title: Schema Reference
section: Developer Reference
order: 401
slug: schema-reference
---

# Schema Reference

Rules are ordinary Dataverse records in `mlc_`-prefixed tables (the default publisher prefix).
Every table also has the standard `mlc_name` primary column. For what the objects mean, see *Core
Concepts*.

## Global choices

Global and single-select unless marked. Values are stable integers: match on the value, not the
label.

| Choice | Schema name | Values |
|---|---|---|
| Logical Operator | `mlc_logicaloperator` | And = 1, Or = 2 |
| Table Config Type | `mlc_tableconfigtype` | Root Table = 1, Lookup Table = 2, Child Table = 3 |
| Condition Type | `mlc_conditiontype` | Field Comparison = 1, Row Count = 2, Regex Match = 3, Calculation = 4 |
| Comparison Operator | `mlc_comparisonoperator` | Equals = 1, Not Equals = 2, Greater Than = 3, Greater Than Or Equal = 4, Less Than = 5, Less Than Or Equal = 6, Contains = 7, Does Not Contain = 8, Is Null = 9, Is Not Null = 10 |
| Severity | `mlc_severity` | Information = 1, Warning = 2, Error = 3 |
| Action Type | `mlc_actiontype` | Set Visible = 1, Set Required = 2, Show Message = 3, Block = 4, Create Record = 5, Update Record = 6, Delete Record = 7, Deactivate Record = 8 |
| Action Fire On | `mlc_actionfireon` | On Match = 1, On No Match = 2 (retired, see *Rule Action*) |
| Triggers *(multi-select)* | `mlc_triggers` | On Create = 1, On Form = 2, On demand = 3 (formerly Manual), On Update = 4, On Delete = 5 |
| Channel *(multi-select)* | `mlc_channel` | Standard = 1, Portal = 2 |
| Comparison Value Source | `mlc_comparisonvaluesource` | Literal = 1, Field Reference = 2, Template = 3, Date Expression = 4 |
| Criterion Type | `mlc_criteriontype` | Comparison = 1, Exists = 2 |

## Core tables

### Rule (`mlc_rule`)

Lifecycle is the standard `statecode`/`statuscode` pair (*Rule Lifecycle*: Draft, Published,
Archived). A rule is published through its working draft: call
`mlc_OpenRuleDraft` (*Custom APIs*), then set the draft's `statuscode` to 753840000. For a rule that has
never been published, set `statecode` 0 and `statuscode` 753840000 on the rule itself.

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Table Logical Name | `mlc_tablelogicalname` | Text | Yes | The entity the rule applies to |
| Triggers | `mlc_triggers` | Choice (multi) → `mlc_triggers` | Yes | At least one |
| Channels | `mlc_channels` | Choice (multi) → `mlc_channel` | No | Empty means all channels |
| Effective From | `mlc_effectivefrom` | DateTime (UTC) | No | Null = open start |
| Effective To | `mlc_effectiveto` | DateTime (UTC) | No | Null = open end |
| Evaluation Context | `mlc_evaluationcontext` | Choice (local) | No | User = 1 (default), System = 2 |
| Evaluation Time Zone | `mlc_evaluationtimezone` | Text (100) | No | The rule time zone. Blank means UTC |
| Rule Set | `mlc_ruleset` | Lookup → `mlc_ruleset` | No | The set the rule moves between environments with |
| Root Table Config | `mlc_roottableconfig` | Lookup → `mlc_tableconfig` | Yes | The root of the rule's Table Config tree |
| Trigger Columns | `mlc_triggercolumns` | Multiline Text (4000) | No | JSON array of root-table column logical names. OnUpdate only. The rule also fires when one of these columns changes (unioned with the columns its conditions reference) |
| Runs for | `mlc_ondemandscope` | Choice (local) | No | On demand only: a record it's given (1, default) or all records that pass its execution conditions (2) |
| Published Revision | `mlc_publishedrevision` | Lookup → `mlc_rulerevision` | No | The version being enforced. Set by the engine |
| Published Version | `mlc_publishedversion` | Whole Number | No | That version's number. Set by the engine |
| Working Draft Of | `mlc_draftof` | Lookup → `mlc_rule` | No | Set only on a working draft: the published rule it belongs to |
| Draft Base Version | `mlc_draftbaseversion` | Whole Number | No | The published version the working draft started from |

`mlc_draftstamp` and `mlc_publishhash` are internal to publishing.

### Table Config (`mlc_tableconfig`)

A node in the traversal tree, self-referential through Parent Table.

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Table Logical Name | `mlc_tablelogicalname` | Text | Yes | Dataverse entity logical name |
| Table Config Type | `mlc_tableconfigtype` | Choice → `mlc_tableconfigtype` | Yes | Root / Lookup / Child |
| Parent Table | `mlc_parenttable` | Lookup → `mlc_tableconfig` | No | Self-referential |
| Lookup Column Logical Name | `mlc_lookupcolumnlogicalname` | Text | No | Lookup Table nodes only |
| Child Link Field | `mlc_childlinkfield` | Text | No | Child Table nodes only |
| Lookup Target Id Attribute | `mlc_lookuptargetidattribute` | Text | No | Lookup Table nodes only: the target table's primary-id attribute |
| Private Rule Model | `mlc_isprivate` | Yes/No | No | Yes = a rule's own copy of a data model, left out of the shared list. Default No |

### Condition Group (`mlc_conditiongroup`)

An AND/OR node in a rule's condition tree (self-referential).

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Rule | `mlc_rule` | Lookup → `mlc_rule` | Yes | Parent rule |
| Parent Condition Group | `mlc_parentconditiongroup` | Lookup → `mlc_conditiongroup` | No | Self-referential |
| Logical Operator | `mlc_logicaloperator` | Choice → `mlc_logicaloperator` | Yes | And / Or |
| Is Execution Condition | `mlc_isexecutioncondition` | Yes/No | Yes | Marks a group as a rule gate, evaluated before the validation groups |
| Name | `mlc_name` | Text | Yes | On a top-level validation group, the outcome's name, unique in the rule |

A top-level validation group is an **outcome**. Actions test outcomes to decide when to fire
(*Action Condition Group*).

### Rule Condition (`mlc_rulecondition`)

A leaf check inside a Condition Group.

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Condition Group | `mlc_conditiongroup` | Lookup → `mlc_conditiongroup` | Yes | Parent group |
| Table Config | `mlc_tableconfig` | Lookup → `mlc_tableconfig` | Yes | Which node this condition evaluates |
| Condition Type | `mlc_conditiontype` | Choice → `mlc_conditiontype` | Yes | Field Comparison / Row Count / Regex Match / Calculation |
| Comparison Column | `mlc_comparisoncolumn` | Text | No | Field to evaluate (also the target column for Regex Match) |
| Comparison Operator | `mlc_comparisonoperator` | Choice → `mlc_comparisonoperator` | No | Field Comparison only |
| Comparison Value | `mlc_comparisonvalue` | Multiline text | No | Literal value. For Regex Match, the pattern |
| Min / Max Expected Rows | `mlc_minexpectedrows` / `mlc_maxexpectedrows` | Whole Number | No | Row Count only |
| Comparison Value Source | `mlc_comparisonvaluesource` | Choice → `mlc_comparisonvaluesource` | No | Blank = Literal. Template and Date Expression store their payload in `mlc_comparisonvalue` (template text / date-expression JSON) rather than the node/column fields |
| Comparison Value Node | `mlc_comparisonvaluenode` | Lookup → `mlc_tableconfig` | No | Field Reference right-hand node (see *Value nodes* below) |
| Comparison Value Column | `mlc_comparisonvaluecolumn` | Text | No | Field Reference right-hand column |
| Condition Expression | `mlc_conditionexpression` | Multiline Text (4000) | No | LHS math expression (mathexpr) for a Calculation condition: aggregates over child collections + arithmetic, compared by a numeric operator to the RHS |
| Expression Filters | `mlc_expressionfilters` | Multiline text (JSON) | No | The row filters of a Calculation condition's aggregates |

### Rule Action (`mlc_ruleaction`)

An action fires only when its *Fires when* tree holds (the next two tables). With no tree it never
fires.

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Rule | `mlc_rule` | Lookup → `mlc_rule` | Yes | Parent rule |
| Action Type | `mlc_actiontype` | Choice → `mlc_actiontype` | Yes | What to do |
| Fire On | `mlc_fireon` | Choice → `mlc_actionfireon` | No | Retired: the engine doesn't read it. Data update 1 converts and clears it (*Data Updates*). It will be removed in the next release |
| Target Column | `mlc_targetcolumn` | Text | No | Set Visible / Set Required target. Blank on a form-level Block |
| Value | `mlc_valuebool` | Yes/No | No | Show for Set Visible, required for Set Required |
| Apply Inverse When Not Fired | `mlc_applyinversewhennotfired` | Yes/No | No | Reserved: not consumed by the current runtime and not shown in the visual editor |
| Message | `mlc_message` | Multiline text | No | Show Message / Block text (default/fallback, see `mlc_localizedmessage` for per-language overrides) |
| Severity | `mlc_severity` | Choice → `mlc_severity` | No | Notification level |
| Target Table | `mlc_targettable` | Text | No | Create Record target |
| Target Node | `mlc_targetnode` | Lookup → `mlc_tableconfig` | No | Update / Delete / Deactivate target: a single-cardinality node (one record) or a collection node (every row, filtered by the Rows filter). Create Record: optional. A collection node means one record per filtered row (see *Value nodes* below) |
| Field Mapping | `mlc_fieldmapping` | Multiline text (JSON) | No | Create/Update value map. Deactivate Record: `statuscode` only |
| Order | `mlc_order` | Whole Number | No | Execution order |
| Is Active | `mlc_isactive` | Yes/No | No | Default Yes |
| Also Apply To Previous | `mlc_applytoprevious` | Yes/No | No | Update Record only: when the save changes the lookup above the target node, also apply the action to the record the lookup pointed to before the save. Default No |

### Action Condition Group (`mlc_actionconditiongroup`)

A node of an action's *Fires when* tree: outcome tests combined with ALL or ANY.

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Rule Action | `mlc_ruleaction` | Lookup → `mlc_ruleaction` | Yes | The action the node belongs to. Every node carries it, not just the root |
| Parent Group | `mlc_parentgroup` | Lookup → `mlc_actionconditiongroup` | No | Blank = the root. An action has at most one root |
| Logical Operator | `mlc_logicaloperator` | Choice | Yes | ALL = 1 (every child must hold), ANY = 2 (at least one must hold) |
| Order | `mlc_order` | Whole Number | No | Position among siblings |

A root ALL group with no children always holds ("Always, when the rule runs").

### Action Condition Test (`mlc_actionconditiontest`)

A leaf of a *Fires when* tree: "this outcome is true" or "this outcome is false".

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Group | `mlc_actionconditiongroup` | Lookup → `mlc_actionconditiongroup` | Yes | The group the test is in |
| Outcome | `mlc_outcome` | Lookup → `mlc_conditiongroup` | Yes | A top-level validation group of the same rule. Deleting the outcome removes the link, and publishing then reports an error |
| Expected | `mlc_expected` | Yes/No | Yes | Yes = "is true" (default), No = "is false" |
| Order | `mlc_order` | Whole Number | No | Position among siblings |

## Value nodes

`mlc_comparisonvaluenode` (condition) and `mlc_targetnode` (action) both point into the rule's
`mlc_tableconfig` tree.

| Lookup | Accepts |
|---|---|
| `mlc_comparisonvaluenode` | A **single-cardinality** node only: Root (the triggering record) or Lookup (one related record), never Child |
| `mlc_targetnode` on Update, Delete or Deactivate Record | A single-cardinality node (writes that one record), or a **collection** node (a Child node, or any node below a Child step): writes **every** row that passes the Rows filter, a **set action** (*Building Actions* → *Writing a set of rows*) |
| `mlc_targetnode` on Create Record | Optional. When set, a collection node: one record per filtered row |

## Node filters

Node filters narrow which rows at an `mlc_tableconfig` node take part: for example, only some of a
Row Count condition's child rows, or an "at least N related rows exist" check.

### Node Filter Group (`mlc_nodefiltergroup`)

An AND/OR node in a node filter's tree (self-referential).

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Condition Group | `mlc_conditiongroup` | Lookup → `mlc_conditiongroup` | Yes | Scope |
| Table Config Node | `mlc_tableconfignode` | Lookup → `mlc_tableconfig` | No | Node targeted |
| Parent Filter Group | `mlc_parentfiltergroup` | Lookup → `mlc_nodefiltergroup` | No | Self-referential |
| Logical Operator | `mlc_logicaloperator` | Choice → `mlc_logicaloperator` | Yes | And / Or |
| Rule Condition | `mlc_rulecondition` | Lookup → `mlc_rulecondition` | No | Owning condition of a per-condition filter. Null = legacy group-wide |
| Owning Criterion | `mlc_owningcriterion` | Lookup → `mlc_nodefiltercriterion` | No | Exists sub-filter root: this group is the collection's filter |
| Rule Action | `mlc_ruleaction` | Lookup → `mlc_ruleaction` | No | A set action's Rows filter: set on every group of the action's filter tree (root and nested). Such a group has no condition group and no condition. Its `mlc_tableconfignode` is the action's target node |

An EXISTS sub-filter in a Rows filter hangs off its criterion (`mlc_owningcriterion`), as
elsewhere. An action owns at most one top-level group.

### Node Filter Criterion (`mlc_nodefiltercriterion`)

A leaf check inside a Node Filter Group.

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Filter Group | `mlc_filtergroup` | Lookup → `mlc_nodefiltergroup` | Yes | Parent group |
| Criterion Type | `mlc_criteriontype` | Choice → `mlc_criteriontype` | No | Comparison / Exists. Default Comparison |
| Collection Node | `mlc_collectionnode` | Lookup → `mlc_tableconfig` | No | Exists only: the child/lookup collection to count |
| Min Count | `mlc_mincount` | Whole Number | No | Exists only: minimum matching rows (blank = 0) |
| Max Count | `mlc_maxcount` | Whole Number | No | Exists only: maximum matching rows (blank = unlimited) |
| Field Name | `mlc_fieldname` | Text | Yes | Column to filter on |
| Operator | `mlc_operator` | Text | Yes | `eq`, `ne`, `like`, `not-like`, `null`, `not-null`, `contains`, `not-contains`, `gt`, `ge`, `lt`, `le` |
| Value | `mlc_value` | Text | No | Literal comparison value |
| Comparison Value Source | `mlc_comparisonvaluesource` | Choice → `mlc_comparisonvaluesource` | No | Blank = Literal. Field Reference compares against another field |
| Comparison Value Node | `mlc_comparisonvaluenode` | Lookup → `mlc_tableconfig` | No | Field Reference right-hand node |
| Comparison Value Column | `mlc_comparisonvaluecolumn` | Text | No | Field Reference right-hand column |

## Other tables

- `mlc_searchcriteriagroup` / `mlc_searchcriterion`: the in-memory filter of Row Count conditions.
- `mlc_localizedmessage`: per-language overrides of an action's message (`mlc_ruleaction`,
  `mlc_languagecode`, `mlc_message`).
- `mlc_ruleset`: a named set of rules that move between environments together, with its description
  and last import.
- `mlc_rulerevision`: one published version of a rule, with its number, definition, publisher and, for
  an imported version, its source.
- `mlc_dataupdate`: the progress and failures of each data update (*Data Updates*).
- `mlc_publicationlock`: used by the engine while it publishes. It holds nothing to read.

### Rule Run (`mlc_rulerun`)

One row per run of an On demand rule, created by **Apply to records** (or a caller) and driven by
repeated `mlc_ProcessRunPage` calls (*Custom APIs*). Deleting the rule deletes its runs.

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Rule | `mlc_rule` | Lookup → `mlc_rule` | Yes | The rule this run is for |
| Scope | `mlc_scope` | Choice (local) | No | Set at start: Given records (1) when Record Ids are given, otherwise All records (2), which needs a rule scoped to All records |
| Record Ids | `mlc_recordids` | Multiline text (20,000) | No | JSON array of Guids, at most 250. Given-records runs only |
| Status | `mlc_status` | Choice (local) | No | Queued (1), Running (2), Completed (3), Completed with failures (4), Failed (5), Cancelled (6) |
| Evaluated / Changed / Blocked / Failed / Skipped | `mlc_evaluated` / `mlc_changed` / `mlc_blocked` / `mlc_failed` / `mlc_skipped` | Whole Number | No | Running totals, updated after each processed page |
| Failures | `mlc_failures` | Multiline text (100,000) | No | JSON array of the first 50 `{recordId, kind, message}` |
| Started On / Last Page On / Finished On | `mlc_startedon` / `mlc_lastpageon` / `mlc_finishedon` | DateTime (User Local) | No | When the run started, last processed a page, and ended |
| Rule Versions | `mlc_ruleversions` | Multiline text (4,000) | No | The published versions the run used |
| Bookmark | `mlc_bookmark` | Multiline text (100,000) | No | Where the run resumes |

The engine maintains these columns. Once a run exists, the only change anyone else can make is
cancelling it (Status from Queued or Running to Cancelled). See *Running Rules On Demand*, and
`docs/Schema.md` (§2.13/§7) in the repository for the per-page state machine.

### Rule Schedule (`mlc_ruleschedule`)

At most one per rule. It starts or continues the rule's Rule Runs (*Scheduling Rules*).

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Rule | `mlc_rule` | Lookup → `mlc_rule` | Yes | The rule this schedule drives |
| On | `mlc_on` | Yes/No | No | Whether the schedule is currently active. Default Yes |
| Pattern | `mlc_pattern` | Choice (local) | No | Every N minutes (1), Every N hours (2), Daily (3), Weekly (4), Monthly (5) |
| Every | `mlc_every` | Whole Number | No | The N in Every N minutes (15/30/45) / Every N hours (1–23) |
| Time Of Day | `mlc_timeofday` | Text (5) | No | `HH:mm`, 24-hour. Daily/Weekly/Monthly |
| Days Of Week | `mlc_daysofweek` | Choice (local, multi-select) | No | Sunday (0) … Saturday (6). Weekly only |
| Day Of Month | `mlc_dayofmonth` | Whole Number | No | 1–31, clamped to the month's last day. Monthly only |
| Next Run On | `mlc_nextrunon` | DateTime (Time Zone Independent) | No | When the schedule is next due, compared as a wall-clock value regardless of the caller's own time zone |
| Last Run On | `mlc_lastrunon` | DateTime (User Local) | No | Set after the schedule last started or continued a run |
| Last Run | `mlc_lastrun` | Lookup → `mlc_rulerun` | No | The most recent Rule Run this schedule drove |
| Last Outcome | `mlc_lastoutcome` | Choice (local) | No | Started a run (1), Continued the active run (2), Rule not runnable (3) |

`mlc_nextrunon`, `mlc_lastrunon`, `mlc_lastrun` and `mlc_lastoutcome` are engine-owned: a plug-in
recomputes or strips any value a caller supplies, so only `mlc_StartDueSchedules` sets them.

### Scheduler Status (`mlc_schedulerstatus`)

One organization-wide heartbeat row for whatever calls `mlc_StartDueSchedules` (*Scheduling
Rules*). Only the hub's status chip reads it.

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Last Seen On | `mlc_lastseenon` | DateTime (User Local) | No | Last time a caller reported in |
| Last Seen By | `mlc_lastseenby` | Lookup → `systemuser` | No | Identity of the last caller |
| Calls Today | `mlc_callstoday` | Whole Number | No | Calls made so far in the current day |

### Rule Diagnostic (`mlc_rulediagnostic`)

Opt-in save timings. While the **Capture diagnostics** environment variable
(`mlc_CaptureDiagnostics`, Yes/No, default No) is Yes, every save the engine evaluates writes one
row per saved record (*Troubleshooting*). The engine never reads it.

| Column | Schema name | Type | Required | Notes |
|---|---|---|---|---|
| Table Logical Name | `mlc_tablelogicalname` | Text (100) | No | The saved record's table |
| Record Id | `mlc_recordid` | Text (36) | No | The saved record's id |
| Message Name | `mlc_messagename` | Text (100) | No | `Create`, `Update`, `Delete` or a `…Multiple` message |
| Correlation Id | `mlc_correlationid` | Text (36) | No | The save's correlation id |
| Diagnostics | `mlc_diagnostics` | Multiline text (1,048,576) | No | The save's full diagnostics JSON (see *Custom APIs*). `totalMs` is the whole save |
