import { describe, it, beforeAll, afterEach, afterAll, expect } from "vitest";
import { createDevApi, deleteDevRecord, updateDevRecord, runRules, applyRules } from "./devApi";
import { devOrg } from "./devOrg";
import { ENTITY_SET } from "../src/editor/load/odata";
import { ensureAccountSetConfig, authorRule, type AuthoredRule } from "./ruleBehavior/authoring";
import { createSubject, expectBlockedOnUpdate } from "./ruleBehavior/subjects";
import { sweepRuleBehaviorOrphans } from "./ruleBehavior/sweep";
import { configsVisible, eventually } from "./ruleBehavior/settle";
import { setBulkWrites, SWITCH_SETTLE_MS } from "./bulkWritesSwitch";
import { drainCleanups } from "./ruleBehavior/cleanups";

// Spec §1.1 on DEV: an account rule keeps its contacts and their follow-up tasks in step with credit hold.
const STAMP = Date.now();
const SUBJECT = `ZZ_RB_set_${STAMP} Credit hold follow-up`; // "like" matches as a substring in memory: no wildcards
let cfg: Awaited<ReturnType<typeof ensureAccountSetConfig>>;
let rule: AuthoredRule;
const cleanups: Array<() => Promise<void>> = [];
const api = createDevApi();

// Names carry the ZZ_RB_ prefix and this run's STAMP, like every other rule-behavior fixture, so
// sweepRuleBehaviorOrphans-style tooling (and a human in Advanced Find) can recognise leftovers —
// account/contact aren't in sweep.ts's own table list, so a crashed run's rows have to be
// findable by name alone.
// telephone1 is always non-empty: DEV has a live, user-owned published rule ("Account must have a
// phone number") that Blocks an account save when it's blank. It is not test data and is never
// changed — every account this suite creates or updates keeps a non-empty telephone1 instead.
const PHONE = "555-0100";

async function account(suffix: string): Promise<string> {
  const id = await createSubject("accounts", { name: `ZZ_RB_set_${STAMP}_${suffix}`, creditonhold: false, telephone1: PHONE });
  cleanups.push(() => deleteDevRecord("accounts", id));
  return id;
}
async function contact(accountId: string, suffix: string, active = true): Promise<string> {
  const id = await createSubject("contacts", { lastname: `ZZ_RB_set_${STAMP}_${suffix}`, donotbulkemail: false,
    "parentcustomerid_account@odata.bind": `/accounts(${accountId})` });
  if (!active) await updateDevRecord("contacts", id, { statecode: 1, statuscode: 2 });
  cleanups.push(() => deleteDevRecord("contacts", id));
  return id;
}
async function followUps(contactIds: string[]): Promise<any[]> {
  const filter = contactIds.map((c) => `_regardingobjectid_value eq ${c}`).join(" or ");
  return (await api.retrieveMultipleRecords("tasks", `?$select=activityid,subject,statecode,statuscode&$filter=(${filter})`)).entities;
}

// Enforcement settle (IMPORTANT 1): the publish transaction writes the step row, but the plugin
// pipeline cache that runs it propagates asynchronously across front-end nodes (the same race
// ruleBehaviorWrite.dev.test.ts's writeObservedOnCreate settles for Create). A fresh throwaway
// account+contact is toggled on -> off each retry so a genuinely dead rule still fails, at the
// cap, rather than the first real test racing the cache.
async function settleHoldOnObserved(): Promise<boolean> {
  const accId = await createSubject("accounts", { name: `ZZ_RB_set_${STAMP}_settle_${Date.now()}`, creditonhold: false, telephone1: PHONE });
  const contactId = await createSubject("contacts", { lastname: `ZZ_RB_set_${STAMP}_settle`, donotbulkemail: false,
    "parentcustomerid_account@odata.bind": `/accounts(${accId})` });
  try {
    await updateDevRecord("accounts", accId, { creditonhold: true });
    const row = await api.retrieveRecord("contacts", contactId, "?$select=donotbulkemail");
    return row.donotbulkemail === true;
  } finally {
    const tasks = await api.retrieveMultipleRecords("tasks", `?$select=activityid&$filter=_regardingobjectid_value eq ${contactId}`)
      .catch(() => ({ entities: [] as any[] }));
    for (const t of tasks.entities) await deleteDevRecord("tasks", t.activityid).catch(() => {});
    await deleteDevRecord("contacts", contactId).catch(() => {});
    await deleteDevRecord("accounts", accId).catch(() => {});
  }
}

beforeAll(async () => {
  await sweepRuleBehaviorOrphans();
  cfg = await ensureAccountSetConfig();
  rule = await authorRule({
    name: `ZZ_RB_set_${STAMP}`, rootNodeId: cfg.account, tableLogicalName: "account", triggers: "3,4",
    conditions: [{ nodeId: cfg.account, conditionType: 1, column: "creditonhold", operator: 1, valueSource: 1, literal: "true" }],
    actions: [
      { actionType: 6, fireOn: 1, order: 1, targetNodeId: cfg.contacts,
        fieldMapping: JSON.stringify([{ target: "donotbulkemail", source: "literal", value: true }]),
        rowFilter: { criteria: [{ fieldName: "statecode", operator: "eq", value: "0" }] } },
      { actionType: 5, fireOn: 1, order: 2, targetTable: "task", targetNodeId: cfg.contacts,
        fieldMapping: JSON.stringify([
          { target: "regardingobjectid", source: "row", column: "contactid" },
          { target: "subject", source: "template", template: `${SUBJECT} – {row.fullname}` }]),
        rowFilter: { criteria: [{ fieldName: "statecode", operator: "eq", value: "0" },
          { exists: { collectionNodeId: cfg.tasks, maxCount: 0, sub: [{ fieldName: "subject", operator: "like", value: SUBJECT }, { fieldName: "statecode", operator: "eq", value: "0" }] } }] } },
      { actionType: 8, fireOn: 2, order: 3, targetNodeId: cfg.tasks,
        rowFilter: { criteria: [{ fieldName: "subject", operator: "like", value: SUBJECT }, { fieldName: "statecode", operator: "eq", value: "0" }] } },
      { actionType: 7, fireOn: 2, order: 4, targetNodeId: cfg.tasks,
        rowFilter: { criteria: [{ fieldName: "subject", operator: "like", value: SUBJECT }, { fieldName: "statuscode", operator: "eq", value: "2" }] } },
    ],
    settleProbe: settleHoldOnObserved,
  });
}, 300_000);
afterEach(async () => { await drainCleanups(cleanups); });
afterAll(async () => { await drainCleanups(cleanups); await rule?.cleanup(); await cfg?.cleanup(); });

describe("set actions on DEV (spec §1.1)", () => {
  it("hold on: updates active contacts and creates one follow-up per active contact; saving again writes nothing", async () => {
    // Fresh account and contacts per attempt (settle.ts eventually).
    await eventually(async () => {
      const acc = await account("a");
      const ann = await contact(acc, "a_Ann");
      const bob = await contact(acc, "a_Bob");
      const cy = await contact(acc, "a_Cy", false);

      await updateDevRecord("accounts", acc, { creditonhold: true });

      const contacts = (await api.retrieveMultipleRecords("contacts", `?$select=contactid,donotbulkemail&$filter=_parentcustomerid_value eq ${acc}`)).entities;
      expect(contacts.find((c) => c.contactid === ann).donotbulkemail).toBe(true);
      expect(contacts.find((c) => c.contactid === bob).donotbulkemail).toBe(true);
      expect(contacts.find((c) => c.contactid === cy).donotbulkemail).toBe(false);
      expect((await followUps([ann, bob, cy])).length).toBe(2);

      const dry = await runRules("account", { recordId: acc, triggers: "OnUpdate" });
      expect(dry.changeSet).toEqual({ creates: 0, updates: 0, deletes: 0, unchanged: 2 });

      const applied = await applyRules(rule.ruleId, acc);
      expect(applied.writeCount).toBe(0);
      expect((await followUps([ann, bob, cy])).length).toBe(2);
    }, { label: "hold on" });
  });

  it("hold off: completes the started follow-up and deletes the one nobody started (merged delete)", async () => {
    // Fresh account and contacts per attempt (settle.ts eventually).
    await eventually(async () => {
      const acc = await account("b");
      const ann = await contact(acc, "b_Ann");
      const bob = await contact(acc, "b_Bob");
      await updateDevRecord("accounts", acc, { creditonhold: true });
      const [started, untouched] = await followUps([ann, bob]);
      await updateDevRecord("tasks", started.activityid, { statuscode: 3 }); // In Progress

      // IMPORTANT 4: prove the merge itself, not just its end state — updates go out before
      // deletes (§4.4), so "deactivate then delete" would land on the same end state even without
      // R6's merge rule. The dry run's ChangeSet is keyed by record, so it can only show ONE
      // outcome per row: `untouched` matches both the Deactivate's Rows filter (statecode eq 0) and
      // the Delete's Rows filter (statuscode eq 2), so with the merge it must report exactly one
      // update (`started`, deactivated) and one delete (`untouched`) — never two updates.
      const dryOff = await runRules("account", { recordId: acc, recordJson: JSON.stringify({ creditonhold: false }), triggers: "OnUpdate" });
      expect(dryOff.changeSet).toEqual({ creates: 0, updates: 1, deletes: 1, unchanged: 0 });

      await updateDevRecord("accounts", acc, { creditonhold: false });

      const after = await followUps([ann, bob]);
      expect(after.map((t) => t.activityid)).toEqual([started.activityid]);
      expect(after[0].statecode).toBe(1); // Completed (Deactivate, default status)
      // P15b: assert the untouched task's own fate — it matched both the Deactivate's Rows filter
      // and the Delete's Rows filter, and R6 says an update and a delete of the same record merge
      // into the delete, so the row itself must be gone.
      const stillThere = await api.retrieveMultipleRecords(
        "tasks", `?$select=activityid&$filter=activityid eq ${untouched.activityid}`,
      );
      expect(stillThere.entities.length).toBe(0);
    }, { label: "hold off" });
  });
});

describe("set actions: Block and merge (spec §4.3/§4.4)", () => {
  // Both cases below gate on account.telephone1 rather than creditonhold, so they don't overlap
  // with the beforeAll rule's own creditonhold-gated actions on the same account/contacts config.

  it("a fired Block alongside a set action writes nothing (spec success criterion 3)", async () => {
    const acc = await account("block");
    const ann = await contact(acc, "block_Ann");
    const marker = `ZZ_RB_set_${STAMP}_BLOCK_TRIGGER`;
    const r = await authorRule({
      name: `ZZ_RB_set_block_${STAMP}`, rootNodeId: cfg.account, tableLogicalName: "account", triggers: "4",
      conditions: [{ nodeId: cfg.account, conditionType: 1, column: "telephone1", operator: 1, valueSource: 1, literal: marker }],
      actions: [
        { actionType: 4, fireOn: 1, message: `ZZ_RB_set_${STAMP} blocked` },
        { actionType: 6, fireOn: 1, targetNodeId: cfg.contacts,
          fieldMapping: JSON.stringify([{ target: "donotbulkemail", source: "literal", value: true }]),
          rowFilter: { criteria: [{ fieldName: "statecode", operator: "eq", value: "0" }] } },
      ],
    });
    cleanups.push(r.cleanup);
    await expectBlockedOnUpdate("accounts", acc, { telephone1: marker }, `ZZ_RB_set_${STAMP} blocked`);
    const after = await api.retrieveRecord("contacts", ann, "?$select=donotbulkemail");
    expect(after.donotbulkemail).toBe(false);
  });

  it("two actions writing the same row merge into one update in the dry run's change set", async () => {
    const acc = await account("merge");
    await contact(acc, "merge_Ann");
    const marker = `ZZ_RB_set_${STAMP}_MERGE_TRIGGER`;
    const r = await authorRule({
      name: `ZZ_RB_set_merge_${STAMP}`, rootNodeId: cfg.account, tableLogicalName: "account", triggers: "3,4",
      conditions: [{ nodeId: cfg.account, conditionType: 1, column: "telephone1", operator: 1, valueSource: 1, literal: marker }],
      actions: [
        { actionType: 6, fireOn: 1, order: 1, targetNodeId: cfg.contacts,
          fieldMapping: JSON.stringify([{ target: "donotbulkemail", source: "literal", value: true }]),
          rowFilter: { criteria: [{ fieldName: "statecode", operator: "eq", value: "0" }] } },
        { actionType: 6, fireOn: 1, order: 2, targetNodeId: cfg.contacts,
          fieldMapping: JSON.stringify([{ target: "jobtitle", source: "literal", value: "ZZ_RB_merged" }]),
          rowFilter: { criteria: [{ fieldName: "statecode", operator: "eq", value: "0" }] } },
      ],
    });
    cleanups.push(r.cleanup);
    await eventually(async () => {
      const dry = await runRules("account", { recordId: acc, recordJson: JSON.stringify({ telephone1: marker }), triggers: "OnUpdate" });
      expect(dry.changeSet).toEqual({ creates: 0, updates: 1, deletes: 0, unchanged: 0 });
    }, { label: "merged change set" });
  });
});

describe("DEV probes (Task 11 unknowns)", () => {
  // sample_orderline, because the development environment has no bulk messages on task.
  it("probe: UpdateMultiple accepts a statecode change on sample_orderline", async () => {
    const ids: string[] = [];
    for (const n of [1, 2]) {
      const id = await createSubject("sample_orderlines", { sample_name: `ZZ_RB_set_${STAMP}_probe_${n}` });
      cleanups.push(() => deleteDevRecord("sample_orderlines", id));
      ids.push(id);
    }
    const org = devOrg("user");
    const r = await org.request("POST", "sample_orderlines/Microsoft.Dynamics.CRM.UpdateMultiple", {
      Targets: ids.map((id) => ({ "@odata.type": "Microsoft.Dynamics.CRM.sample_orderline", sample_orderlineid: id, statecode: 1, statuscode: 2 })),
    });
    const states = await Promise.all(ids.map((id) => api.retrieveRecord("sample_orderlines", id, "?$select=statecode")));
    console.log(`PROBE UpdateMultiple+statecode: status=${r.status} states=${states.map((s) => s.statecode).join(",")}`);
    expect(r.ok, r.text).toBe(true);
    expect(states.every((s) => s.statecode === 1)).toBe(true);
  });

  it("probe: sdkmessagefilter answers CreateMultiple/UpdateMultiple support for task, contact and sample_orderline", async () => {
    for (const [message, table] of [["CreateMultiple", "task"], ["UpdateMultiple", "task"], ["UpdateMultiple", "contact"],
      ["CreateMultiple", "sample_orderline"], ["UpdateMultiple", "sample_orderline"]]) {
      const rows = (await api.retrieveMultipleRecords("sdkmessagefilters",
        `?$select=sdkmessagefilterid&$filter=primaryobjecttypecode eq '${table}' and sdkmessageid/name eq '${message}'`)).entities;
      console.log(`PROBE ${message} ${table}: ${rows.length > 0 ? "supported" : "not supported"}`);
    }
  });

  // The engine sends bulk messages only while mlc_BulkWrites is on (it ships off): both probes need the
  // bulk path, so the switch is on for this block and restored after it.
  describe("bulk path (mlc_BulkWrites on)", () => {
    let restoreBulk: (() => Promise<void>) | undefined;
    beforeAll(async () => {
      restoreBulk = await setBulkWrites(true);
      await new Promise((r) => setTimeout(r, SWITCH_SETTLE_MS));
    }, SWITCH_SETTLE_MS + 60_000);
    afterAll(async () => { await restoreBulk?.(); });

    it("probe: an engine-issued bulk UpdateMultiple write doesn't re-trigger the written table's own OnUpdate rule", async () => {
      // CRITICAL precondition: ChangeSetDispatcher only attempts UpdateMultiple while mlc_BulkWrites is on
      // (it ships off), the batch has >= 2 writes AND the table supports the bulk message
      // (ChangeSetDispatcher.cs SendBatches / SdkMessageFilterBulkSupport). The switch is turned on for
      // this probe and restored in its finally. If contact doesn't support UpdateMultiple on this org, the
      // account rule's write falls back to single Updates and this probe would trivially pass
      // (or fail) without ever exercising the bulk path it exists to prove — fail loudly instead of
      // silently proving nothing.
      const supported = (await api.retrieveMultipleRecords("sdkmessagefilters",
        "?$select=sdkmessagefilterid&$filter=primaryobjecttypecode eq 'contact' and sdkmessageid/name eq 'UpdateMultiple'")).entities;
      if (supported.length === 0) {
        throw new Error(
          "probe precondition failed: UpdateMultiple is not registered for 'contact' on this org, so the " +
          "account rule's bulk write falls back to single Updates. This probe specifically proves the " +
          "engine-write tag survives the BULK UpdateMultiple path, and cannot do that here.",
        );
      }

      const tagStamp = `${STAMP}_tag`;
      const probeSubject = `${SUBJECT} tag probe`;
      const contactRootId = await api.createRecord(ENTITY_SET.tableConfig, {
        mlc_name: `ZZ_RB_TC_set_contactroot_${tagStamp}`, mlc_tablelogicalname: "contact", mlc_tableconfigtype: 1,
      });
      // The rule goes before its root (cleanups run last-in first-out), and both outlive this test's
      // finally, so a failed delete is retried by drainCleanups instead of dropped.
      let tagRule: AuthoredRule | undefined;
      cleanups.push(() => deleteDevRecord(ENTITY_SET.tableConfig, contactRootId));
      cleanups.push(async () => { await tagRule?.cleanup(); });
      // IMPORTANT 2: a freshly created mlc_tableconfig row is not immediately visible to the
      // engine's id-filtered RetrieveMultiple over that table (same lag ensureTableConfig-style
      // helpers settle for via awaitConfigsVisible) — publish below would validate/register against
      // a tree that doesn't see its own root yet.
      await configsVisible([contactRootId]);
      const settleContactId = await createSubject("contacts", { lastname: `ZZ_RB_set_${tagStamp}_settle`, donotbulkemail: false });
      try {
        tagRule = await authorRule({
          name: `ZZ_RB_set_tag_${tagStamp}`, rootNodeId: contactRootId, tableLogicalName: "contact", triggers: "4",
          conditions: [{ nodeId: contactRootId, conditionType: 1, column: "donotbulkemail", operator: 1, valueSource: 1, literal: "true" }],
          actions: [{ actionType: 5, fireOn: 1, targetTable: "task",
            fieldMapping: JSON.stringify([
              { target: "subject", source: "literal", value: probeSubject },
              { target: "regardingobjectid", source: "ref", node: contactRootId },
            ]) }],
          // Enforcement settle: toggle the throwaway contact directly until its own OnUpdate save
          // produces the probe task, so the bulk-write scenario below runs against a genuinely
          // live step rather than a false "no task" from the step cache not having caught up yet.
          settleProbe: async () => {
            await updateDevRecord("contacts", settleContactId, { donotbulkemail: true });
            const tasks = (await api.retrieveMultipleRecords("tasks",
              `?$select=activityid&$filter=_regardingobjectid_value eq ${settleContactId} and subject eq '${probeSubject}'`)).entities;
            if (tasks.length > 0) return true;
            await updateDevRecord("contacts", settleContactId, { donotbulkemail: false });
            return false;
          },
        });

        // CRITICAL: at least TWO active contacts. ChangeSetDispatcher.SendBatches only attempts
        // UpdateMultiple at writes.Count >= 2 (ChangeSetDispatcher.cs); with a single contact the
        // account rule's write goes as an ordinary single Update regardless of whether the tag
        // survives the bulk path, so the probe couldn't fail even if that propagation were broken.
        // Fresh account and contacts per attempt (settle.ts eventually).
        await eventually(async () => {
          const acc = await account("tag");
          const ann = await contact(acc, "tag_Ann");
          const bob = await contact(acc, "tag_Bob");
          await updateDevRecord("accounts", acc, { creditonhold: true }); // fires the account rule's bulk UpdateMultiple

          // Positive control: the bulk write actually happened, for both contacts.
          const afterBulk = (await api.retrieveMultipleRecords("contacts",
            `?$select=contactid,donotbulkemail&$filter=_parentcustomerid_value eq ${acc}`)).entities;
          for (const c of [ann, bob]) {
            const row = afterBulk.find((x) => x.contactid === c);
            expect(row?.donotbulkemail).toBe(true);
          }

          // The real assertion: neither contact's own OnUpdate rule fired as a side effect of the
          // bulk write that just touched it.
          for (const c of [ann, bob]) {
            const tasks = (await api.retrieveMultipleRecords("tasks",
              `?$select=activityid&$filter=_regardingobjectid_value eq ${c} and subject eq '${probeSubject}'`)).entities;
            console.log(`PROBE engine-tag propagation: tasks for contact ${c} after bulk UpdateMultiple = ${tasks.length}`);
            expect(tasks.length).toBe(0);
          }
        }, { label: "bulk write tag probe" });
      } finally {
        const leftoverTasks = await api.retrieveMultipleRecords(
          "tasks", `?$select=activityid&$filter=subject eq '${probeSubject}'`,
        ).catch(() => ({ entities: [] as any[] }));
        for (const t of leftoverTasks.entities) await deleteDevRecord("tasks", t.activityid).catch(() => {});
        await deleteDevRecord("contacts", settleContactId).catch(() => {});
      }
    }, 300_000); // IMPORTANT 3: explicit timeout — two settle rounds plus a polled bulk write and cleanup.

    it("probe: the engine's own CreateMultiple of order lines runs an order line OnCreate rule with a server action on every line", async () => {
      // A Create per row of >= 2 contacts goes out as ONE engine-issued CreateMultiple, with no ids.
      // When the created table has an engine rule with an OnCreate server action, that CreateMultiple
      // runs the engine on it; pairing its records with their Targets by id collided on Guid.Empty
      // and failed the account save. The line rule here writes each line's own name into its notes
      // (an in-place root Update), so both the save succeeding AND each line getting ITS OWN value
      // are checked.
      const supported = (await api.retrieveMultipleRecords("sdkmessagefilters",
        "?$select=sdkmessagefilterid&$filter=primaryobjecttypecode eq 'sample_orderline' and sdkmessageid/name eq 'CreateMultiple'")).entities;
      if (supported.length === 0) {
        throw new Error(
          "probe precondition failed: CreateMultiple is not registered for 'sample_orderline' on this org, so the " +
          "account rule's creates fall back to single Creates and this probe cannot reach the bulk path.",
        );
      }

      const marker = `ZZ_RB_set_${STAMP}_cm`; // every line and contact below carries it
      const lineRootId = await api.createRecord(ENTITY_SET.tableConfig, {
        mlc_name: `ZZ_RB_TC_set_lineroot_${STAMP}_cm`, mlc_tablelogicalname: "sample_orderline", mlc_tableconfigtype: 1,
      });
      const rules: AuthoredRule[] = [];
      cleanups.push(() => deleteDevRecord(ENTITY_SET.tableConfig, lineRootId)); // same order as the tag probe
      cleanups.push(async () => { for (const r of rules) await r.cleanup(); });
      await configsVisible([lineRootId]); // same lag as the tag probe's contact root
      const linesNamed = async (part: string) => (await api.retrieveMultipleRecords("sample_orderlines",
        `?$select=sample_orderlineid,sample_name,sample_notes&$filter=contains(sample_name,'${part}')`)).entities;
      // Puts an account with two active contacts on hold and returns the lines the account rule created.
      let attempt = 0;
      const holdLines = async () => {
        const suffix = `cm_engine${++attempt}_`;
        const acc = await account(suffix);
        for (const n of ["Ann", "Bob"]) {
          const id = await contact(acc, `${suffix}${n}`);
          cleanups.push(async () => { for (const t of await followUps([id])) await deleteDevRecord("tasks", t.activityid); });
        }
        await updateDevRecord("accounts", acc, { creditonhold: true }); // must not fail the save
        return linesNamed(`ZZ_RB_set_${STAMP}_${suffix}`);
      };
      try {
        rules.push(await authorRule({
          name: `ZZ_RB_set_line_${STAMP}`, rootNodeId: lineRootId, tableLogicalName: "sample_orderline", triggers: "1",
          conditions: [{ nodeId: lineRootId, conditionType: 1, column: "sample_name", operator: 7, valueSource: 1, literal: marker }],
          actions: [{ actionType: 6, fireOn: 1, targetNodeId: lineRootId,
            fieldMapping: JSON.stringify([{ target: "sample_notes", source: "root", column: "sample_name" }]) }],
          // Enforcement settle: a single line create until the engine stamps its notes.
          settleProbe: async () => {
            const id = await createSubject("sample_orderlines", { sample_name: `${marker}_settle_${Date.now()}` });
            const row = await api.retrieveRecord("sample_orderlines", id, "?$select=sample_name,sample_notes");
            return row.sample_notes === row.sample_name;
          },
        }));
        // One line per active contact, all in one batch.
        rules.push(await authorRule({
          name: `ZZ_RB_set_lines_${STAMP}`, rootNodeId: cfg.account, tableLogicalName: "account", triggers: "4",
          conditions: [{ nodeId: cfg.account, conditionType: 1, column: "creditonhold", operator: 1, valueSource: 1, literal: "true" }],
          actions: [{ actionType: 5, fireOn: 1, targetTable: "sample_orderline", targetNodeId: cfg.contacts,
            fieldMapping: JSON.stringify([{ target: "sample_name", source: "template", template: "{row.fullname}" }]),
            rowFilter: { criteria: [{ fieldName: "statecode", operator: "eq", value: "0" }] } }],
          settleProbe: async () => (await holdLines()).length > 0,
        }));

        // A user-issued CreateMultiple with no ids reaches the same path; each line gets its own name.
        const org = devOrg("user");
        // Polled (settle.ts eventually): fresh lines, account and contacts per attempt.
        await eventually(async () => {
          const bulk = await org.request("POST", "sample_orderlines/Microsoft.Dynamics.CRM.CreateMultiple", {
            Targets: [1, 2].map((n) => ({ "@odata.type": "Microsoft.Dynamics.CRM.sample_orderline", sample_name: `${marker}_user_${n}` })),
          });
          console.log(`PROBE user CreateMultiple of order lines without ids: status=${bulk.status}${bulk.ok ? "" : ` ${bulk.text}`}`);
          expect(bulk.ok, bulk.text).toBe(true);
          const userIds: string[] = bulk.json?.Ids ?? [];
          expect(userIds.length).toBe(2);
          for (const id of userIds) {
            const row = await api.retrieveRecord("sample_orderlines", id, "?$select=sample_name,sample_notes");
            expect(row.sample_notes).toBe(row.sample_name);
          }

          // The engine-issued CreateMultiple: the account rule creates one line per active contact.
          const created = await holdLines();
          console.log(`PROBE engine CreateMultiple of order lines under an OnCreate rule: ${created.length} line(s), ` +
            `notes ${created.map((l) => (l.sample_notes === l.sample_name ? "own" : JSON.stringify(l.sample_notes))).join(",")}`);
          expect(created.length).toBe(2);
          for (const l of created) expect(l.sample_notes).toBe(l.sample_name);
        }, { label: "CreateMultiple probe" });
      } finally {
        for (const l of await linesNamed(marker).catch(() => [] as any[])) await deleteDevRecord("sample_orderlines", l.sample_orderlineid).catch(() => {});
      }
    }, 300_000);
  });
});
