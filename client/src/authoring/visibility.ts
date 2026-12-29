export type VisibilityMap = {
  controls: Record<string, boolean>;
  sections: Record<string, boolean>;
  required?: Record<string, boolean>;
};

// Subgrid control names are assigned by the form-provisioning scripts (build_forms.py)
// and MUST match exactly. Keep these two in sync.
export const GRID = {
  conditionSearchCriteria: "ConditionSearchCriteriaGrid",
} as const;

// mlc_conditiontype: FieldComparison=1, RowCount=2, RegexMatch=3
// mlc_comparisonvaluesource: Literal=1, FieldReference=2
// mlc_actiontype: SetVisible=1, SetRequired=2, ShowMessage=3, Block=4, CreateRecord=5, UpdateRecord=6, DeleteRecord=7
// mlc_tableconfigtype: RootTable=1, LookupTable=2, ChildTable=3

export function conditionVisibility(
  conditionType: number | null,
  valueSource: number | null,
): VisibilityMap {
  const isFieldCmp = conditionType === 1;
  const isRowCount = conditionType === 2;
  const isRegex = conditionType === 3; // regex: target column + pattern (mlc_comparisonvalue)
  const isRef = valueSource === 2;

  return {
    sections: {
      comparison: isFieldCmp || isRegex,
      rowcount: isRowCount,
    },
    controls: {
      mlc_comparisoncolumn: isFieldCmp || isRegex,
      mlc_comparisonoperator: isFieldCmp,
      mlc_comparisonvaluesource: isFieldCmp,
      // literal comparison value, or the regex pattern for RegexMatch
      mlc_comparisonvalue: (isFieldCmp && !isRef) || isRegex,
      mlc_comparisonvaluecolumn: isFieldCmp && isRef,
      mlc_comparisonvaluenode: isFieldCmp && isRef,
      mlc_minexpectedrows: isRowCount,
      mlc_maxexpectedrows: isRowCount,
      [GRID.conditionSearchCriteria]: isRowCount,
    },
  };
}

// mlc_actiontype: SetVisible=1, SetRequired=2, ShowMessage=3, Block=4, CreateRecord=5, UpdateRecord=6, DeleteRecord=7
export function actionVisibility(actionType: number | null): VisibilityMap {
  const isSet = actionType === 1 || actionType === 2;
  const isShow = actionType === 3;
  const isBlock = actionType === 4;
  const isCreate = actionType === 5;
  const isUpdate = actionType === 6;
  const isDelete = actionType === 7;
  return {
    sections: {},
    controls: {
      mlc_targetcolumn: isSet || isBlock,
      mlc_valuebool: isSet,
      mlc_applyinversewhennotfired: isSet,
      mlc_message: isShow || isBlock,
      mlc_severity: isShow || isBlock,
      mlc_targettable: isCreate,
      mlc_targetnode: isUpdate || isDelete,
      mlc_fieldmapping: isCreate || isUpdate,
    },
  };
}

// mlc_tableconfigtype: RootTable=1, LookupTable=2, ChildTable=3
export function tableConfigVisibility(configType: number | null): VisibilityMap {
  const isLookup = configType === 2;
  const isChild = configType === 3;
  return {
    sections: {},
    controls: {
      mlc_parenttable: isLookup || isChild,
      mlc_lookupcolumnlogicalname: isLookup,
      mlc_lookuptargetidattribute: isLookup,
      mlc_childlinkfield: isChild,
    },
    required: {
      mlc_lookupcolumnlogicalname: isLookup,
      mlc_lookuptargetidattribute: isLookup,
    },
  };
}
