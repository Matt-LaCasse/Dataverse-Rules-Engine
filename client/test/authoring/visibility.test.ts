import { describe, it, expect } from "vitest";
import { conditionVisibility } from "../../src/authoring/visibility";

// mlc_conditiontype: FieldComparison=1, RowCount=2, RegexMatch=3
// mlc_comparisonvaluesource: Literal=1, FieldReference=2
// mlc_actiontype: SetVisible=1, SetRequired=2, ShowMessage=3, Block=4, CreateRecord=5, UpdateRecord=6, DeleteRecord=7
// mlc_tableconfigtype: RootTable=1, LookupTable=2, ChildTable=3

describe("conditionVisibility", () => {
  it("FieldComparison(1) + Literal(1) shows comparison + value, hides ref + rowcount", () => {
    const v = conditionVisibility(1, 1);
    expect(v.sections).toEqual({ comparison: true, rowcount: false });
    expect(v.controls).toEqual({
      mlc_comparisoncolumn: true, mlc_comparisonoperator: true, mlc_comparisonvaluesource: true,
      mlc_comparisonvalue: true, mlc_comparisonvaluecolumn: false, mlc_comparisonvaluenode: false,
      mlc_minexpectedrows: false, mlc_maxexpectedrows: false, ConditionSearchCriteriaGrid: false,
    });
  });

  it("FieldComparison(1) + FieldReference(2) swaps value for ref column + node", () => {
    const v = conditionVisibility(1, 2);
    expect(v.controls.mlc_comparisonvalue).toBe(false);
    expect(v.controls.mlc_comparisonvaluecolumn).toBe(true);
    expect(v.controls.mlc_comparisonvaluenode).toBe(true);
  });

  it("RowCount(2) shows rowcount section + subgrid, hides comparison", () => {
    const v = conditionVisibility(2, null);
    expect(v.sections).toEqual({ comparison: false, rowcount: true });
    expect(v.controls.mlc_minexpectedrows).toBe(true);
    expect(v.controls.mlc_maxexpectedrows).toBe(true);
    expect(v.controls.ConditionSearchCriteriaGrid).toBe(true);
  });

  it("RegexMatch(3) shows the comparison column + the pattern value, hides operator/value-source", () => {
    const v = conditionVisibility(3, null);
    expect(v.sections).toEqual({ comparison: true, rowcount: false });
    expect(v.controls.mlc_comparisoncolumn).toBe(true);
    expect(v.controls.mlc_comparisonvalue).toBe(true); // the regex pattern
    expect(v.controls.mlc_comparisonoperator).toBe(false);
    expect(v.controls.mlc_comparisonvaluesource).toBe(false);
    expect(v.controls.mlc_comparisonvaluecolumn).toBe(false);
    expect(v.controls.mlc_comparisonvaluenode).toBe(false);
    expect(v.controls.ConditionSearchCriteriaGrid).toBe(false);
  });
});

import { actionVisibility, tableConfigVisibility } from "../../src/authoring/visibility";

describe("actionVisibility", () => {
  const keys = ["mlc_targetcolumn","mlc_valuebool","mlc_applyinversewhennotfired",
    "mlc_message","mlc_severity","mlc_targettable","mlc_targetnode","mlc_fieldmapping"];
  const shown = (v: { controls: Record<string, boolean> }) => keys.filter((k) => v.controls[k]);

  it("SetVisible(1) shows target column + bool + inverse", () => {
    expect(shown(actionVisibility(1)).sort())
      .toEqual(["mlc_applyinversewhennotfired","mlc_targetcolumn","mlc_valuebool"]);
  });
  it("SetRequired(2) shows target column + bool + inverse", () => {
    expect(shown(actionVisibility(2)).sort())
      .toEqual(["mlc_applyinversewhennotfired","mlc_targetcolumn","mlc_valuebool"]);
  });
  it("ShowMessage(3) shows message + severity", () => {
    expect(shown(actionVisibility(3)).sort()).toEqual(["mlc_message","mlc_severity"]);
  });
  it("Block(4) shows message + severity + target column", () => {
    expect(shown(actionVisibility(4)).sort()).toEqual(["mlc_message","mlc_severity","mlc_targetcolumn"]);
  });
  it("CreateRecord(5) shows target table + field mapping", () => {
    expect(shown(actionVisibility(5)).sort()).toEqual(["mlc_fieldmapping","mlc_targettable"]);
  });
  it("UpdateRecord(6) shows target node + field mapping", () => {
    expect(shown(actionVisibility(6)).sort()).toEqual(["mlc_fieldmapping","mlc_targetnode"]);
  });
  it("DeleteRecord(7) shows target node only", () => {
    expect(shown(actionVisibility(7)).sort()).toEqual(["mlc_targetnode"]);
  });
});

describe("tableConfigVisibility", () => {
  it("RootTable(1) hides all linkage", () => {
    const c = tableConfigVisibility(1).controls;
    expect(c).toEqual({ mlc_parenttable: false, mlc_lookupcolumnlogicalname: false,
      mlc_lookuptargetidattribute: false, mlc_childlinkfield: false });
  });
  it("LookupTable(2) shows parent + lookup column + target id attribute", () => {
    const c = tableConfigVisibility(2).controls;
    expect(c.mlc_parenttable).toBe(true);
    expect(c.mlc_lookupcolumnlogicalname).toBe(true);
    expect(c.mlc_lookuptargetidattribute).toBe(true);
    expect(c.mlc_childlinkfield).toBe(false);
  });
  it("ChildTable(3) shows parent + child link field", () => {
    const c = tableConfigVisibility(3).controls;
    expect(c.mlc_parenttable).toBe(true);
    expect(c.mlc_childlinkfield).toBe(true);
    expect(c.mlc_lookupcolumnlogicalname).toBe(false);
    expect(c.mlc_lookuptargetidattribute).toBe(false);
  });
  it("LookupTable(2) requires lookup column + target id attribute", () => {
    const r = tableConfigVisibility(2).required!;
    expect(r.mlc_lookupcolumnlogicalname).toBe(true);
    expect(r.mlc_lookuptargetidattribute).toBe(true);
  });
  it("non-LookupTable clears required for lookup fields", () => {
    for (const t of [1, 3]) {
      const r = tableConfigVisibility(t).required!;
      expect(r.mlc_lookupcolumnlogicalname).toBe(false);
      expect(r.mlc_lookuptargetidattribute).toBe(false);
    }
  });
});
