import { describe, it, expect } from "vitest";
import {
  mapRuleHeader, mapConditionRecord, mapActionRecord, mapTableConfig, mapLocalizedMessage,
} from "../../src/editor/load/mappers";
import { rawRule, rawCondition, rawAction, rawTableConfig } from "./fixtures";

describe("record mappers", () => {
  it("maps the rule header incl. new rule fields", () => {
    expect(mapRuleHeader(rawRule)).toEqual({
      id: "11111111-1111-1111-1111-111111111111",
      name: "Credit limit approver required",
      tableLogicalName: "account",
      statusCode: 1,
      publishedRevisionId: null,
      publishedVersion: 0,
      etag: null,
      triggers: [1, 4],
      channels: [],
      effectiveFrom: null,
      effectiveTo: null,
      evaluationContext: 1,
      evaluationTimeZone: null,
      onDemandScope: null,
      rootTableConfigId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      triggerColumns: ["sample_lineamount"],
    });
  });

  it("maps the rule's time zone", () => {
    expect(mapRuleHeader({ ...rawRule, mlc_evaluationtimezone: "Eastern Standard Time" }).evaluationTimeZone)
      .toBe("Eastern Standard Time");
  });

  it("maps the rule's on-demand scope", () => {
    expect(mapRuleHeader({ ...rawRule, mlc_ondemandscope: 2 }).onDemandScope).toBe(2);
    expect(mapRuleHeader(rawRule).onDemandScope).toBeNull();
  });

  it("defaults triggerColumns to [] when mlc_triggercolumns is blank/absent", () => {
    expect(mapRuleHeader({ ...rawRule, mlc_triggercolumns: null }).triggerColumns).toEqual([]);
    expect(mapRuleHeader({ ...rawRule, mlc_triggercolumns: "" }).triggerColumns).toEqual([]);
    const { mlc_triggercolumns, ...withoutField } = rawRule;
    expect(mapRuleHeader(withoutField).triggerColumns).toEqual([]);
  });

  it("maps a field-comparison condition incl. table-config lookup", () => {
    const c = mapConditionRecord(rawCondition);
    expect(c.id).toBe("cccccccc-cccc-cccc-cccc-cccccccccccc");
    expect(c.conditionType).toBe("FieldComparison");
    expect(c.comparisonColumn).toBe("creditlimit");
    expect(c.comparisonValue).toBe("10000");
    expect(c.tableConfigId).toBe("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    expect(c.comparisonOperator).toBe(5);
    expect(c.valueSource).toBe(1);
    expect(c.comparisonValueNodeId).toBeNull();
  });

  it("maps an Expression condition's expression field", () => {
    const c = mapConditionRecord({
      ...rawCondition, mlc_conditiontype: 4, mlc_comparisoncolumn: null,
      mlc_conditionexpression: "{root.quantity} * {root.price}",
    });
    expect(c.conditionType).toBe("Expression");
    expect(c.expression).toBe("{root.quantity} * {root.price}");
  });

  it("defaults expression to null when absent", () => {
    expect(mapConditionRecord(rawCondition).expression).toBeNull();
  });

  it("maps an action incl. enum label", () => {
    const a = mapActionRecord(rawAction);
    expect(a.id).toBe("dddddddd-dddd-dddd-dddd-dddddddddddd");
    expect(a.actionType).toBe("SetRequired");
    expect(a.order).toBe(1);
    expect(a.targetColumn).toBe("creditlimitapprovedby");
    expect(a.targetNodeId).toBeNull();
  });

  it("maps a table-config ref", () => {
    expect(mapTableConfig(rawTableConfig)).toEqual({
      id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      name: "Account (root)",
      tableLogicalName: "account",
      tableConfigType: "RootTable",
      parentTableConfigId: null,
      lookupColumnLogicalName: null,
      childLinkField: null,
      lookupTargetIdAttribute: null,
      etag: null,          // no @odata.etag on the fixture (see "child row versions" below)
    });
  });
});

describe("mapper extensions", () => {
  it("maps the rule ETag", () => {
    const h = mapRuleHeader({ ...rawRule, "@odata.etag": 'W/"123456"' });
    expect(h.etag).toBe('W/"123456"');
  });
  it("defaults etag to null when absent", () => {
    expect(mapRuleHeader(rawRule).etag).toBeNull();
  });
  it("maps the new action persisted fields", () => {
    const a = mapActionRecord({
      ...rawAction, mlc_valuebool: true, mlc_applyinversewhennotfired: false,
      mlc_severity: 3, mlc_isactive: true,
    });
    expect(a.value).toBe(true);
    expect(a.applyInverseWhenNotFired).toBe(false);
    expect(a.severity).toBe(3);
    expect(a.isActive).toBe(true);
  });

  it("maps mlc_applytoprevious", () => {
    expect(mapActionRecord({ ...rawAction, mlc_applytoprevious: true }).applyToPrevious).toBe(true);
    expect(mapActionRecord({ ...rawAction, mlc_applytoprevious: false }).applyToPrevious).toBe(false);
    expect(mapActionRecord({ ...rawAction, mlc_applytoprevious: null }).applyToPrevious).toBeNull();
  });
});

describe("localized messages", () => {
  it("maps a localized-message record", () => {
    expect(mapLocalizedMessage({
      mlc_localizedmessageid: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
      mlc_languagecode: 1036, mlc_message: "Bonjour",
    })).toEqual({ id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", languageCode: 1036, message: "Bonjour", etag: null });
  });

  it("maps localized messages expanded under an action", () => {
    const a = mapActionRecord(rawAction);
    expect(a.localizedMessages).toEqual([
      { id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", languageCode: 1036, message: "Bonjour", etag: null },
    ]);
  });
});

describe("mapTableConfig", () => {
  it("maps parent + lookup/child columns", () => {
    const tc = mapTableConfig({
      mlc_tableconfigid: "n1", mlc_name: "Customer (lookup)", mlc_tablelogicalname: "sample_customer",
      mlc_tableconfigtype: 2, _mlc_parenttable_value: "root1",
      mlc_lookupcolumnlogicalname: "sample_customerid", mlc_childlinkfield: null,
    });
    expect(tc.parentTableConfigId).toBe("root1");
    expect(tc.lookupColumnLogicalName).toBe("sample_customerid");
    expect(tc.childLinkField).toBeNull();
    expect(tc.tableConfigType).toBe("LookupTable");
  });
  it("root node has null parent/columns", () => {
    const tc = mapTableConfig({ mlc_tableconfigid: "r", mlc_name: "Order", mlc_tablelogicalname: "sample_order", mlc_tableconfigtype: 1 });
    expect(tc.parentTableConfigId).toBeNull();
    expect(tc.lookupColumnLogicalName).toBeNull();
  });
});

describe("mapRuleHeader", () => {
  it("maps the root table config id", () => {
    const r = mapRuleHeader({ mlc_ruleid: "rid", mlc_name: "R", mlc_tablelogicalname: "sample_order", _mlc_roottableconfig_value: "root1" });
    expect(r.rootTableConfigId).toBe("root1");
  });
});

describe("mapTableConfig — lookupTargetIdAttribute", () => {
  it("maps mlc_lookuptargetidattribute", () => {
    const tc = mapTableConfig({
      mlc_tableconfigid: "n1", mlc_name: "L1", mlc_tablelogicalname: "perf_lookup1",
      mlc_tableconfigtype: 2, mlc_lookupcolumnlogicalname: "perf_lookup1id",
      mlc_lookuptargetidattribute: "perf_lookup1id",
    });
    expect(tc.lookupTargetIdAttribute).toBe("perf_lookup1id");
  });
});
