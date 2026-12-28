import { expect, it } from "vitest";
import { createThrowawayRule } from "../e2e/devHelpers";
import { createDevApi, deleteDevRecord, runRules, updateDevRecord } from "./devApi";
import { parseBatchOutcome } from "../src/editor/save/batch";
import { devOrg } from "./devOrg";
import { loadPublishedGraph } from "../src/editor/load/publishedGraph";
import { eventually } from "./ruleBehavior/settle";

async function nativeDelete(id: string) {
  const response = await devOrg("user").request("DELETE", `mlc_rules(${id})`);
  expect(response.ok, response.text).toBe(true);
}

it.each([
  { published: false, native: false }, { published: true, native: false },
  { published: false, native: true }, { published: true, native: true },
])("deletes owned graph (published=$published, native=$native)", async ({ published, native }) => {
  const fixture = await createThrowawayRule();
  const api = createDevApi();
  const owned: { set: string; id: string }[] = [];
  const rememberGraph = async (ruleId: string) => {
    for (const [set, key] of [["mlc_conditiongroups", "mlc_conditiongroupid"], ["mlc_ruleactions", "mlc_ruleactionid"]]) {
      const rows = await api.retrieveMultipleRecords(set, `?$select=${key}&$filter=_mlc_rule_value eq ${ruleId}`);
      for (const row of rows.entities) {
        owned.push({ set, id: row[key] });
        if (set === "mlc_conditiongroups") {
          const conditions = await api.retrieveMultipleRecords("mlc_ruleconditions", `?$select=mlc_ruleconditionid&$filter=_mlc_conditiongroup_value eq ${row[key]}`);
          owned.push(...conditions.entities.map(c => ({ set: "mlc_ruleconditions", id: c.mlc_ruleconditionid })));
        }
      }
    }
  };
  try {
    const header = await api.retrieveRecord("mlc_rules", fixture.ruleId, "?$select=_mlc_roottableconfig_value");
    const sharedModel = header._mlc_roottableconfig_value;
    await rememberGraph(fixture.ruleId);
    if (published) {
      expect((await api.validateRule(fixture.ruleId)).isValid).toBe(true);
      await api.publishRule(fixture.ruleId);
      const revisions = await api.retrieveMultipleRecords("mlc_rulerevisions", `?$select=mlc_rulerevisionid&$filter=_mlc_rule_value eq ${fixture.ruleId}`);
      expect(revisions.entities.length).toBeGreaterThan(0);
      owned.push(...revisions.entities.map(r => ({ set: "mlc_rulerevisions", id: r.mlc_rulerevisionid })));
      const draftId = await api.openRuleDraft!(fixture.ruleId);
      owned.push({ set: "mlc_rules", id: draftId });
      const draft = await api.retrieveRecord("mlc_rules", draftId, "?$select=_mlc_roottableconfig_value");
      owned.push({ set: "mlc_tableconfigs", id: draft._mlc_roottableconfig_value });
      await rememberGraph(draftId);
    }
    // Assert before fixture cleanup can mask any leftovers.
    if (native) await nativeDelete(fixture.ruleId);
    else await deleteDevRecord("mlc_rules", fixture.ruleId);
    for (const row of [{ set: "mlc_rules", id: fixture.ruleId }, ...owned])
      await expect(api.retrieveRecord(row.set, row.id, "")).rejects.toThrow(/404/);
    await expect(api.retrieveRecord("mlc_tableconfigs", sharedModel, "?$select=mlc_name")).resolves.toBeDefined();
  } finally {
    await fixture.cleanup();
  }
});

it.each([false, true])("deletes only the working draft and retains the published rule (native=%s)", async (native) => {
  const fixture = await createThrowawayRule();
  const api = createDevApi();
  try {
    expect((await api.validateRule(fixture.ruleId)).isValid).toBe(true);
    await api.publishRule(fixture.ruleId);
    const draftId = await api.openRuleDraft!(fixture.ruleId);
    const draft = await api.retrieveRecord("mlc_rules", draftId, "?$select=_mlc_roottableconfig_value");
    const before = await api.readPublishedRule!(fixture.ruleId);
    const groups = await api.retrieveMultipleRecords("mlc_conditiongroups", `?$filter=_mlc_rule_value eq ${draftId}`);
    if (native) await nativeDelete(draftId);
    else await deleteDevRecord("mlc_rules", draftId);
    await expect(api.retrieveRecord("mlc_rules", draftId, "")).rejects.toThrow(/404/);
    await expect(api.retrieveRecord("mlc_tableconfigs", draft._mlc_roottableconfig_value, "")).rejects.toThrow(/404/);
    for (const group of groups.entities)
      await expect(api.retrieveRecord("mlc_conditiongroups", group.mlc_conditiongroupid, "")).rejects.toThrow(/404/);
    expect(await api.readPublishedRule!(fixture.ruleId)).toBe(before);
  } finally {
    await fixture.cleanup();
  }
});

it.each([false, true])("deletes incomplete nested filters and messages (native=%s)", async (native) => {
  const fixture = await createThrowawayRule();
  const api = createDevApi();
  const owned: { set: string; id: string }[] = [];
  const create = async (set: string, data: Record<string, unknown>) => {
    const id = await api.createRecord(set, data);
    owned.push({ set, id });
    return id;
  };
  try {
    const groups = await api.retrieveMultipleRecords("mlc_conditiongroups", `?$filter=_mlc_rule_value eq ${fixture.ruleId}`);
    const groupId = groups.entities[0].mlc_conditiongroupid;
    const conditions = await api.retrieveMultipleRecords("mlc_ruleconditions", `?$filter=_mlc_conditiongroup_value eq ${groupId}`);
    const actions = await api.retrieveMultipleRecords("mlc_ruleactions", `?$filter=_mlc_rule_value eq ${fixture.ruleId}`);
    const filter = await create("mlc_nodefiltergroups", {
      "mlc_RuleCondition@odata.bind": `/mlc_ruleconditions(${conditions.entities[0].mlc_ruleconditionid})`,
      "mlc_conditiongroup@odata.bind": `/mlc_conditiongroups(${groupId})`, mlc_logicaloperator: 1,
    });
    const exists = await create("mlc_nodefiltercriterions", {
      "mlc_filtergroup@odata.bind": `/mlc_nodefiltergroups(${filter})`, mlc_criteriontype: 2,
    });
    const nested = await create("mlc_nodefiltergroups", {
      "mlc_owningcriterion@odata.bind": `/mlc_nodefiltercriterions(${exists})`, mlc_logicaloperator: 1,
    });
    await create("mlc_nodefiltercriterions", {
      "mlc_filtergroup@odata.bind": `/mlc_nodefiltergroups(${nested})`, mlc_fieldname: "name", mlc_operator: "eq", mlc_value: "draft",
    });
    await create("mlc_localizedmessages", {
      "mlc_RuleAction@odata.bind": `/mlc_ruleactions(${actions.entities[0].mlc_ruleactionid})`,
      mlc_languagecode: 1033, mlc_message: "Draft translation",
    });
    if (native) await nativeDelete(fixture.ruleId);
    else await deleteDevRecord("mlc_rules", fixture.ruleId);
    for (const row of owned) await expect(api.retrieveRecord(row.set, row.id, "")).rejects.toThrow(/404/);
  } finally {
    await fixture.cleanup();
  }
});

it.each([false, true])("deletes an empty draft (native=%s)", async (native) => {
  const api = createDevApi();
  const id = await api.createRecord("mlc_rules", {
    mlc_name: "ZZ_RB_empty_draft_" + Date.now(), mlc_tablelogicalname: "account", mlc_triggers: "3",
  });
  if (native) await nativeDelete(id);
  else await deleteDevRecord("mlc_rules", id);
  await expect(api.retrieveRecord("mlc_rules", id, "?$select=mlc_name")).rejects.toThrow(/404/);
});

it.each([false, true])("rolls back deletion when the enclosing transaction fails (native=%s)", async (native) => {
  const fixture = await createThrowawayRule();
  const api = createDevApi();
  try {
    expect((await api.validateRule(fixture.ruleId)).isValid).toBe(true);
    await api.publishRule(fixture.ruleId);
    const draftId = await api.openRuleDraft!(fixture.ruleId);
    const before = await api.readPublishedRule!(fixture.ruleId);
    const groups = await api.retrieveMultipleRecords("mlc_conditiongroups", `?$filter=_mlc_rule_value eq ${fixture.ruleId}`);
    const boundary = "batch_delete_rollback";
    const changeset = "changeset_delete_rollback";
    const base = `${api.getClientUrl()}/api/data/v9.2`;
    const body = [
      `--${boundary}`, `Content-Type: multipart/mixed; boundary=${changeset}`, "",
      `--${changeset}`, "Content-Type: application/http", "Content-Transfer-Encoding: binary", "Content-ID: 1", "",
      ...(native
        ? [`DELETE ${base}/mlc_rules(${fixture.ruleId}) HTTP/1.1`, "", ""]
        : [`POST ${base}/mlc_DeleteRule HTTP/1.1`, "Content-Type: application/json", "", JSON.stringify({ RuleId: fixture.ruleId })]),
      `--${changeset}`, "Content-Type: application/http", "Content-Transfer-Encoding: binary", "Content-ID: 2", "",
      `PATCH ${base}/mlc_rules(00000000-0000-0000-0000-000000000001) HTTP/1.1`,
      "Content-Type: application/json", "If-Match: *", "", JSON.stringify({ mlc_name: "ZZ_RB_forced_rollback" }),
      `--${changeset}--`, `--${boundary}--`, "",
    ].join("\r\n");
    const response = await api.executeBatch(boundary, body);
    // Without continue-on-error, Dataverse returns the failing changeset status.
    expect(response.httpStatus, response.text).toBe(404);
    expect(response.text).toContain("Content-ID: 2");
    expect(response.text).toContain("00000000-0000-0000-0000-000000000001");
    expect(parseBatchOutcome(response.text).ok).toBe(false);
    expect(response.text).toMatch(/Does Not Exist|does not exist|not found/i);
    expect(await api.readPublishedRule!(fixture.ruleId)).toBe(before);
    await expect(api.retrieveRecord("mlc_rules", draftId, "")).resolves.toBeDefined();
    for (const group of groups.entities) {
      const row = await api.retrieveRecord("mlc_conditiongroups", group.mlc_conditiongroupid, "");
      expect(row._mlc_rule_value).toBe(fixture.ruleId);
    }
  } finally {
    await fixture.cleanup();
  }
});

it("keeps published execution through invalid drafts and accepts latest saved publication", async () => {
  const fixture = await createThrowawayRule();
  const api = createDevApi();
  const header = () => api.retrieveRecord("mlc_rules", fixture.ruleId, "?$select=statuscode,mlc_publishedversion");
  const published = async () => loadPublishedGraph(await api.readPublishedRule!(fixture.ruleId), fixture.ruleId);
  // Without draftRuleId the call omits DraftRuleId, which Dataverse passes as Guid.Empty: the
  // published rules must run as before (a regression in #52 rejected it).
  const messages = async () => (await runRules("account", { recordJson: JSON.stringify({ revenue: 100 }), triggers: "Manual" }))
    .firedActions.filter(a => a.ruleId === fixture.ruleId).map(a => a.message);
  // A draft preview: the draft's saved rows run in place of the live rule, reported under the draft's id.
  const draftMessages = async (draftId: string) => (await runRules("account", { recordJson: JSON.stringify({ revenue: 100 }), triggers: "Manual", draftRuleId: draftId }))
    .firedActions.filter(a => a.ruleId === draftId || a.ruleId === fixture.ruleId).map(a => ({ ruleId: a.ruleId, message: a.message }));
  try {
    expect((await api.validateRule(fixture.ruleId)).isValid).toBe(true);
    await api.publishRule(fixture.ruleId);
    const first = await published();
    const liveMessage = first.actions[0].message;
    // After each publish or unpublish the verdict is polled (settle.ts eventually): the new
    // definition reaches Dataverse's servers asynchronously.
    await eventually(async () => expect(await messages()).toContain(liveMessage), { label: "published v1 runs" });

    const draftId = await api.openRuleDraft!(fixture.ruleId);
    const reopenedDraftId = await api.openRuleDraft!(fixture.ruleId);
    expect(draftId).not.toBe(fixture.ruleId);
    expect(reopenedDraftId).toBe(draftId);
    const draftHeader = () => api.retrieveRecord("mlc_rules", draftId, "?$select=statuscode,_mlc_roottableconfig_value");
    const actions = await api.retrieveMultipleRecords("mlc_ruleactions", `?$select=mlc_ruleactionid&$filter=_mlc_rule_value eq ${draftId}`);
    const actionId = actions.entities[0].mlc_ruleactionid;
    await expect(updateDevRecord("mlc_ruleactions", first.actions[0].id, { mlc_message: "Direct edit" })).rejects.toThrow(/working draft/);

    await updateDevRecord("mlc_ruleactions", actionId, { mlc_message: "" });
    const invalid = await api.validateRule(draftId);
    expect(invalid.isValid).toBe(false);
    await expect(api.publishRule(draftId)).rejects.toThrow();
    expect((await header()).mlc_publishedversion).toBe(1);
    expect(await messages()).toContain(liveMessage);

    const nextMessage = "Published revision two " + fixture.ruleId;
    await updateDevRecord("mlc_ruleactions", actionId, { mlc_message: nextMessage });
    const valid = await api.validateRule(draftId);
    expect(valid.isValid).toBe(true);
    // Preview the draft before publishing: its message, not the live one, and only once.
    expect(await draftMessages(draftId)).toEqual([{ ruleId: draftId, message: nextMessage }]);
    expect(await messages()).toContain(liveMessage);
    await updateDevRecord("mlc_tableconfigs", (await draftHeader())._mlc_roottableconfig_value, { mlc_name: "ZZ_RB_model_changed_after_validation" });
    // Publication revalidates the latest saved values, including changes after validation.
    await api.publishRule(draftId);
    expect((await header()).mlc_publishedversion).toBe(2);
    expect((await header()).statuscode).toBe(753840000);
    await eventually(async () => {
      const now = await messages();
      expect(now).toContain(nextMessage);
      expect(now).not.toContain(liveMessage);
    }, { label: "published v2 runs" });
    expect((await draftHeader()).statuscode).toBe(1);
    await updateDevRecord("mlc_ruleactions", actionId, { mlc_message: "Discard this" });
    await api.restoreRuleDraft!(draftId);
    expect((await published()).actions[0].message).toBe(nextMessage);
    expect(await messages()).toContain(nextMessage);

    await api.unpublishRule(fixture.ruleId);
    await eventually(async () => expect(await messages()).toEqual([]), { label: "unpublished rule stops" });
    await expect(api.publishRule(fixture.ruleId)).rejects.toThrow(/working draft/);
    expect((await api.validateRule(draftId)).isValid).toBe(true);
    await api.publishRule(draftId);
    expect((await header()).mlc_publishedversion).toBe(3);
    await eventually(async () => expect(await messages()).toContain(nextMessage), { label: "published v3 runs" });
  } finally {
    await fixture.cleanup();
  }
}, 300000);
