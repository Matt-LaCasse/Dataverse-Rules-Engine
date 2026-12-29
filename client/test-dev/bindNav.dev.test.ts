import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { createDevApi, deleteDevRecord } from "./devApi";
import { BIND_NAV, ENTITY, ENTITY_SET, LOOKUP } from "../src/editor/load/odata";
import { readDevEnv } from "./devEnv";
import { authorRule } from "./ruleBehavior/authoring";
import { loadRuleGraph } from "../src/editor/load/index";

// Round-trips every @odata.bind nav prop in BIND_NAV against live DEV: create a
// child record binding the nav prop to a parent, read back the lookup's
// `_..._value` column, and assert it resolved to the parent id. A wrong
// nav-prop CASING either 400s on create (bind rejected) or leaves the lookup
// null on read: that failure IS the bug this catches (cf. ebf18bf). Every
// created record (including intermediate parents) self-cleans under the
// ZZ_P2RUN_ prefix.

const api = createDevApi();
const { runPrefix } = readDevEnv();
const created: { set: string; id: string }[] = [];

async function seededId(entitySet: string, name: string): Promise<string> {
  const r = await api.retrieveMultipleRecords(entitySet, `?$filter=mlc_name eq '${name}'`);
  if (!r.entities.length) throw new Error(`seed ${name} missing in ${entitySet}; run seed-dev-fixtures.mjs`);
  const rec = r.entities[0];
  const idKey = Object.keys(rec).find((k) => k.endsWith("id") && !k.startsWith("_"))!;
  return rec[idKey];
}

let ruleId: string, rootCfg: string, groupId: string;

beforeAll(async () => {
  ruleId = await seededId(ENTITY_SET.rule, "ZZ_P2SEED_Rule");
  rootCfg = await seededId(ENTITY_SET.tableConfig, "ZZ_P2SEED_RootConfig");
  groupId = await seededId(ENTITY_SET.group, "ZZ_P2SEED_Group");
});

afterEach(async () => {
  while (created.length) {
    const c = created.pop()!;
    await deleteDevRecord(c.set, c.id);
  }
});

// Create a child in `set` binding `navProp` to `parentSet(parentId)`, then read
// back `lookupValueField` and assert it resolved to the parent id.
async function roundTrip(opts: {
  label: string;
  set: string;
  navProp: string;
  parentSet: string;
  parentId: string;
  lookupValueField: string;
  extra?: Record<string, any>;
}): Promise<string> {
  const id = await api.createRecord(opts.set, {
    mlc_name: `${runPrefix}${opts.label}`,
    [`${opts.navProp}@odata.bind`]: `/${opts.parentSet}(${opts.parentId})`,
    ...opts.extra,
  });
  created.push({ set: opts.set, id });
  const rec = await api.retrieveRecord(opts.set, id, `?$select=${opts.lookupValueField}`);
  expect(String(rec[opts.lookupValueField]).toLowerCase()).toBe(opts.parentId.toLowerCase());
  return id;
}

// --- Intermediate-parent helpers (self-clean via `created`, same as roundTrip) ---

async function makeCondition(label: string): Promise<string> {
  const id = await api.createRecord(ENTITY_SET.condition, {
    mlc_name: `${runPrefix}${label}`,
    "mlc_conditiongroup@odata.bind": `/${ENTITY_SET.group}(${groupId})`,
    "mlc_tableconfig@odata.bind": `/${ENTITY_SET.tableConfig}(${rootCfg})`,
    mlc_conditiontype: 1,
  });
  created.push({ set: ENTITY_SET.condition, id });
  return id;
}

// An action needs a Fires-when tree to be publishable: an empty root ALL group is "Always". The
// bind-nav shape under test is unaffected by the tree; the group is pushed after the action so the
// shared afterEach (reverse order) removes it first. (It also cascades with its action.)
async function makeAlwaysTree(actionId: string): Promise<void> {
  const id = await api.createRecord(ENTITY_SET.actionConditionGroup, {
    mlc_logicaloperator: 1, // ALL
    mlc_order: 1,
    [`${BIND_NAV.actionConditionGroupAction}@odata.bind`]: `/${ENTITY_SET.action}(${actionId})`,
  });
  created.push({ set: ENTITY_SET.actionConditionGroup, id });
}

async function makeAction(label: string): Promise<string> {
  const id = await api.createRecord(ENTITY_SET.action, {
    mlc_name: `${runPrefix}${label}`,
    "mlc_rule@odata.bind": `/${ENTITY_SET.rule}(${ruleId})`,
    mlc_actiontype: 4,
  });
  created.push({ set: ENTITY_SET.action, id });
  await makeAlwaysTree(id);
  return id;
}

async function makeFilterGroup(label: string): Promise<string> {
  const id = await api.createRecord(ENTITY_SET.nodeFilterGroup, {
    mlc_name: `${runPrefix}${label}`,
    "mlc_conditiongroup@odata.bind": `/${ENTITY_SET.group}(${groupId})`,
    mlc_logicaloperator: 1,
  });
  created.push({ set: ENTITY_SET.nodeFilterGroup, id });
  return id;
}

async function makeFilterCriterion(label: string, filterGroupId: string): Promise<string> {
  const id = await api.createRecord(ENTITY_SET.nodeFilterCriterion, {
    mlc_name: `${runPrefix}${label}`,
    "mlc_filtergroup@odata.bind": `/${ENTITY_SET.nodeFilterGroup}(${filterGroupId})`,
    mlc_fieldname: "name",
    mlc_operator: "eq",
  });
  created.push({ set: ENTITY_SET.nodeFilterCriterion, id });
  return id;
}

// A dedicated Published On demand rule for the runRule bind check below: RuleRunPlugin resolves
// the bound rule via OnDemandRules.Resolve (docs/Schema.md §2.13 Lifecycle) before allowing an
// mlc_rulerun create, so the shared ZZ_P2SEED_Rule (not On demand) can't stand in for it here.
// Built via authorRule (ruleBehavior/authoring.ts), NOT hand-rolled records pushed into the
// shared `created` array like the other make* helpers: a published rule's own children can't be
// deleted directly ("Edit this rule's working draft in the Rule Builder", a 400 this file's plain
// afterEach delete loop can't work around), so cleanup needs authorRule's own cleanup(), which
// deletes the rule via mlc_DeleteRule (a cascade over its owned graph) instead. Scoped to All
// records (mlc_ondemandscope=2) so creating the run below needs no record ids. Named
// ZZ_RB_bindNav_runRule* (authorRule prefixes ZZ_RB_ automatically) so sweepRuleBehaviorOrphans
// (ruleBehavior/sweep.ts, which every other live rule-behavior suite runs in its own beforeAll)
// recovers this fixture's rule/group/condition/action if a run here is interrupted; the root
// table-config node below shares that ZZ_RB_ prefix for the same reason (sweep.ts sweeps
// mlc_tableconfig by name prefix too).
async function makeOnDemandRule(): Promise<{ ruleId: string; cleanup: () => Promise<void> }> {
  const rootId = await api.createRecord(ENTITY_SET.tableConfig, {
    mlc_name: "ZZ_RB_bindNav_runRule_root",
    mlc_tablelogicalname: "sample_order",
    mlc_tableconfigtype: 1, // Root
  });
  const rule = await authorRule({
    name: "bindNav_runRule", // -> ZZ_RB_bindNav_runRule
    rootNodeId: rootId,
    tableLogicalName: "sample_order",
    triggers: "3", // On demand
    onDemandScope: 2, // All records that pass its execution conditions: a run needs no record ids
    conditions: [{ nodeId: rootId, conditionType: 1, column: "sample_ordertotal", operator: 10 /* IsNotNull */ }],
    actions: [{ actionType: 3 /* ShowMessage */, fireOn: 1, message: "runRule bind check" }],
  });
  return {
    ruleId: rule.ruleId,
    cleanup: async () => {
      await rule.cleanup(); // mlc_DeleteRule cascade: the rule + its owned group/condition/action
      await deleteDevRecord(ENTITY_SET.tableConfig, rootId).catch(() => {}); // not owned by the rule; shared models survive rule deletion
    },
  };
}

describe("BIND_NAV @odata.bind round-trips against DEV", () => {
  it("groupRule binds a condition group to its rule", () =>
    roundTrip({
      label: "groupRule",
      set: ENTITY_SET.group, navProp: BIND_NAV.groupRule,
      parentSet: ENTITY_SET.rule, parentId: ruleId,
      lookupValueField: LOOKUP.ruleOfGroup, // "_mlc_rule_value"
      extra: { mlc_logicaloperator: 1, mlc_isexecutioncondition: false },
    }));

  it("groupParent binds a condition group to its parent group", () =>
    roundTrip({
      label: "groupParent",
      set: ENTITY_SET.group, navProp: BIND_NAV.groupParent,
      parentSet: ENTITY_SET.group, parentId: groupId,
      lookupValueField: LOOKUP.parentGroup, // "_mlc_parentconditiongroup_value"
      extra: {
        "mlc_rule@odata.bind": `/${ENTITY_SET.rule}(${ruleId})`,
        mlc_logicaloperator: 1, mlc_isexecutioncondition: false,
      },
    }));

  it("conditionGroup binds a rule condition to its condition group", () =>
    roundTrip({
      label: "conditionGroup",
      set: ENTITY_SET.condition, navProp: BIND_NAV.conditionGroup,
      parentSet: ENTITY_SET.group, parentId: groupId,
      lookupValueField: "_mlc_conditiongroup_value",
      extra: {
        "mlc_tableconfig@odata.bind": `/${ENTITY_SET.tableConfig}(${rootCfg})`,
        mlc_conditiontype: 1,
      },
    }));

  it("conditionTableConfig binds a rule condition to its evaluated node", () =>
    roundTrip({
      label: "conditionTableConfig",
      set: ENTITY_SET.condition, navProp: BIND_NAV.conditionTableConfig,
      parentSet: ENTITY_SET.tableConfig, parentId: rootCfg,
      lookupValueField: LOOKUP.conditionTableConfig, // "_mlc_tableconfig_value"
      extra: {
        "mlc_conditiongroup@odata.bind": `/${ENTITY_SET.group}(${groupId})`,
        mlc_conditiontype: 1,
      },
    }));

  it("conditionValueNode binds a rule condition's FieldReference RHS node", () =>
    roundTrip({
      label: "conditionValueNode",
      set: ENTITY_SET.condition, navProp: BIND_NAV.conditionValueNode, // PascalCase: mlc_ComparisonValueNode
      parentSet: ENTITY_SET.tableConfig, parentId: rootCfg,
      lookupValueField: LOOKUP.comparisonValueNode, // "_mlc_comparisonvaluenode_value"
      extra: {
        "mlc_conditiongroup@odata.bind": `/${ENTITY_SET.group}(${groupId})`,
        "mlc_tableconfig@odata.bind": `/${ENTITY_SET.tableConfig}(${rootCfg})`,
        mlc_conditiontype: 1,
      },
    }));

  it("actionRule binds a rule action to its rule", async () => {
    const id = await roundTrip({
      label: "actionRule",
      set: ENTITY_SET.action, navProp: BIND_NAV.actionRule,
      parentSet: ENTITY_SET.rule, parentId: ruleId,
      lookupValueField: LOOKUP.ruleOfAction, // "_mlc_rule_value"
      extra: { mlc_actiontype: 4 },
    });
    await makeAlwaysTree(id);
  });

  it("actionTargetNode binds a rule action's Update/Delete target node", async () => {
    const id = await roundTrip({
      label: "actionTargetNode",
      set: ENTITY_SET.action, navProp: BIND_NAV.actionTargetNode, // PascalCase: mlc_TargetNode
      parentSet: ENTITY_SET.tableConfig, parentId: rootCfg,
      lookupValueField: LOOKUP.actionTargetNode, // "_mlc_targetnode_value"
      extra: {
        "mlc_rule@odata.bind": `/${ENTITY_SET.rule}(${ruleId})`,
        mlc_actiontype: 4,
      },
    });
    await makeAlwaysTree(id);
  });

  it("actionConditionGroupParent binds a Fires-when group to its parent group (and its action)", async () => {
    const actionId = await makeAction("actionConditionGroupParent_action");
    const parent = await api.retrieveMultipleRecords(ENTITY_SET.actionConditionGroup,
      `?$filter=_mlc_ruleaction_value eq ${actionId}&$select=mlc_actionconditiongroupid`);
    const parentId = parent.entities[0].mlc_actionconditiongroupid as string;
    await roundTrip({
      label: "actionConditionGroupParent",
      set: ENTITY_SET.actionConditionGroup, navProp: BIND_NAV.actionConditionGroupParent, // PascalCase: mlc_ParentGroup
      parentSet: ENTITY_SET.actionConditionGroup, parentId,
      lookupValueField: "_mlc_parentgroup_value",
      extra: {
        [`${BIND_NAV.actionConditionGroupAction}@odata.bind`]: `/${ENTITY_SET.action}(${actionId})`, // PascalCase: mlc_RuleAction
        mlc_logicaloperator: 1, mlc_order: 1,
      },
    });
  });

  it("actionConditionTestGroup and actionConditionTestOutcome bind a Fires-when test to its group and outcome", async () => {
    const actionId = await makeAction("actionConditionTest_action");
    const root = await api.retrieveMultipleRecords(ENTITY_SET.actionConditionGroup,
      `?$filter=_mlc_ruleaction_value eq ${actionId}&$select=mlc_actionconditiongroupid`);
    const groupOfAction = root.entities[0].mlc_actionconditiongroupid as string;
    await roundTrip({
      label: "actionConditionTestGroup",
      set: ENTITY_SET.actionConditionTest, navProp: BIND_NAV.actionConditionTestGroup, // PascalCase: mlc_ActionConditionGroup
      parentSet: ENTITY_SET.actionConditionGroup, parentId: groupOfAction,
      lookupValueField: "_mlc_actionconditiongroup_value",
      extra: {
        [`${BIND_NAV.actionConditionTestOutcome}@odata.bind`]: `/${ENTITY_SET.group}(${groupId})`, // PascalCase: mlc_Outcome
        mlc_expected: true, mlc_order: 1,
      },
    });
    const testRows = await api.retrieveMultipleRecords(ENTITY_SET.actionConditionTest,
      `?$filter=_mlc_actionconditiongroup_value eq ${groupOfAction}&$select=_mlc_outcome_value`);
    expect(String(testRows.entities[0]._mlc_outcome_value).toLowerCase()).toBe(groupId.toLowerCase());
  });

  it("the editor loads a Fires-when tree in one request (LOOKUP.acgRule filter, NAV.actionConditionGroupTests expand)", async () => {
    const actionId = await makeAction("firesWhenLoad_action");
    const root = await api.retrieveMultipleRecords(ENTITY_SET.actionConditionGroup,
      `?$filter=_mlc_ruleaction_value eq ${actionId}&$select=mlc_actionconditiongroupid`);
    const rootId = root.entities[0].mlc_actionconditiongroupid as string;
    const testId = await api.createRecord(ENTITY_SET.actionConditionTest, {
      [`${BIND_NAV.actionConditionTestGroup}@odata.bind`]: `/${ENTITY_SET.actionConditionGroup}(${rootId})`,
      [`${BIND_NAV.actionConditionTestOutcome}@odata.bind`]: `/${ENTITY_SET.group}(${groupId})`,
      mlc_expected: false, mlc_order: 1,
    });
    created.push({ set: ENTITY_SET.actionConditionTest, id: testId });
    // The editor's port takes logical names (Xrm.WebApi); the dev API takes entity set names.
    const toSet = (logical: string) => {
      const key = (Object.keys(ENTITY) as (keyof typeof ENTITY)[]).find((k) => ENTITY[k] === logical);
      return key && key in ENTITY_SET ? ENTITY_SET[key as keyof typeof ENTITY_SET] : logical;
    };
    const port = { ...api,
      retrieveRecord: (e: string, id: string, o?: string) => api.retrieveRecord(toSet(e), id, o),
      retrieveMultipleRecords: (e: string, o?: string) => api.retrieveMultipleRecords(toSet(e), o) };
    const graph = await loadRuleGraph(port as typeof api, ruleId);
    const loaded = graph.actions.find((a) => a.id.toLowerCase() === actionId.toLowerCase());
    expect(loaded?.firesWhen?.id.toLowerCase()).toBe(rootId.toLowerCase());
    expect(loaded?.firesWhen?.tests.map((t) => [t.id.toLowerCase(), t.outcomeId?.toLowerCase(), t.expected]))
      .toEqual([[testId.toLowerCase(), groupId.toLowerCase(), false]]);
  });

  it("localizedMessageAction binds a localized message to its parent action", async () => {
    const actionId = await makeAction("localizedMessageAction_action");
    await roundTrip({
      label: "localizedMessageAction",
      set: ENTITY_SET.localizedMessage, navProp: BIND_NAV.localizedMessageAction, // PascalCase: mlc_RuleAction
      parentSet: ENTITY_SET.action, parentId: actionId,
      lookupValueField: "_mlc_ruleaction_value",
      extra: { mlc_languagecode: 1033, mlc_message: "test" },
    });
  });

  it("tableConfigParent binds a table config node to its parent node", () =>
    roundTrip({
      label: "tableConfigParent",
      set: ENTITY_SET.tableConfig, navProp: BIND_NAV.tableConfigParent,
      parentSet: ENTITY_SET.tableConfig, parentId: rootCfg,
      lookupValueField: LOOKUP.parentTableOfConfig, // "_mlc_parenttable_value"
      extra: { mlc_tablelogicalname: "account", mlc_tableconfigtype: 1 },
    }));

  it("ruleRootTableConfig binds a rule to its root config", () =>
    roundTrip({
      label: "ruleRootTableConfig",
      set: ENTITY_SET.rule, navProp: BIND_NAV.ruleRootTableConfig, // PascalCase: mlc_RootTableConfig
      parentSet: ENTITY_SET.tableConfig, parentId: rootCfg,
      lookupValueField: LOOKUP.ruleOfTableConfig, // "_mlc_roottableconfig_value"
      extra: { mlc_tablelogicalname: "account" },
    }));

  it("ruleRuleSet binds a rule to its rule set", async () => {
    // The rule set is created here (and deleted by the shared afterEach) so the check needs no seed.
    const setId = await api.createRecord(ENTITY_SET.ruleSet, { mlc_name: `${runPrefix}ruleRuleSet_set` });
    created.push({ set: ENTITY_SET.ruleSet, id: setId });
    await roundTrip({
      label: "ruleRuleSet",
      set: ENTITY_SET.rule, navProp: BIND_NAV.ruleRuleSet, // PascalCase: mlc_RuleSet
      parentSet: ENTITY_SET.ruleSet, parentId: setId,
      lookupValueField: LOOKUP.ruleSetOfRule, // "_mlc_ruleset_value"
      extra: { mlc_tablelogicalname: "account" },
    });
  });

  it("filterGroupCondition binds a node filter group to its owning rule condition", async () => {
    const condId = await makeCondition("filterGroupCondition_condition");
    await roundTrip({
      label: "filterGroupCondition",
      set: ENTITY_SET.nodeFilterGroup, navProp: BIND_NAV.filterGroupCondition, // PascalCase: mlc_RuleCondition
      parentSet: ENTITY_SET.condition, parentId: condId,
      lookupValueField: LOOKUP.filterGroupCondition, // "_mlc_rulecondition_value"
      extra: {
        "mlc_conditiongroup@odata.bind": `/${ENTITY_SET.group}(${groupId})`,
        mlc_logicaloperator: 1,
      },
    });
  });

  it("filterGroupConditionGroup binds a node filter group to its scoping condition group", () =>
    roundTrip({
      label: "filterGroupConditionGroup",
      set: ENTITY_SET.nodeFilterGroup, navProp: BIND_NAV.filterGroupConditionGroup,
      parentSet: ENTITY_SET.group, parentId: groupId,
      lookupValueField: "_mlc_conditiongroup_value",
      extra: { mlc_logicaloperator: 1 },
    }));

  it("filterGroupTargetNode binds a node filter group to its targeted node", () =>
    roundTrip({
      label: "filterGroupTargetNode",
      set: ENTITY_SET.nodeFilterGroup, navProp: BIND_NAV.filterGroupTargetNode,
      parentSet: ENTITY_SET.tableConfig, parentId: rootCfg,
      lookupValueField: LOOKUP.filterGroupTargetNode, // "_mlc_tableconfignode_value"
      extra: {
        "mlc_conditiongroup@odata.bind": `/${ENTITY_SET.group}(${groupId})`,
        mlc_logicaloperator: 1,
      },
    }));

  it("filterGroupParent binds a node filter group to its parent filter group", async () => {
    const parentFilterGroup = await makeFilterGroup("filterGroupParent_parent");
    await roundTrip({
      label: "filterGroupParent",
      set: ENTITY_SET.nodeFilterGroup, navProp: BIND_NAV.filterGroupParent,
      parentSet: ENTITY_SET.nodeFilterGroup, parentId: parentFilterGroup,
      lookupValueField: LOOKUP.filterParentGroup, // "_mlc_parentfiltergroup_value"
      extra: {
        "mlc_conditiongroup@odata.bind": `/${ENTITY_SET.group}(${groupId})`,
        mlc_logicaloperator: 1,
      },
    });
  });

  it("filterCriterionGroup binds a node filter criterion to its parent filter group", async () => {
    const filterGroup = await makeFilterGroup("filterCriterionGroup_group");
    await roundTrip({
      label: "filterCriterionGroup",
      set: ENTITY_SET.nodeFilterCriterion, navProp: BIND_NAV.filterCriterionGroup,
      parentSet: ENTITY_SET.nodeFilterGroup, parentId: filterGroup,
      lookupValueField: LOOKUP.filterGroupOfCriterion, // "_mlc_filtergroup_value"
      extra: { mlc_fieldname: "name", mlc_operator: "eq" },
    });
  });

  it("filterCriterionValueNode binds a node filter criterion's FieldReference RHS node", async () => {
    const filterGroup = await makeFilterGroup("filterCriterionValueNode_group");
    await roundTrip({
      label: "filterCriterionValueNode",
      set: ENTITY_SET.nodeFilterCriterion, navProp: BIND_NAV.filterCriterionValueNode, // PascalCase: mlc_ComparisonValueNode
      parentSet: ENTITY_SET.tableConfig, parentId: rootCfg,
      lookupValueField: LOOKUP.filterCriterionValueNode, // "_mlc_comparisonvaluenode_value"
      extra: {
        "mlc_filtergroup@odata.bind": `/${ENTITY_SET.nodeFilterGroup}(${filterGroup})`,
        mlc_fieldname: "name", mlc_operator: "eq",
      },
    });
  });

  it("filterCriterionCollectionNode binds an Exists criterion to its counted collection node", async () => {
    const filterGroup = await makeFilterGroup("filterCriterionCollectionNode_group");
    await roundTrip({
      label: "filterCriterionCollectionNode",
      set: ENTITY_SET.nodeFilterCriterion, navProp: BIND_NAV.filterCriterionCollectionNode,
      parentSet: ENTITY_SET.tableConfig, parentId: rootCfg,
      lookupValueField: LOOKUP.filterCriterionCollectionNode, // "_mlc_collectionnode_value"
      extra: {
        "mlc_filtergroup@odata.bind": `/${ENTITY_SET.nodeFilterGroup}(${filterGroup})`,
        mlc_fieldname: "name", mlc_operator: "eq",
      },
    });
  });

  it("filterGroupOwningCriterion binds an Exists sub-filter group to its owning criterion", async () => {
    const filterGroup = await makeFilterGroup("filterGroupOwningCriterion_group");
    const criterion = await makeFilterCriterion("filterGroupOwningCriterion_criterion", filterGroup);
    await roundTrip({
      label: "filterGroupOwningCriterion",
      set: ENTITY_SET.nodeFilterGroup, navProp: BIND_NAV.filterGroupOwningCriterion,
      parentSet: ENTITY_SET.nodeFilterCriterion, parentId: criterion,
      lookupValueField: LOOKUP.filterGroupOwningCriterion, // "_mlc_owningcriterion_value"
      extra: {
        "mlc_conditiongroup@odata.bind": `/${ENTITY_SET.group}(${groupId})`,
        mlc_logicaloperator: 1,
      },
    });
  });

  it("runRule binds a rule run to its rule", async () => {
    const fixture = await makeOnDemandRule();
    try {
      // roundTrip creates the mlc_rulerun (tracked in `created`, deleted by the shared afterEach —
      // a Rule Run isn't an owned-graph child of the rule, so a plain DELETE works), reads back
      // _mlc_rule_value, and asserts it resolved to the rule id.
      await roundTrip({
        label: "runRule",
        set: ENTITY_SET.ruleRun, navProp: BIND_NAV.runRule, // PascalCase: mlc_Rule
        parentSet: ENTITY_SET.rule, parentId: fixture.ruleId,
        lookupValueField: LOOKUP.ruleOfRun, // "_mlc_rule_value"
      });
    } finally {
      await fixture.cleanup();
    }
  }, 30000);

  it("scheduleRule binds a rule schedule to its rule", async () => {
    // A schedule can only attach to a Published On demand rule scoped to all records
    // (RuleSchedulePlugin.IsRunnable) — the same fixture shape runRule needs above.
    const fixture = await makeOnDemandRule();
    try {
      // roundTrip creates the mlc_ruleschedule (tracked in `created`, deleted by the shared
      // afterEach — like a Rule Run, a schedule isn't an owned-graph child of the rule, so a
      // plain DELETE works), reads back _mlc_rule_value, and asserts it resolved to the rule id.
      await roundTrip({
        label: "scheduleRule",
        set: ENTITY_SET.ruleSchedule, navProp: BIND_NAV.scheduleRule, // PascalCase: mlc_Rule
        parentSet: ENTITY_SET.rule, parentId: fixture.ruleId,
        lookupValueField: LOOKUP.ruleOfSchedule, // "_mlc_rule_value"
        extra: { mlc_on: true, mlc_pattern: 1, mlc_every: 15 }, // EveryMinutes: valid without a time of day
      });
    } finally {
      await fixture.cleanup();
    }
  }, 30000);
});
