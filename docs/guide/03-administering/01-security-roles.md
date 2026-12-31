---
title: Security Roles
section: Administering
order: 301
slug: security-roles
---

# Security Roles

The solution ships two roles for working with rules.

| Role | Privileges | On |
|---|---|---|
| **MLC Rules Engine Author** | Create, Read, Write, Delete, Append, Append To | The 12 configuration tables and **Rule Set** (`mlc_ruleset`) |
| **MLC Rules Engine Reader** | Read | The same 13 tables |

The 12 configuration tables are `mlc_rule`, `mlc_conditiongroup`, `mlc_rulecondition`,
`mlc_tableconfig`, `mlc_searchcriteriagroup`, `mlc_searchcriterion`, `mlc_nodefiltergroup`,
`mlc_nodefiltercriterion`, `mlc_ruleaction`, `mlc_localizedmessage`, `mlc_actionconditiongroup` and
`mlc_actionconditiontest`. Rule sets group the rules that move between environments together
(*Moving Rules Between Environments*).

- Both roles are **additive**: assign them on top of a user's existing roles.
- All privileges are at **Organization** depth, since rule configuration is org-wide.
- **Authors can publish.** Publishing is a Write on `mlc_rule`. What stops a rule going live is
  validation, not a role (*Rule Lifecycle*). Authors need nothing on platform tables such as
  `sdkmessageprocessingstep`: the engine registers steps itself.
- Nothing at runtime needs **Reader**.

## Enforcement doesn't depend on these roles

The engine reads rule configuration as the system user, so rules apply to every user's saves
whatever roles they hold. The roles only control who can read or edit the configuration in views
and the Rule Builder.

`mlc_RunRules`, `mlc_ReadRules` and `mlc_ValidateRule` require no privilege, because every user's
forms call the first two. Any user of the environment can call them and read rule definitions and
messages, so don't put anything confidential in a rule.

The business data a rule reads is controlled per rule by its **Evaluation Context**, not by these
roles (*Evaluation Context*).

## Privileges the roles don't include

Grant these separately, for example with a small role on top:

| To | Grant |
|---|---|
| Run rules (Run now, Apply to records, `mlc_ApplyRules`, `mlc_ProcessRunPage`) | Create, Read, Append, Write on **Rule Run** (`mlc_rulerun`). Append To on **Rule** |
| Set schedules | Create, Read, Write, Append on **Rule Schedule** (`mlc_ruleschedule`). Append To on **Rule** |
| Apply a data update | System Administrator or System Customizer |

- Without Read on Rule Schedule, the Schedule section shows "You don't have access to rule
  schedules. Ask an administrator."
- The account that drives schedules (the scheduler add-on's connection, or your own caller) needs
  only the run privileges.
- Everyone who can open the Rule Builder sees a pending data update (*Data Updates*).

See *Running Rules On Demand* and *Scheduling Rules*.

## Skipping enforcement

The engine has no on/off switch. To skip it, use what the platform provides:

- For a migration or bulk import, an admin with `prvBypassCustomPlugins` sets
  **`BypassCustomPluginExecution`** on the requests. That skips custom plug-ins, this engine
  included.
- **Channels** isn't a way to exempt an integration: it only tells **Portal** from **Standard**
  (*Triggers & Channels*).
- To pause one rule without deleting it, unpublish it, archive it, or set its active period
  (*Rule Lifecycle*).
