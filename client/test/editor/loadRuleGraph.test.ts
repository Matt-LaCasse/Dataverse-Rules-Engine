import { describe, it, expect } from "vitest";
import { loadRuleGraph } from "../../src/editor/load/index";
import type { WebApiPort } from "../../src/editor/webapi";
import { rawRule, rawGroups, rawAction, rawTableConfig } from "./fixtures";
import { ENTITY, NAV } from "../../src/editor/load/odata";

const ROOT_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const UNREF_LOOKUP = "ffffffff-ffff-ffff-ffff-ffffffffffff";
const unrefNode = { mlc_tableconfigid: UNREF_LOOKUP, mlc_name: "Customer (lookup)", mlc_tablelogicalname: "contact", mlc_tableconfigtype: 2 };

// children-by-parent for the BFS; root has one unreferenced lookup child.
function childrenFor(options: string | undefined): any[] {
  const parentIds = [...(options ?? "").matchAll(/eq ([0-9a-f-]+)/g)].map((m) => m[1]);
  return parentIds.includes(ROOT_ID) ? [unrefNode] : [];
}

// One Fires when tree on rawAction: root ALL with a single "is false" test on outcome o1. The
// loader reads a rule's whole tree in one request: groups, each with its tests expanded.
const fwTest = { mlc_actionconditiontestid: "fw-test", _mlc_actionconditiongroup_value: "fw-root", _mlc_outcome_value: "o1", mlc_expected: false, mlc_order: 1 };
const fwRoot = { mlc_actionconditiongroupid: "fw-root", _mlc_ruleaction_value: rawAction.mlc_ruleactionid, mlc_logicaloperator: 1, mlc_order: 1, _mlc_parentgroup_value: null,
  [NAV.actionConditionGroupTests]: [fwTest] };

function fakePort(withTree = true, treeGroups: any[] = [fwRoot], requests: { entity: string; options?: string }[] = []): WebApiPort {
  return {
    retrieveRecord: async (entity, id) => {
      if (entity === ENTITY.rule) return { ...rawRule, mlc_ruleid: id };
      if (entity === ENTITY.tableConfig) return rawTableConfig; // root
      throw new Error("unexpected retrieveRecord " + entity);
    },
    retrieveMultipleRecords: async (entity, options) => {
      requests.push({ entity, options });
      if (entity === ENTITY.group) return { entities: rawGroups };
      if (entity === ENTITY.action) return { entities: [rawAction] };
      if (entity === ENTITY.tableConfig) return { entities: childrenFor(options) };
      if (entity === ENTITY.nodeFilterGroup) return { entities: [] };
      if (entity === ENTITY.actionConditionGroup) return { entities: withTree ? treeGroups : [] };
      throw new Error("unexpected retrieveMultipleRecords " + entity);
    },
    createRecord: async () => { throw new Error("unused"); },
    updateRecord: async () => { throw new Error("unused"); },
    processRunPage: async () => { throw new Error("unused"); },
    validateRule: async () => { throw new Error("unused"); },
    publishRule: async () => { throw new Error("unused"); },
    unpublishRule: async () => { throw new Error("unused"); },
  };
}

describe("loadRuleGraph", () => {
  it("assembles a full graph from the port", async () => {
    const g = await loadRuleGraph(fakePort(), rawRule.mlc_ruleid);
    expect(g.rule.name).toBe("Credit limit approver required");
    expect(g.executionGroups).toHaveLength(1);
    expect(g.validationGroups).toHaveLength(1);
    expect(g.actions).toHaveLength(1);
    expect(g.actions[0].actionType).toBe("SetRequired");
  });

  it("loads each action's Fires when tree", async () => {
    const g = await loadRuleGraph(fakePort(), rawRule.mlc_ruleid);
    expect(g.actions[0].firesWhen).toMatchObject({ id: "fw-root", op: "all", groups: [] });
    expect(g.actions[0].firesWhen!.tests).toEqual([expect.objectContaining({ id: "fw-test", outcomeId: "o1", expected: false })]);
    expect(g.actions[0].firesWhenWarning).toBeNull();
  });

  it("reads the whole Fires when tree in one request, filtered by rule, with tests expanded", async () => {
    const requests: { entity: string; options?: string }[] = [];
    await loadRuleGraph(fakePort(true, [fwRoot], requests), rawRule.mlc_ruleid);
    const treeReads = requests.filter((r) => r.entity === ENTITY.actionConditionGroup || r.entity === ENTITY.actionConditionTest);
    expect(treeReads).toHaveLength(1);
    expect(treeReads[0].entity).toBe(ENTITY.actionConditionGroup);
    expect(treeReads[0].options).toContain(`$filter=mlc_RuleAction/_mlc_rule_value eq ${rawRule.mlc_ruleid}`);
    expect(treeReads[0].options).toContain(`$expand=${NAV.actionConditionGroupTests}($select=`);
    expect(treeReads[0].options).not.toContain(" or ");
  });

  it("builds nested Fires when groups from the expanded tests of each group", async () => {
    const child = { mlc_actionconditiongroupid: "fw-child", _mlc_ruleaction_value: rawAction.mlc_ruleactionid, mlc_logicaloperator: 2, mlc_order: 1,
      _mlc_parentgroup_value: "fw-root",
      [NAV.actionConditionGroupTests]: [
        { mlc_actionconditiontestid: "fw-c2", _mlc_actionconditiongroup_value: "fw-child", _mlc_outcome_value: "o3", mlc_expected: true, mlc_order: 2 },
        { mlc_actionconditiontestid: "fw-c1", _mlc_actionconditiongroup_value: "fw-child", _mlc_outcome_value: "o2", mlc_expected: true, mlc_order: 1 },
      ] };
    const g = await loadRuleGraph(fakePort(true, [child, fwRoot]), rawRule.mlc_ruleid);
    const tree = g.actions[0].firesWhen!;
    expect(tree.id).toBe("fw-root");
    expect(tree.tests.map((t) => t.id)).toEqual(["fw-test"]);
    expect(tree.groups).toHaveLength(1);
    expect(tree.groups[0]).toMatchObject({ id: "fw-child", op: "any" });
    expect(tree.groups[0].tests.map((t) => t.outcomeId)).toEqual(["o2", "o3"]);
  });

  it("uses the lowest-order root and warns when an action has two Fires when roots", async () => {
    // Listed first but ordered second: the loader must pick by mlc_order, not by row order.
    const secondRoot = { ...fwRoot, mlc_actionconditiongroupid: "fw-root-2", mlc_order: 2, [NAV.actionConditionGroupTests]: [] };
    const g = await loadRuleGraph(fakePort(true, [secondRoot, fwRoot]), rawRule.mlc_ruleid);
    expect(g.actions[0].firesWhen!.id).toBe("fw-root");
    expect(g.actions[0].firesWhen!.tests.map((t) => t.id)).toEqual(["fw-test"]);
    expect(g.actions[0].firesWhenWarning).toEqual(expect.stringContaining("more than one Fires when tree"));
  });

  it("loads an action with no Fires when rows as firesWhen null", async () => {
    const g = await loadRuleGraph(fakePort(false), rawRule.mlc_ruleid);
    expect(g.actions[0].firesWhen).toBeNull();
  });

  it("loads the rule's whole tree, including unreferenced nodes", async () => {
    const g = await loadRuleGraph(fakePort(), rawRule.mlc_ruleid);
    expect(g.tableConfigs[ROOT_ID].tableConfigType).toBe("RootTable");
    expect(g.tableConfigs[UNREF_LOOKUP]).toBeDefined();        // unreferenced lookup node
    expect(g.tableConfigs[UNREF_LOOKUP].tableConfigType).toBe("LookupTable");
  });

  it("throws when the rule has no root table config", async () => {
    function noRootPort(): WebApiPort {
      return {
        retrieveRecord: async (entity, id) => {
          if (entity === ENTITY.rule) { const { _mlc_roottableconfig_value, ...noRoot } = rawRule as any; return { ...noRoot, mlc_ruleid: id }; }
          if (entity === ENTITY.tableConfig) return rawTableConfig;
          throw new Error("unexpected retrieveRecord " + entity);
        },
        retrieveMultipleRecords: async (entity) => {
          if (entity === ENTITY.group) return { entities: rawGroups };
          if (entity === ENTITY.action) return { entities: [rawAction] };
          if (entity === ENTITY.actionConditionGroup) return { entities: [] };
          if (entity === ENTITY.tableConfig) return { entities: [] };
          if (entity === ENTITY.nodeFilterGroup) return { entities: [] };
          throw new Error("unexpected retrieveMultipleRecords " + entity);
        },
        createRecord: async () => { throw new Error("unused"); },
    updateRecord: async () => { throw new Error("unused"); },
    processRunPage: async () => { throw new Error("unused"); },
        validateRule: async () => { throw new Error("unused"); },
        publishRule: async () => { throw new Error("unused"); },
        unpublishRule: async () => { throw new Error("unused"); },
      };
    }
    await expect(loadRuleGraph(noRootPort(), rawRule.mlc_ruleid)).rejects.toThrow(/root table config/i);
  });

  it("resolves a referenced node absent from the tree via the safety net", async () => {
    const NESTED_TC_ID = "99999999-9999-9999-9999-999999999999";
    const nestedCondition = {
      mlc_ruleconditionid: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", mlc_name: "nested",
      mlc_conditiontype: 1, mlc_comparisoncolumn: "name", mlc_comparisonoperator: 1,
      mlc_comparisonvaluesource: 1, mlc_comparisonvalue: "x", mlc_comparisonvaluecolumn: null,
      mlc_minexpectedrows: null, mlc_maxexpectedrows: null,
      _mlc_tableconfig_value: NESTED_TC_ID, _mlc_comparisonvaluenode_value: null,
    };
    const deepGroups = [{
      mlc_conditiongroupid: "g2", mlc_name: "Validation", mlc_logicaloperator: 1,
      mlc_isexecutioncondition: false, _mlc_parentconditiongroup_value: null,
      mlc_conditiongroup_condition: [nestedCondition],
    }];
    const nestedTc = { mlc_tableconfigid: NESTED_TC_ID, mlc_name: "Contact (nested)", mlc_tablelogicalname: "contact", mlc_tableconfigtype: 2 };
    function deepPort(): WebApiPort {
      return {
        retrieveRecord: async (entity, id) => {
          if (entity === ENTITY.rule) return { ...rawRule, mlc_ruleid: id };
          if (entity === ENTITY.tableConfig && id === NESTED_TC_ID) return nestedTc;
          if (entity === ENTITY.tableConfig) return rawTableConfig;
          throw new Error("unexpected retrieveRecord " + entity);
        },
        retrieveMultipleRecords: async (entity) => {
          if (entity === ENTITY.group) return { entities: deepGroups };
          if (entity === ENTITY.action) return { entities: [] };
          if (entity === ENTITY.tableConfig) return { entities: [] }; // tree has only root
          if (entity === ENTITY.nodeFilterGroup) return { entities: [] };
          throw new Error("unexpected retrieveMultipleRecords " + entity);
        },
        createRecord: async () => { throw new Error("unused"); },
    updateRecord: async () => { throw new Error("unused"); },
    processRunPage: async () => { throw new Error("unused"); },
        validateRule: async () => { throw new Error("unused"); },
        publishRule: async () => { throw new Error("unused"); },
        unpublishRule: async () => { throw new Error("unused"); },
      };
    }
    const g = await loadRuleGraph(deepPort(), rawRule.mlc_ruleid);
    expect(g.tableConfigs[NESTED_TC_ID]).toBeDefined();
  });
});
