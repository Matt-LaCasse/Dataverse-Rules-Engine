// Idempotent DEV seed for P2 Layer-2 contract tests.
// Persistent fixtures use the reserved prefix ZZ_P2SEED_ and are never mutated by
// read tests. Also sweeps orphaned ZZ_P2RUN_ records left by a crashed write test.
import { devOrg } from "./devOrg.mjs";

const SEED = "ZZ_P2SEED_";
const RUN = "ZZ_P2RUN_";

// DevOrg "user": DATAVERSE_URL from process.env / the repo-root .env; the token is the injected
// DATAVERSE_TOKEN (Tier-C runner seam) or the az user mint (scripts/devOrg.mjs).
const org = devOrg("user");

async function get(path) {
  const r = await org.request("GET", path);
  if (!r.ok) throw new Error(`GET ${path} -> ${r.status}: ${r.text}`);
  return r.json;
}
const post = (set, data) => org.api.createRecord(set, data);
const del = (set, id) => org.deleteRecord(set, id);

// Upsert-by-name: returns existing id if a record with that name exists, else creates.
async function ensure(set, nameField, name, payload) {
  const q = encodeURIComponent(`${nameField} eq '${name}'`);
  const found = await get(`${set}?$filter=${q}&$select=${nameField}`);
  if (found.value?.length) {
    const rec = found.value[0];
    const id = rec[`${set.replace(/s$/, "")}id`] ?? rec[Object.keys(rec).find((k) => k.endsWith("id"))];
    console.log(`[skip] ${set} '${name}' ${id}`);
    return id;
  }
  const id = await post(set, { [nameField]: name, ...payload });
  console.log(`[create] ${set} '${name}' ${id}`);
  return id;
}

async function sweepOrphans() {
  // Delete stray run-prefix rules (and their config) from crashed write tests.
  for (const set of ["mlc_rules", "mlc_tableconfigs"]) {
    const nameField = "mlc_name";
    const q = encodeURIComponent(`startswith(${nameField}, '${RUN}')`);
    const stray = await get(`${set}?$filter=${q}&$select=${nameField}`);
    for (const rec of stray.value ?? []) {
      const idKey = Object.keys(rec).find((k) => k.endsWith("id") && k !== "mlc_name");
      if (idKey) { await del(set, rec[idKey]); console.log(`swept ${set} ${rec[idKey]}`); }
    }
  }
}

async function main() {
  await sweepOrphans();

  // Persistent read-seed: a root table config + a rule bound to it, rich enough for every *_SELECT.
  const rootCfg = await ensure("mlc_tableconfigs", "mlc_name", `${SEED}RootConfig`, {
    mlc_tablelogicalname: "account", mlc_tableconfigtype: 1,
  });
  const ruleId = await ensure("mlc_rules", "mlc_name", `${SEED}Rule`, {
    mlc_tablelogicalname: "account",
    mlc_triggers: "1,4",
    // BIND_NAV.ruleRootTableConfig is PascalCase "mlc_RootTableConfig" (case-sensitive).
    "mlc_RootTableConfig@odata.bind": `/mlc_tableconfigs(${rootCfg})`,
  });
  // A group, a condition, and an action under the rule so GROUP/CONDITION/ACTION selects resolve.
  const groupId = await ensure("mlc_conditiongroups", "mlc_name", `${SEED}Group`, {
    mlc_logicaloperator: 1, mlc_isexecutioncondition: false,
    "mlc_rule@odata.bind": `/mlc_rules(${ruleId})`,
  });
  await ensure("mlc_ruleconditions", "mlc_name", `${SEED}Condition`, {
    mlc_conditiontype: 1, mlc_comparisoncolumn: "name",
    mlc_comparisonoperator: 1, mlc_comparisonvaluesource: 1, mlc_comparisonvalue: "Contoso",
    "mlc_conditiongroup@odata.bind": `/mlc_conditiongroups(${groupId})`,
    "mlc_tableconfig@odata.bind": `/mlc_tableconfigs(${rootCfg})`,
  });
  const actionId = await ensure("mlc_ruleactions", "mlc_name", `${SEED}Action`, {
    mlc_actiontype: 4, mlc_order: 1,
    "mlc_rule@odata.bind": `/mlc_rules(${ruleId})`,
  });
  // The action's "Fires when" tree (an action with no tree never fires): ALL of the rule's one outcome
  // (the group above) is true. A re-run completes a root left without its test.
  const roots = await get(
    `mlc_actionconditiongroups?$filter=${encodeURIComponent(`_mlc_ruleaction_value eq ${actionId} and _mlc_parentgroup_value eq null`)}&$select=mlc_actionconditiongroupid&$top=1`);
  let rootId = roots.value?.[0]?.mlc_actionconditiongroupid;
  if (!rootId) {
    rootId = await post("mlc_actionconditiongroups", {
      mlc_logicaloperator: 1, mlc_order: 1,
      "mlc_RuleAction@odata.bind": `/mlc_ruleactions(${actionId})`,
    });
    console.log(`[create] Fires when root for action ${actionId}`);
  }
  const tests = await get(
    `mlc_actionconditiontests?$filter=${encodeURIComponent(`_mlc_actionconditiongroup_value eq ${rootId}`)}&$select=_mlc_outcome_value`);
  if (!tests.value?.some((t) => t._mlc_outcome_value?.toLowerCase() === groupId.toLowerCase())) {
    await post("mlc_actionconditiontests", {
      mlc_expected: true, mlc_order: 1,
      "mlc_ActionConditionGroup@odata.bind": `/mlc_actionconditiongroups(${rootId})`,
      "mlc_Outcome@odata.bind": `/mlc_conditiongroups(${groupId})`,
    });
    console.log(`[create] Fires when test for action ${actionId}`);
  }

  console.log(`Seed ready. Rule ${ruleId} under prefix ${SEED}.`);
}
main().catch((e) => { console.error(e); process.exit(1); });
