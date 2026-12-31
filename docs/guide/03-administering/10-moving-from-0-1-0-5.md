---
title: Moving from v0.1.0.5
section: Administering
order: 310
slug: moving-from-0-1-0-5
---

# Moving from v0.1.0.5

v0.1.0.5 was the last release under the name Ascentix Rules Engine. Rules Engine 0.2.0.0 is a new
solution with new names, so it installs beside v0.1.0.5 and does not upgrade it. A script moves your
published rules from one to the other in the same environment.

## Before you start

- PowerShell 7.4 or later, and the Az.Accounts module: `Install-Module Az.Accounts -Scope CurrentUser`.
- `Migrate-FromAscentix.ps1` from the
  [releases page](https://github.com/Matt-LaCasse/Rules-Engine/releases).
- **System Administrator** on the environment. Without it, the script needs the author role of both
  versions and a role with **Read** on **Solution**.
- Do a full move in a test environment first. A rule can't be moved back.

**Nested condition groups gave wrong results in v0.1.0.5.** A **Match any** group inside **Match
all** passed only when all of its conditions were true. A **Match all** group inside **Match any**
never counted. Both are fixed, so a rule that uses nested groups can fire differently after the move.
The report marks these rules. Test each one.

## Move your rules

1. **Update the old solution to v0.1.0.5.** The script refuses any other version. Apply any pending
   data update (*Data Updates*).
2. **Install Rules Engine 0.2.0.0** or later beside it (*Installing, Verifying & Uninstalling*).
3. **Assign the new roles.** People with **Rules Engine Author** need **MLC Rules Engine Author**, and
   people with **Rules Engine Reader** need **MLC Rules Engine Reader**.
4. **Install and turn on the new scheduler** if any rule has a schedule (*Scheduling Rules*). Both
   flows are called **Rules Engine Scheduler**. The new one is in the `mlc_RulesEngineScheduler`
   solution. Leave the old one on.
5. **Add the new form library** to every form that has the old one, with its `OnLoad` handler
   (*Client Form Library*). Leave the old library in place.
6. **Run the script.** It changes nothing in the environment and writes a CSV report:

   ```
   ./Migrate-FromAscentix.ps1 -EnvironmentUrl https://contoso.crm.dynamics.com
   ```

   Fix each **Failed** rule in the old version and run it again. For a **Skipped** rule, publish or
   discard its working draft. Until then it stays in the old version and keeps enforcing.
7. **Prepare your own code.** A moved rule no longer answers the old APIs. See *What to change
   yourself*.
8. **Move the rules** by adding `-Apply`. Add `-FormsReady` when rules run On form and
   `-SchedulerReady` when rules have a schedule. `-SkipFailed` moves the rules that passed and leaves
   the others.

   ```
   ./Migrate-FromAscentix.ps1 -EnvironmentUrl https://contoso.crm.dynamics.com -Apply -FormsReady -SchedulerReady
   ```

   Each rule is archived in the old version and published in the new one in a single transaction. If
   the script stops, run it again: it continues with the rules that have not moved.
9. **Remove the old form library** and its handler from your forms, and turn off the old scheduler
   flow, in the `AscentixRulesEngineScheduler` solution.
10. **Uninstall the old solution** once it has no published rules: the scheduler first, then
    `AscentixRulesEngine`. This deletes its drafts, archived rules and history. **This can't be
    undone.**

Don't change rules or schedules in the old version while the script runs with `-Apply`.

## What changes for a moved rule

A moved rule keeps its ID, rule set and schedule. It gets its own copy of its data model, including
when several rules shared one.

## What is not carried over

| Item | What to do |
|---|---|
| Working drafts | Publish them before the move, or make the change again in the new version. |
| Archived and unpublished rules | Publish a rule in the old version if you want it moved. |
| Revision and run history, diagnostics | Export what you need before you uninstall. |
| Rule set descriptions | Enter them again on the hub's **Rule sets** tab. |
| Environment variable values | The script lists the ones you changed. Set them on the new variables. |
| Role assignments | Assign the new roles (step 3). |
| Rule owners | The person who runs the script owns the moved rules. Reassign them if it matters. |
| Your own forms or code that call the old version | See the next section. |

## What to change yourself

| Old | New |
|---|---|
| Custom APIs, tables and columns that start with `asx_` | The same names with `mlc_` |
| `asx_rulesengine` and `Ascentix.RulesEngine.onLoad` | `mlc_rulesengine` and `MLC.RulesEngine.onLoad` |
| `.asxrules.json` packages | Export the rules again. The new version doesn't read old packages. |
| The **Rules Transport Tasks** extension from AscentixSoftware | The extension of the same name from MattLaCasse, which is not on the Marketplace yet. It writes `.rulespackage.json`. Its tasks are `RulesEngineExport@0` and `RulesEngineImport@0` |
