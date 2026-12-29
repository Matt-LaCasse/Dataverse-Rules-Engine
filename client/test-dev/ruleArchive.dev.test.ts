import { afterEach, expect, it } from "vitest";
import { createRuleFixture } from "../e2e/devHelpers";
import { createDevApi } from "./devApi";
import { devOrg } from "./devOrg";
import { ENTITY_SET } from "../src/editor/load/odata";

// mlc_ArchiveRule and an import over an archived rule, on DEV: only the platform refuses a status
// that does not belong to the row's state. The in-memory service the unit tests use accepts it.

const api = createDevApi();
const user = devOrg("user");
const rules: Array<{ cleanup: () => Promise<void> }> = [];

async function call(name: string, body: Record<string, unknown>) {
  const r = await user.request("POST", name, body);
  if (!r.ok) throw new Error(`${name} failed (${r.status}): ${r.text}`);
  return r.json as Record<string, string>;
}
const stateOf = async (id: string) => {
  const r = await api.retrieveRecord(ENTITY_SET.rule, id, "?$select=statecode,statuscode");
  return [r.statecode, r.statuscode];
};

afterEach(async () => {
  for (const r of rules.splice(0)) await r.cleanup().catch(console.warn);
});

it("archives a published rule, and an overwriting import publishes it again", async () => {
  const rule = await createRuleFixture({ namePrefix: "ZZ_RB_archive" });
  rules.push(rule);
  await api.publishRule(rule.ruleId);
  const { Entry } = await call("mlc_ExportRule", { RuleId: rule.ruleId });

  expect(JSON.parse((await call("mlc_ArchiveRule", { RuleId: rule.ruleId })).Result).Outcome).toBe("archived");
  expect(await stateOf(rule.ruleId)).toEqual([1, 2]);

  const source = { Entry, SourceEnvironment: "ZZ_RB_archive" };
  expect(JSON.parse((await call("mlc_ImportRule", source)).Result).Outcome).toBe("conflict");
  expect(JSON.parse((await call("mlc_ImportRule", { ...source, OverwriteTargetChanges: true })).Result).Outcome).toBe("updated");
  expect(await stateOf(rule.ruleId)).toEqual([0, 753840000]);
});
