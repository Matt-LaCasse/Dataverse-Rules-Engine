import { describe, it, expect, vi } from "vitest";
import { createMockXrm } from "../mockXrm";
import { GRID } from "../../src/authoring/visibility";
import { applyMap, registerCondition, registerAction, registerTableConfig } from "../../src/authoring/index";

// mlc_conditiontype: FieldComparison=1, RowCount=2, RegexMatch=3
// mlc_comparisonvaluesource: Literal=1, FieldReference=2
// mlc_actiontype: SetVisible=1, SetRequired=2, ShowMessage=3, Block=4, CreateRecord=5
// mlc_tableconfigtype: RootTable=1, LookupTable=2, ChildTable=3

describe("applyMap", () => {
  it("applies controls + sections through the adapter", () => {
    const xrm = createMockXrm({ tableLogicalName: "mlc_rulecondition", recordId: null,
      sections: ["comparison", "rowcount"],
      attributes: { mlc_minexpectedrows: { type: "integer", value: null, control: true } } });
    applyMap(xrm, { controls: { mlc_minexpectedrows: false }, sections: { rowcount: false } });
    expect(xrm.getControlVisible("mlc_minexpectedrows")).toBe(false);
    expect(xrm.sectionVisibility().rowcount).toBe(false);
  });
});

describe("registerCondition", () => {
  it("applies on load and re-applies on driving-field change", () => {
    const xrm = createMockXrm({ tableLogicalName: "mlc_rulecondition", recordId: null,
      sections: ["comparison", "rowcount"],
      attributes: {
        mlc_conditiontype: { type: "optionset", value: 2, control: true },          // RowCount=2
        mlc_comparisonvaluesource: { type: "optionset", value: 1, control: true },  // Literal=1
        mlc_minexpectedrows: { type: "integer", value: null, control: true },
        mlc_comparisoncolumn: { type: "string", value: null, control: true },
      } });
    registerCondition(xrm);
    expect(xrm.getControlVisible("mlc_minexpectedrows")).toBe(true);   // RowCount on load
    (xrm as any).__setValue("mlc_conditiontype", 1);                   // FieldComparison=1
    xrm.fireOnChange("mlc_conditiontype");
    expect(xrm.getControlVisible("mlc_minexpectedrows")).toBe(false);  // recomputed
    expect(xrm.getControlVisible("mlc_comparisoncolumn")).toBe(true);
  });

  // Contract-locking test: numeric getValue() drives visibility correctly end-to-end.
  // This ensures the regression (string label comparison) cannot silently re-appear.
  it("numeric optionset value drives correct visibility (contract lock)", () => {
    const xrm = createMockXrm({ tableLogicalName: "mlc_rulecondition", recordId: null,
      sections: ["comparison", "rowcount"],
      attributes: {
        mlc_conditiontype: { type: "optionset", value: 1, control: true },          // FieldComparison=1
        mlc_comparisonvaluesource: { type: "optionset", value: 2, control: true },  // FieldReference=2
        mlc_comparisoncolumn: { type: "string", value: null, control: true },
        mlc_comparisonoperator: { type: "optionset", value: null, control: true },
        mlc_comparisonvalue: { type: "string", value: null, control: true },
        mlc_comparisonvaluecolumn: { type: "string", value: null, control: true },
        mlc_comparisonvaluenode: { type: "string", value: null, control: true },
        mlc_minexpectedrows: { type: "integer", value: null, control: true },
        mlc_maxexpectedrows: { type: "integer", value: null, control: true },
      } });
    registerCondition(xrm);
    // FieldComparison+FieldReference: comparison section visible, ref controls visible
    expect(xrm.sectionVisibility().comparison).toBe(true);
    expect(xrm.sectionVisibility().rowcount).toBe(false);
    expect(xrm.getControlVisible("mlc_comparisoncolumn")).toBe(true);
    expect(xrm.getControlVisible("mlc_comparisonvalue")).toBe(false);     // ref overrides
    expect(xrm.getControlVisible("mlc_comparisonvaluecolumn")).toBe(true);
    expect(xrm.getControlVisible("mlc_comparisonvaluenode")).toBe(true);
    expect(xrm.getControlVisible("mlc_minexpectedrows")).toBe(false);
  });
});

describe("registerAction", () => {
  it("applies on load and recomputes on actiontype change", () => {
    const xrm = createMockXrm({ tableLogicalName: "mlc_ruleaction", recordId: null, sections: [],
      attributes: {
        mlc_actiontype: { type: "optionset", value: 3, control: true },  // ShowMessage=3
        mlc_message: { type: "string", value: null, control: true },
        mlc_targettable: { type: "lookup", value: null, control: true },
      } });
    registerAction(xrm);
    expect(xrm.getControlVisible("mlc_message")).toBe(true);       // ShowMessage
    expect(xrm.getControlVisible("mlc_targettable")).toBe(false);
    (xrm as any).__setValue("mlc_actiontype", 5);                  // CreateRecord=5
    xrm.fireOnChange("mlc_actiontype");
    expect(xrm.getControlVisible("mlc_targettable")).toBe(true);   // recomputed
    expect(xrm.getControlVisible("mlc_message")).toBe(false);
  });
});

describe("registerTableConfig", () => {
  it("applies on load and recomputes on tableconfigtype change", () => {
    const xrm = createMockXrm({ tableLogicalName: "mlc_tableconfig", recordId: null, sections: [],
      attributes: {
        mlc_tableconfigtype: { type: "optionset", value: 2, control: true },  // LookupTable=2
        mlc_lookupcolumnlogicalname: { type: "string", value: null, control: true },
        mlc_childlinkfield: { type: "string", value: null, control: true },
      } });
    registerTableConfig(xrm);
    expect(xrm.getControlVisible("mlc_lookupcolumnlogicalname")).toBe(true);  // LookupTable
    expect(xrm.getControlVisible("mlc_childlinkfield")).toBe(false);
    (xrm as any).__setValue("mlc_tableconfigtype", 3);                        // ChildTable=3
    xrm.fireOnChange("mlc_tableconfigtype");
    expect(xrm.getControlVisible("mlc_childlinkfield")).toBe(true);  // recomputed
    expect(xrm.getControlVisible("mlc_lookupcolumnlogicalname")).toBe(false);
  });
});

// A subgrid is a control with NO attribute. Gating control writes on hasAttribute made
// the RowCount search-criteria grid a permanent no-op on the real form (it showed for
// every condition type). Visibility must be gated on controlExists; required level,
// which is meaningless without an attribute, stays gated on hasAttribute.
describe("attribute-less controls (subgrids)", () => {
  const conditionForm = (conditionType: number) =>
    createMockXrm({ tableLogicalName: "mlc_rulecondition", recordId: null,
      sections: ["comparison", "rowcount"],
      controlsWithoutAttributes: [GRID.conditionSearchCriteria],
      attributes: {
        mlc_conditiontype: { type: "optionset", value: conditionType, control: true },
        mlc_comparisonvaluesource: { type: "optionset", value: 1, control: true },
        mlc_minexpectedrows: { type: "integer", value: null, control: true },
        mlc_comparisoncolumn: { type: "string", value: null, control: true },
      } });

  it("the mock reports a subgrid as a control with no attribute", () => {
    const xrm = conditionForm(2);
    expect(xrm.controlExists(GRID.conditionSearchCriteria)).toBe(true);
    expect(xrm.hasAttribute(GRID.conditionSearchCriteria)).toBe(false);
  });

  it("RowCount(2) shows the search-criteria subgrid", () => {
    const xrm = conditionForm(2);
    registerCondition(xrm);
    expect(xrm.getControlVisible(GRID.conditionSearchCriteria)).toBe(true);
  });

  it("FieldComparison(1) hides the search-criteria subgrid", () => {
    const xrm = conditionForm(1);
    registerCondition(xrm);
    expect(xrm.getControlVisible(GRID.conditionSearchCriteria)).toBe(false);
  });

  it("RegexMatch(3) hides the subgrid, and a change back to RowCount re-shows it", () => {
    const xrm = conditionForm(3);
    registerCondition(xrm);
    expect(xrm.getControlVisible(GRID.conditionSearchCriteria)).toBe(false);
    (xrm as any).__setValue("mlc_conditiontype", 2);   // RowCount=2
    xrm.fireOnChange("mlc_conditiontype");
    expect(xrm.getControlVisible(GRID.conditionSearchCriteria)).toBe(true);
  });

  it("never writes a required level for a control that has no attribute", () => {
    const xrm = createMockXrm({ tableLogicalName: "mlc_rulecondition", recordId: null,
      sections: [], controlsWithoutAttributes: [GRID.conditionSearchCriteria],
      attributes: { mlc_minexpectedrows: { type: "integer", value: null, control: true } } });
    const spy = vi.spyOn(xrm, "setRequiredLevel");
    applyMap(xrm, {
      controls: { [GRID.conditionSearchCriteria]: true },
      sections: {},
      required: { [GRID.conditionSearchCriteria]: true, mlc_minexpectedrows: true },
    });
    // the real attribute is set; the subgrid is skipped entirely
    expect(spy.mock.calls).toEqual([["mlc_minexpectedrows", "required"]]);
    expect(xrm.getRequiredLevel("mlc_minexpectedrows")).toBe("required");
    // ...while its visibility still gets applied
    expect(xrm.getControlVisible(GRID.conditionSearchCriteria)).toBe(true);
  });
});
