---
title: What Is the Rules Engine?
section: Getting Started
order: 101
slug: what-is-it
---

# What Is the Rules Engine?

A rules engine for Microsoft Dataverse. One rule model drives both **server-side validation** and
**form behavior**. The engine adds its own `mlc_` tables for rules, runs,
schedules and optional diagnostics. A Rule Run stores its counts, the ids of the records it was
given, and up to 50 failure messages, which can contain values from your data.

## What it does

- **Enforces validation on save.** A rule can block a create, update or delete, with a message
  saying why.
- **Drives forms.** A rule can show or hide a field, make it required, or show a message, with no
  custom JavaScript.
- **Runs on demand.** A rule can be run against a record, saved or not, to see what it would do
  without writing anything.

## Key ideas

- **A rule belongs to one table**, such as `account` or `incident`.
- **A rule is WHEN / THEN.** WHEN is a tree of conditions grouped with AND/OR. THEN is the actions
  that fire depending on the result.
- **A data model reaches related records.** A Table Config tree tells the engine how to follow
  lookups and child records, so conditions can use them too.
- **Only published rules run.** A new rule starts as a Draft.

## Where you author rules

In the **Rule Builder**. See *Building Rules*.

## Trademarks

Microsoft, Azure DevOps, Dataverse and Power Platform are trademarks of the Microsoft group of
companies. This project is not affiliated with, endorsed by or sponsored by Microsoft.
