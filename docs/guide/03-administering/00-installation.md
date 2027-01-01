---
title: Installing, Verifying & Uninstalling
section: Administering
order: 300
slug: installation
---

# Installing, Verifying & Uninstalling

## Before you install

- A Dataverse environment. During the beta, use a **non-production** one (*Beta Limitations §1*).
- **System Administrator** on that environment.
- The managed solution, `mlc_RulesEngine_<version>_managed.zip`, from the
  [releases page](https://github.com/Matt-LaCasse/Rules-Engine/releases), which also lists its
  SHA-256. Only the managed package is supported.

## Install

1. In the [Power Platform admin center](https://admin.powerplatform.microsoft.com) → your
   environment → **Solutions** (or [make.powerapps.com](https://make.powerapps.com) →
   **Solutions**), choose **Import solution**.
2. Select the managed zip and import. Nothing is prompted, and there are no external dependencies.

With `pac solution import`, add `--activate-plugins`, also when you upgrade. Without it, the plug-in
steps are turned off and the rules you publish are not enforced.

The solution holds everything: the configuration tables, the plug-in, the Custom APIs, the
model-driven app, the Rule Builder and the two security roles.

## Assign roles

| Role | For |
|---|---|
| **MLC Rules Engine Author** | People who create and edit rules. |
| **MLC Rules Engine Reader** | People or service accounts that only read rule configuration. |

Administrators need no extra role. Give the Author role only to people you trust with system access:
a published **System**-context rule writes as the system user, and publishing doesn't check the
publisher's own access to the tables it writes (*Evaluation Context*). See *Security Roles* for
exactly what each role grants.

## Optional settings

| Environment variable | Default | What it does |
|---|---|---|
| **Bulk writes** (`mlc_BulkWrites`) | No | Yes sends several creates or updates of one table as one request: faster, but unsupported by Microsoft in plug-in code (*Beta Limitations §18*). |
| **Capture diagnostics** (`mlc_CaptureDiagnostics`) | No | Yes records each save's timings, for troubleshooting (*Troubleshooting*). |

## Verify the install

1. **Solution:** the Solutions list shows *Rules Engine*, managed, at your version.
2. **App:** the **Rules Engine** app opens with the Authoring and Configuration groups.
3. **Hub:** the Rule Builder opens with empty Rules and Data models tabs, and no errors.
4. **Test rule:** create a rule on a test table with a new data model. Add one condition a test
   record will break, and a **Block save** action, with a recognizable message, that fires when the
   outcome is false. Have it run on **Create**.
5. **Publish:** **Check for issues** finds none, and **Publish…** succeeds.
6. **Enforcement:** creating a breaking record fails with *"This record could not be saved:"* and
   your message. Fix the value and the save succeeds.
7. **Report-only:** `mlc_RunRules` for the table and a record id returns a verdict and writes
   nothing (*Custom APIs*).
8. **Unpublish:** **Unpublish…** in the rule's **More actions** (⋯) menu lets the blocked save
   through.
9. **Clean up:** delete the test rule, its data model and the test records.

If a step fails, [open a GitHub issue](https://github.com/Matt-LaCasse/Rules-Engine/issues).

## Upgrading

v0.1.0.5 and earlier are a different solution. See *Moving from v0.1.0.5*.

Import the newer managed zip over the installed one (the default **Upgrade**). Published rules and
their enforcement keep working.

If the release carries a *data update*, the Rule Builder shows a read-only bar after the import, and
a System Administrator or System Customizer applies it there (*Data Updates*).

## Uninstalling

The engine's enforcement steps are created in your environment when rules are published, outside the
solution, so they block a straight solution delete.

1. Call `mlc_SyncSteps` with `Mode = "RemoveAll"` (System Administrator or System Customizer, see *Custom APIs*). It deletes every engine-generated step, deactivated ones included. Your rules are
   untouched, so this is reversible.
2. Delete the managed solution. Rules, data models and the engine's tables go with it. **This can't
   be undone.**

If you deleted the solution first and got a dependency error naming `MLC.RulesEngine` steps,
run step 1 and delete again. If you run `RemoveAll` and then decide to keep the engine, call
`mlc_SyncSteps` with `Mode = "Sync"`, or publish any rule, to rebuild the steps.
