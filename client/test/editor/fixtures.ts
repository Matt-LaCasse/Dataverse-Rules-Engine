// Raw OData shapes (lookups as _x_value, choices as numbers) mirroring a
// Web API response. GUIDs are illustrative.
export const rawRule = {
  mlc_ruleid: "11111111-1111-1111-1111-111111111111",
  mlc_name: "Credit limit approver required",
  mlc_tablelogicalname: "account",
  statuscode: 1,
  mlc_triggers: "1,4",
  mlc_channels: null,
  mlc_effectivefrom: null,
  mlc_effectiveto: null,
  mlc_evaluationcontext: 1,
  mlc_triggercolumns: '["sample_lineamount"]',
  _mlc_roottableconfig_value: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
};

export const rawTableConfig = {
  mlc_tableconfigid: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  mlc_name: "Account (root)",
  mlc_tablelogicalname: "account",
  mlc_tableconfigtype: 1,
};

export const rawCondition = {
  mlc_ruleconditionid: "cccccccc-cccc-cccc-cccc-cccccccccccc",
  mlc_name: "creditlimit > 10000",
  mlc_conditiontype: 1,
  mlc_comparisoncolumn: "creditlimit",
  mlc_comparisonoperator: 5,
  mlc_comparisonvaluesource: 1,
  mlc_comparisonvalue: "10000",
  mlc_comparisonvaluecolumn: null,
  mlc_minexpectedrows: null,
  mlc_maxexpectedrows: null,
  mlc_conditionexpression: null,
  _mlc_tableconfig_value: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  _mlc_comparisonvaluenode_value: null,
};

export const rawAction = {
  mlc_ruleactionid: "dddddddd-dddd-dddd-dddd-dddddddddddd",
  mlc_name: "Require approver",
  mlc_order: 1,
  mlc_actiontype: 2,
  mlc_targetcolumn: "creditlimitapprovedby",
  mlc_targettable: null,
  mlc_message: null,
  mlc_fieldmapping: null,
  _mlc_targetnode_value: null,
  mlc_ruleaction_localizedmessage: [
    { mlc_localizedmessageid: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", mlc_languagecode: 1036, mlc_message: "Bonjour" },
  ],
};

// Flat group list: one execution group, one validation group, one nested subgroup.
export const rawGroups = [
  {
    mlc_conditiongroupid: "g1",
    mlc_name: "Exec",
    mlc_logicaloperator: 1,
    mlc_isexecutioncondition: true,
    _mlc_parentconditiongroup_value: null,
    mlc_conditiongroup_condition: [],
  },
  {
    mlc_conditiongroupid: "g2",
    mlc_name: "Validation root",
    mlc_logicaloperator: 1,
    mlc_isexecutioncondition: false,
    _mlc_parentconditiongroup_value: null,
    mlc_conditiongroup_condition: [rawCondition],
  },
  {
    mlc_conditiongroupid: "g3",
    mlc_name: "Validation sub (OR)",
    mlc_logicaloperator: 2,
    mlc_isexecutioncondition: false,
    _mlc_parentconditiongroup_value: "g2",
    mlc_conditiongroup_condition: [],
  },
];
