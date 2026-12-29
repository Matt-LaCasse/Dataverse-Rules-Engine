import { describe, it, expect, afterAll } from "vitest";
import { devOrg } from "./devOrg";
import { createDevApi, deleteDevRecord } from "./devApi";
import { ENTITY_SET, BIND_NAV } from "../src/editor/load/odata";
import { ensureTableConfig, authorRule } from "./ruleBehavior/authoring";
import { sweepRuleBehaviorOrphans } from "./ruleBehavior/sweep";
import { drainCleanups } from "./ruleBehavior/cleanups";

describe("data updates (mlc_ApplyDataUpdates)", () => {
  it("reports nothing pending after the pipeline applied updates", async () => {
    const status = await devOrg("sp").applyDataUpdates("Status");
    expect(status.pending).toEqual([]);
    expect(status.done).toBe(true);
    expect(status.required).toBeGreaterThanOrEqual(0);
  });

  it("applies as an administrator and refuses an author", async () => {
    const applied = await devOrg("sp").applyDataUpdates("Apply");
    expect(applied.done).toBe(true);

    const author = devOrg("authorSp");
    const status = await author.applyDataUpdates("Status");
    expect(status.canApply).toBe(false);
    await expect(author.applyDataUpdates("Apply")).rejects.toThrow(/only a System Administrator or System Customizer/);
  });

  // Update 1 converts On match / On no match (mlc_fireon, retired) into outcomes and a Fires when tree.
  // The Rule Builder never writes mlc_fireon, so an action written straight to the table stands in for
  // one from 0.0.0.1. While it exists the update is pending and publishing is refused org-wide, so the
  // test applies it at once; L2 files run one at a time.
  describe("update 1: outcomes", () => {
    const api = createDevApi();
    const cleanups: Array<() => Promise<void>> = [];
    afterAll(async () => { await drainCleanups(cleanups); });

    it("converts an On match action to an ALL tree over the rule's outcomes, then reports nothing pending", async () => {
      await sweepRuleBehaviorOrphans();
      const tc = await ensureTableConfig();
      cleanups.push(tc.cleanup);
      // A finished update never runs again: drop its row so this test can.
      const rows = await api.retrieveMultipleRecords("mlc_dataupdates", "?$select=mlc_dataupdateid&$filter=mlc_number eq 1");
      for (const r of rows.entities) await deleteDevRecord("mlc_dataupdates", r.mlc_dataupdateid);

      const rule = await authorRule({
        name: `ZZ_RB_du1_${Date.now()}`, rootNodeId: tc.order, triggers: "3", conditions: [],
        outcomes: [{ name: "Large", conditions: [{ nodeId: tc.order, conditionType: 1, column: "sample_ordertotal", operator: 3, valueSource: 1, literal: "1000" }] }],
        actions: [], publish: false, requireValid: false,
      });
      cleanups.push(rule.cleanup);
      const actionId = await api.createRecord(ENTITY_SET.action, {
        mlc_name: `${rule.ruleName}_legacy`, mlc_actiontype: 3, mlc_message: "ZZ_RB legacy", mlc_severity: 1,
        mlc_order: 1, mlc_isactive: true, mlc_fireon: 1,
        [`${BIND_NAV.actionRule}@odata.bind`]: `/${ENTITY_SET.rule}(${rule.ruleId})`,
      });
      cleanups.push(async () => {
        const groups = await api.retrieveMultipleRecords(ENTITY_SET.actionConditionGroup, `?$select=mlc_actionconditiongroupid&$filter=_mlc_ruleaction_value eq ${actionId}`);
        for (const g of groups.entities) {
          const tests = await api.retrieveMultipleRecords(ENTITY_SET.actionConditionTest, `?$select=mlc_actionconditiontestid&$filter=_mlc_actionconditiongroup_value eq ${g.mlc_actionconditiongroupid}`);
          for (const t of tests.entities) await deleteDevRecord(ENTITY_SET.actionConditionTest, t.mlc_actionconditiontestid);
          await deleteDevRecord(ENTITY_SET.actionConditionGroup, g.mlc_actionconditiongroupid);
        }
        await deleteDevRecord(ENTITY_SET.action, actionId);
      });

      const sp = devOrg("sp");
      expect((await sp.applyDataUpdates("Status")).pending).toEqual([{ number: 1, title: "Convert action conditions to outcomes" }]);
      let status = await sp.applyDataUpdates("Apply");
      for (let i = 0; i < 10 && !status.done; i++) status = await sp.applyDataUpdates("Apply");
      expect(status.done).toBe(true);
      expect(status.latest).toMatchObject({ number: 1, failed: 0 });

      const action = await api.retrieveRecord(ENTITY_SET.action, actionId, "?$select=mlc_fireon,mlc_isactive");
      expect(action.mlc_fireon).toBeNull();
      expect(action.mlc_isactive).toBe(true);
      const roots = await api.retrieveMultipleRecords(ENTITY_SET.actionConditionGroup,
        `?$select=mlc_actionconditiongroupid,mlc_logicaloperator&$filter=_mlc_ruleaction_value eq ${actionId} and _mlc_parentgroup_value eq null`);
      expect(roots.entities.map((g: any) => g.mlc_logicaloperator)).toEqual([1]);
      const tests = await api.retrieveMultipleRecords(ENTITY_SET.actionConditionTest,
        `?$select=mlc_expected&$filter=_mlc_actionconditiongroup_value eq ${roots.entities[0].mlc_actionconditiongroupid}`);
      expect(tests.entities.map((t: any) => t.mlc_expected)).toEqual([true]);

      expect((await sp.applyDataUpdates("Status")).pending).toEqual([]);
    });
  });
});

