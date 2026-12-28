# Authoring Forms (`mlc_authoringforms.js`)

A TypeScript-authored, esbuild-bundled JavaScript **web resource** that drives
**conditional field visibility** on the 9 `mlc_` config-table forms inside the
*Rules Engine* model-driven app.

---

## 1. What this covers

- Per-form layout (tabs, sections, fields, subgrids) for the nine directly authored config
  tables. `mlc_localizedmessage` also ships a form, but is edited through the Localized
  Messages subgrid on an action (§3).
- Curated `savedquery` views used by those subgrids.
- Sitemap structure (Authoring + Reference groups).
- The conditional-visibility handlers this bundle registers.

**This web resource is for the engine's own config forms only.** For the rules-engine
library that runs on *customer* forms, see [`docs/Client-Form-Library.md`](Client-Form-Library.md).

---

## 2. Build & deployment

```
cd client && npm run build
```

That produces `client/dist/mlc_authoringforms.js`. Deploy it into the
`mlc_RulesEngine` solution as the JScript web resource
**`mlc_/authoringforms/mlc_authoringforms.js`**, display name **MLC Authoring Forms**
(create it if it does not exist, otherwise update its content), then **publish** the
customization. Repeat after every build.

The forms, curated views and sitemap are provisioned in the environment, and must exist before the
bundle has anything to attach to; §3-§6 describe the shape it expects.

---

## 3. Per-form layout

Convention: a **General** tab (header fields, grouped into named sections) + a
**Children** tab (subgrids). `[cond]` = field shown/hidden by the form script (§5).

### `mlc_rule`: Rule

**General** tab

| Section | Fields |
|---|---|
| Rule | `mlc_name`, `mlc_tablelogicalname`, `mlc_triggers` |
| Lifecycle | `statuscode`, `mlc_effectivefrom`, `mlc_effectiveto`, `mlc_evaluationcontext`, `mlc_channels` |

> `mlc_severity` (rule-level) was removed from the form because the engine never reads it, and
> action-level severity is the real one.

**Logic** tab: subgrids

| Subgrid | Target entity | View |
|---|---|---|
| Execution Conditions | `mlc_conditiongroup` | MLC Rule - Execution Condition Groups (top-level + `mlc_isexecutioncondition` = Yes) |
| Conditions | `mlc_conditiongroup` | MLC Rule - Validation Condition Groups (top-level + `mlc_isexecutioncondition` = No) |
| Actions | `mlc_ruleaction` | MLC Rule - Actions |

### `mlc_conditiongroup`: Condition Group

**General** tab, section *Condition Group*: `mlc_name`, `mlc_rule`,
`mlc_parentconditiongroup`, `mlc_logicaloperator`, `mlc_isexecutioncondition`.

**Children** tab: subgrids

| Subgrid | Target entity | View |
|---|---|---|
| Conditions | `mlc_rulecondition` | MLC Condition Group - Conditions |
| Sub-groups | `mlc_conditiongroup` | MLC Condition Group - Sub-groups |
| Node-Filter Groups | `mlc_nodefiltergroup` | MLC Condition Group - Node-Filter Groups |

### `mlc_rulecondition`: Condition (conditional-visibility)

**General** tab, sections:

| Section | Fields |
|---|---|
| Condition | `mlc_name`, `mlc_conditiongroup`, `mlc_tableconfig`, `mlc_conditiontype` |
| Comparison `[cond]` | `mlc_comparisoncolumn`, `mlc_comparisonoperator`, `mlc_comparisonvaluesource`, `mlc_comparisonvalue` `[cond]`, `mlc_comparisonvaluecolumn` `[cond]`, `mlc_comparisonvaluenode` `[cond]` |
| Row Count `[cond]` | `mlc_minexpectedrows`, `mlc_maxexpectedrows` |

**Children** tab, subgrid: *Search-Criteria Groups* (`mlc_searchcriteriagroup` /
`MLC Rule Condition - Search-Criteria Groups`), shown only when `mlc_conditiontype = RowCount`.

OnLoad handler: `MLC.Authoring.onConditionLoad` (§5).

### `mlc_ruleaction`: Action (conditional-visibility)

**General** tab, section *Action*: `mlc_name`, `mlc_rule`, `mlc_order`, `mlc_actiontype`,
`mlc_fireon` (retired: the engine no longer reads it; remove it from the form),
`mlc_applyinversewhennotfired`, plus conditional fields `[cond]`:
`mlc_targetcolumn`, `mlc_valuebool`, `mlc_targettable`, `mlc_targetnode`, `mlc_message`, `mlc_severity`,
`mlc_fieldmapping`, `mlc_isactive`. `mlc_message` is labelled **"Message (default /
fallback)"**. Per-language overrides live in `mlc_localizedmessage`.

**Children** tab, subgrid: *Localized Messages* (`mlc_localizedmessage` /
`MLC Rule Action - Localized Messages`).

OnLoad handler: `MLC.Authoring.onActionLoad` (§5).

### `mlc_tableconfig`: Table-Config Node (conditional-visibility)

**General** tab, section *Table Config*: `mlc_name`, `mlc_tablelogicalname`,
`mlc_tableconfigtype`, plus conditional fields `[cond]`: `mlc_parenttable`,
`mlc_lookupcolumnlogicalname`, `mlc_childlinkfield`.

> `mlc_parentrelationshipname` was removed from the form: traversal never reads it.

**Children** tab, subgrid: *Child Nodes* (`mlc_tableconfig` /
`MLC Table Config - Child Nodes`).

OnLoad handler: `MLC.Authoring.onTableConfigLoad` (§5).

### `mlc_searchcriteriagroup`: Search Criteria Group

**General** tab, section *Search Criteria Group*: `mlc_name`, `mlc_rulecondition`,
`mlc_parentcriteriagroup`, `mlc_logicaloperator`.

**Children** tab, subgrids:

| Subgrid | Target entity | View |
|---|---|---|
| Criteria | `mlc_searchcriterion` | MLC Search Criteria Group - Criteria |
| Sub-groups | `mlc_searchcriteriagroup` | MLC Search Criteria Group - Sub-groups |

No conditional visibility. No OnLoad handler.

### `mlc_nodefiltergroup`: Node Filter Group

**General** tab, section *Node Filter Group*: `mlc_name`, `mlc_conditiongroup`,
`mlc_tableconfignode`, `mlc_parentfiltergroup`, `mlc_logicaloperator`.

**Children** tab, subgrids:

| Subgrid | Target entity | View |
|---|---|---|
| Criteria | `mlc_nodefiltercriterion` | MLC Node Filter Group - Criteria |
| Sub-groups | `mlc_nodefiltergroup` | MLC Node Filter Group - Sub-groups |

No conditional visibility. No OnLoad handler.

### `mlc_searchcriterion`: Search Criterion (leaf)

**General** tab, section *Search Criterion*: `mlc_name`, `mlc_criteriagroup`,
`mlc_fieldname`, `mlc_operator`, `mlc_value`.

No subgrids. No conditional visibility: the leaf is a single literal predicate with no
value-source column to drive.

### `mlc_nodefiltercriterion`: Node Filter Criterion (leaf)

**General** tab, section *Node Filter Criterion*: `mlc_name`, `mlc_filtergroup`,
`mlc_fieldname`, `mlc_operator`, `mlc_value`.

No subgrids. No conditional visibility: the leaf is a single literal predicate with no
value-source column to drive.

---

## 4. Subgrid view map

| Form | Subgrid control ID | View name | Target entity |
|---|---|---|---|
| `mlc_rule` | `RuleExecutionConditionGroupsGrid` | MLC Rule - Execution Condition Groups | `mlc_conditiongroup` |
| `mlc_rule` | `RuleValidationConditionGroupsGrid` | MLC Rule - Validation Condition Groups | `mlc_conditiongroup` |
| `mlc_rule` | `RuleActionsGrid` | MLC Rule - Actions | `mlc_ruleaction` |
| `mlc_conditiongroup` | `ConditionGroupConditionsGrid` | MLC Condition Group - Conditions | `mlc_rulecondition` |
| `mlc_conditiongroup` | `ConditionGroupSubgroupsGrid` | MLC Condition Group - Sub-groups | `mlc_conditiongroup` |
| `mlc_conditiongroup` | `ConditionGroupNodeFilterGrid` | MLC Condition Group - Node-Filter Groups | `mlc_nodefiltergroup` |
| `mlc_rulecondition` | `ConditionSearchCriteriaGrid` | MLC Rule Condition - Search-Criteria Groups | `mlc_searchcriteriagroup` |
| `mlc_ruleaction` | `RuleActionLocalizedMessagesGrid` | MLC Rule Action - Localized Messages | `mlc_localizedmessage` |
| `mlc_tableconfig` | `TableConfigChildNodesGrid` | MLC Table Config - Child Nodes | `mlc_tableconfig` |
| `mlc_searchcriteriagroup` | `SearchCriteriaGroupCriteriaGrid` | MLC Search Criteria Group - Criteria | `mlc_searchcriterion` |
| `mlc_searchcriteriagroup` | `SearchCriteriaGroupSubgroupsGrid` | MLC Search Criteria Group - Sub-groups | `mlc_searchcriteriagroup` |
| `mlc_nodefiltergroup` | `NodeFilterGroupCriteriaGrid` | MLC Node Filter Group - Criteria | `mlc_nodefiltercriterion` |
| `mlc_nodefiltergroup` | `NodeFilterGroupSubgroupsGrid` | MLC Node Filter Group - Sub-groups | `mlc_nodefiltergroup` |

List views (top-level navigation): the **out-of-box** `Active/Inactive` public views are
updated **in place** (column swap only, preserving each view's `statecode` filter); the
sitemap SubAreas bind these default views. No standalone curated list views are created.

| View name | Entity | Columns |
|---|---|---|
| Active Rules | `mlc_rule` | Name, Table, Triggers, Channels, Status |
| Inactive Rules | `mlc_rule` | Name, Table, Triggers, Status |
| Active Table Configs | `mlc_tableconfig` | Name, Table, Config Type, Parent |
| Inactive Table Configs | `mlc_tableconfig` | Name, Table, Config Type, Parent |

> Severity is intentionally absent from the Rule views (`mlc_rule.mlc_severity` is being
> retired). An earlier build's standalone "Active Rules"/"Table Configs" curated views were
> redundant: the first collided-and-skipped the OOB view, the second duplicated it.

---

## 5. Conditional visibility (form script)

`mlc_authoringforms.js` exposes three named handlers under `MLC.Authoring.*`, each wired into
its form's `<formLibraries>` + `<event>` at provisioning time. A handler registers OnChange on its
driving column(s) and applies the visibility map immediately on load.

Forms are authored **show-by-default**: a missing or broken script degrades gracefully to
"everything visible," never "everything hidden."

### `onConditionLoad` (wired onto `mlc_rulecondition`)

Driving columns: `mlc_conditiontype`, `mlc_comparisonvaluesource`.

| `mlc_conditiontype` | Sections shown | Controls shown | Hidden |
|---|---|---|---|
| `FieldComparison` | Comparison | `mlc_comparisoncolumn`, `mlc_comparisonoperator`, `mlc_comparisonvaluesource` + value-source sub-fields (see below) | Row Count section, Search-Criteria subgrid |
| `RowCount` | Row Count | `mlc_minexpectedrows`, `mlc_maxexpectedrows`, `ConditionSearchCriteriaGrid` subgrid | Comparison section |
| `RegexMatch` | Comparison | `mlc_comparisoncolumn` (target) + `mlc_comparisonvalue` (the regex pattern) | operator, value-source, ref sub-fields, Row Count section, subgrid |

Within `FieldComparison`, `mlc_comparisonvaluesource` further controls:

| `mlc_comparisonvaluesource` | Shown | Hidden |
|---|---|---|
| `Literal` (or null) | `mlc_comparisonvalue` | `mlc_comparisonvaluecolumn`, `mlc_comparisonvaluenode` |
| `FieldReference` | `mlc_comparisonvaluecolumn`, `mlc_comparisonvaluenode` | `mlc_comparisonvalue` |

### `onActionLoad` (wired onto `mlc_ruleaction`)

Driving column: `mlc_actiontype`. All conditional fields are hidden unless listed.

| `mlc_actiontype` | Controls shown |
|---|---|
| `SetVisible` / `SetRequired` | `mlc_targetcolumn`, `mlc_valuebool`, `mlc_applyinversewhennotfired` |
| `ShowMessage` | `mlc_message`, `mlc_severity` |
| `Block` | `mlc_message`, `mlc_severity`, `mlc_targetcolumn` |
| `CreateRecord` | `mlc_targettable`, `mlc_fieldmapping` |
| `UpdateRecord` | `mlc_targetnode`, `mlc_fieldmapping` |
| `DeleteRecord` | `mlc_targetnode` |

### `onTableConfigLoad` (wired onto `mlc_tableconfig`)

Driving column: `mlc_tableconfigtype`.

| `mlc_tableconfigtype` | Controls shown |
|---|---|
| `Root` | (none, all linkage fields hidden) |
| `LookupTable` | `mlc_parenttable`, `mlc_lookupcolumnlogicalname` |
| `ChildTable` | `mlc_parenttable`, `mlc_childlinkfield` |

---

## 6. Sitemap

The app sitemap has two areas, **Rule Configuration** and **Reference**. Rule Configuration
holds the Authoring, Configuration and Help groups:

**Authoring**
- Visual Rule Editor: the `mlc_ruleeditor` web resource

**Configuration** (primary record entry points)
- Rules: `mlc_rule`
- Table Configs: `mlc_tableconfig`

**Help**
- Documentation: the in-app help viewer

Children are reached via subgrids on the parent record, not via the sitemap.

**Reference** (power-user direct access)
- Condition Groups: `mlc_conditiongroup`
- Conditions: `mlc_rulecondition`
- Actions: `mlc_ruleaction`
- Search Criteria Groups: `mlc_searchcriteriagroup`
- Search Criteria: `mlc_searchcriterion`
- Node Filter Groups: `mlc_nodefiltergroup`
- Node Filter Criteria: `mlc_nodefiltercriterion`
- Localized Messages: `mlc_localizedmessage`

---

## 7. Module overview

| Module | Responsibility |
|---|---|
| `client/src/authoring/visibility.ts` | Pure visibility-map functions (`conditionVisibility`, `actionVisibility`, `tableConfigVisibility`). Unit-tested with vitest. |
| `client/src/authoring/index.ts` | `applyMap` helper + `register*` wiring functions + `MLC.Authoring` namespace exposed on `window`. Entry point bundled to `dist/mlc_authoringforms.js`. |
| `client/src/xrm.ts` | Shared `XrmAdapter` interface (used by both the client library and the authoring bundle). |

> **Control classid gotcha.** A multi-select option set ("Choices") control uses classid
> `{4AA28AB7-9C13-4F57-A73D-AD894D048B5F}`, distinct from the single-select picklist
> `{3EF39988-22BB-4f0b-BBBE-64B5A3748AEE}`. Provisioning a Choices column with the picklist
> classid makes the control render on top of its neighbours.

## Known follow-up

Set the web resource's **display name** explicitly when deploying (*MLC Authoring Forms*).
Deployment tooling that derives it from the file name instead leaves the raw basename showing in
the solution's component list.
