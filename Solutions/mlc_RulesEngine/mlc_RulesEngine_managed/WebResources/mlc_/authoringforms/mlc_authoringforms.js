"use strict";
(() => {
  // src/xrm.ts
  function createXrmAdapter(formContext) {
    const attr = (n) => formContext.getAttribute(n) || null;
    const controlsFor = (n) => {
      const a = attr(n);
      if (!a) return [];
      return a.controls.get() || [];
    };
    return {
      getTableLogicalName: () => formContext.data.entity.getEntityName(),
      getRecordId: () => {
        const id = formContext.data.entity.getId();
        return id ? id.replace(/[{}]/g, "") : null;
      },
      hasAttribute: (n) => attr(n) !== null,
      getAttributeType: (n) => attr(n) ? attr(n).getAttributeType() : null,
      getValue: (n) => attr(n) ? attr(n).getValue() : null,
      controlExists: (n) => controlsFor(n).length > 0,
      getControlVisible: (n) => {
        const c = controlsFor(n)[0];
        return c ? c.getVisible() : true;
      },
      setControlVisible: (n, v) => controlsFor(n).forEach((c) => c.setVisible(v)),
      setSectionVisible: (section, visible) => {
        formContext.ui.tabs.forEach((tab) => {
          const s = tab.sections.get(section);
          if (s) s.setVisible(visible);
        });
      },
      getRequiredLevel: (n) => {
        const a = attr(n);
        return a ? a.getRequiredLevel() : "none";
      },
      setRequiredLevel: (n, level) => {
        const a = attr(n);
        if (a) a.setRequiredLevel(level);
      },
      // Inline notification on the control (addNotification, NOT setNotification). ERROR is
      // the only level the platform actually RENDERS inline, and an ERROR control notification
      // stops the save at the form's validation stage. So this call blocks: a field-targeted
      // ShowMessage or Block holds the save until its condition stops matching. RECOMMENDATION
      // neither blocks nor displays anything, so there is no useful second level to offer here
      // and hence no level parameter on the port. A FORM-level notification (setFormNotification
      // below) banners and does not block. See docs/Client-Form-Library.md §1: the action
      // table and "Any message on a FIELD stops the save". The server plugin remains the
      // authoritative enforcer for non-form writes.
      setControlNotification: (n, message, uid) => controlsFor(n).forEach((c) => c.addNotification({ messages: [message], notificationLevel: "ERROR", uniqueId: uid })),
      clearControlNotification: (n, uid) => controlsFor(n).forEach((c) => c.clearNotification(uid)),
      setFormNotification: (message, level, uid) => formContext.ui.setFormNotification(message, level, uid),
      clearFormNotification: (uid) => formContext.ui.clearFormNotification(uid),
      addOnChange: (n, handler) => {
        const a = attr(n);
        if (a) a.addOnChange(() => handler());
      }
    };
  }

  // src/authoring/visibility.ts
  var GRID = {
    conditionSearchCriteria: "ConditionSearchCriteriaGrid"
  };
  function conditionVisibility(conditionType, valueSource) {
    const isFieldCmp = conditionType === 1;
    const isRowCount = conditionType === 2;
    const isRegex = conditionType === 3;
    const isRef = valueSource === 2;
    return {
      sections: {
        comparison: isFieldCmp || isRegex,
        rowcount: isRowCount
      },
      controls: {
        mlc_comparisoncolumn: isFieldCmp || isRegex,
        mlc_comparisonoperator: isFieldCmp,
        mlc_comparisonvaluesource: isFieldCmp,
        // literal comparison value, or the regex pattern for RegexMatch
        mlc_comparisonvalue: isFieldCmp && !isRef || isRegex,
        mlc_comparisonvaluecolumn: isFieldCmp && isRef,
        mlc_comparisonvaluenode: isFieldCmp && isRef,
        mlc_minexpectedrows: isRowCount,
        mlc_maxexpectedrows: isRowCount,
        [GRID.conditionSearchCriteria]: isRowCount
      }
    };
  }
  function actionVisibility(actionType) {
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
        mlc_fieldmapping: isCreate || isUpdate
      }
    };
  }
  function tableConfigVisibility(configType) {
    const isLookup = configType === 2;
    const isChild = configType === 3;
    return {
      sections: {},
      controls: {
        mlc_parenttable: isLookup || isChild,
        mlc_lookupcolumnlogicalname: isLookup,
        mlc_lookuptargetidattribute: isLookup,
        mlc_childlinkfield: isChild
      },
      required: {
        mlc_lookupcolumnlogicalname: isLookup,
        mlc_lookuptargetidattribute: isLookup
      }
    };
  }

  // src/authoring/index.ts
  function applyMap(xrm, map) {
    const ctrl = map.controls;
    for (const name in ctrl)
      if (xrm.controlExists(name)) xrm.setControlVisible(name, ctrl[name]);
    const sect = map.sections;
    for (const section in sect) xrm.setSectionVisible(section, sect[section]);
    const req = map.required;
    if (req) {
      for (const name in req)
        if (xrm.hasAttribute(name)) xrm.setRequiredLevel(name, req[name] ? "required" : "none");
    }
  }
  var num = (v) => v == null ? null : Number(v);
  function registerCondition(xrm) {
    const recompute = () => applyMap(xrm, conditionVisibility(num(xrm.getValue("mlc_conditiontype")), num(xrm.getValue("mlc_comparisonvaluesource"))));
    xrm.addOnChange("mlc_conditiontype", recompute);
    xrm.addOnChange("mlc_comparisonvaluesource", recompute);
    recompute();
  }
  function registerAction(xrm) {
    const recompute = () => applyMap(xrm, actionVisibility(num(xrm.getValue("mlc_actiontype"))));
    xrm.addOnChange("mlc_actiontype", recompute);
    recompute();
  }
  function registerTableConfig(xrm) {
    const recompute = () => applyMap(xrm, tableConfigVisibility(num(xrm.getValue("mlc_tableconfigtype"))));
    xrm.addOnChange("mlc_tableconfigtype", recompute);
    recompute();
  }
  function onLoad(executionContext, register) {
    try {
      register(createXrmAdapter(executionContext.getFormContext()));
    } catch (e) {
      console.error("MLC Authoring: visibility wiring failed.", e);
    }
  }
  if (typeof window !== "undefined") {
    const ns = window.MLC = window.MLC || {};
    ns.Authoring = {
      onConditionLoad: (c) => onLoad(c, registerCondition),
      onActionLoad: (c) => onLoad(c, registerAction),
      onTableConfigLoad: (c) => onLoad(c, registerTableConfig)
    };
  }
})();
