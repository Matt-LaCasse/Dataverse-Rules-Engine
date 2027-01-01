---
title: Triggers & Channels
section: Getting Started
order: 104
slug: triggers-and-channels
---

# Triggers & Channels

**Triggers** decide which events run a rule. **Channels** decide which origin of a write it
responds to.

## Triggers

Set in the rule settings under **When it runs**. A rule needs at least one:

- **On create**, **On update**, **On delete**
- **On form**
- **On demand** (labelled **Manual** in early releases. The API accepts `Manual` and `OnDemand`)

The **New rule** dialog groups them under **Runs**: **On the form** (**While editing**), **When
saved** (**Create**, **Update**, **Delete**) and **On demand**. See *How Rules Run*.

## Runs for

Appears on the **On demand** card once **On demand** is ticked (`mlc_ondemandscope`):

| Setting | What an On demand run acts on |
|---|---|
| **Records it's given** (default) | The records you add to **Apply to records** (a Rule Run takes up to 250), or the one record `mlc_ApplyRules` names |
| **All records that match "Only if"** | Every record on the table that passes the rule's **Only if** conditions, read a page at a time |

See *Running Rules On Demand* and *Beta Limitations*.

## Trigger columns

With **On update** ticked, **Also run on update when these change** lists the table's columns.

Updates are filtered per table, not per rule. The filter covers the table's **On update** rules that
have a server action:

- If they all use only columns of the saved record, an update runs them when it writes any column one
  of them uses in a condition, a field mapping or a message, or any trigger column.
- If one of them reads a related record, every update of the table runs them all.

Add a trigger column when a rule must also run on a change to a column it doesn't use.

Create and Delete always run.

## Channels

Optional. **Empty means every channel** (it reads **All channels**). Rule Runs and `mlc_ApplyRules`
ignore this setting.

| Channel | Covers |
|---|---|
| **Standard** | Everything that isn't a portal: model-driven forms, the Web API, scripts, integrations, connectors, service principals, system and background operations |
| **Portal** | Writes from a Power Pages portal |

The engine can't tell a person from an integration, because Dataverse doesn't expose that
reliably. The one origin it can rely on is whether a write came through a portal.

**Example:** a rule on `account` that should only gate Power Pages submissions gets **Triggers**
**On create** and **On update** and **Channels** **Portal**. Saves from the app and the nightly
integration (both **Standard**) aren't affected. **Standard** alone does the reverse.

To exempt an integration while still enforcing a rule on people, use the platform's
`BypassCustomPluginExecution` instead of a channel (*Security Roles → Administrative bypass*).
