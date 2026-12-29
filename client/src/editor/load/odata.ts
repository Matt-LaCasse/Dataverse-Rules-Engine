// Centralized OData names. Relationship/navigation names follow docs/Schema.md §5;
// confirm against live metadata if a fetch 400s.
export const ENTITY = {
  rule: "mlc_rule",
  group: "mlc_conditiongroup",
  condition: "mlc_rulecondition",
  action: "mlc_ruleaction",
  tableConfig: "mlc_tableconfig",
  localizedMessage: "mlc_localizedmessage",
  nodeFilterGroup: "mlc_nodefiltergroup",
  nodeFilterCriterion: "mlc_nodefiltercriterion",
  actionConditionGroup: "mlc_actionconditiongroup",
  actionConditionTest: "mlc_actionconditiontest",
  // mlc_rulerun (docs/Schema.md §2.13): Xrm.WebApi's retrieveRecord / retrieveMultipleRecords /
  // createRecord all take the table's LOGICAL name, unlike ENTITY_SET below (the plural
  // collection name used for @odata.bind targets and raw Web API PATCH URLs).
  ruleRun: "mlc_rulerun",
  // mlc_ruleschedule / mlc_schedulerstatus (pipelines/Configure-RuleAuthoring.ps1): same
  // LOGICAL-name-for-Xrm.WebApi rule as every entry above.
  ruleSchedule: "mlc_ruleschedule",
  schedulerStatus: "mlc_schedulerstatus",
  // mlc_ruleset: groups rules for export/import (same LOGICAL-name-for-Xrm.WebApi rule).
  ruleSet: "mlc_ruleset",
} as const;

/** $select for mlc_ruleset rows (the Rule sets list and the hub's rule set data). */
export const RULESET_SELECT =
  "mlc_rulesetid,mlc_name,mlc_description,mlc_lastimportedfrom,mlc_lastimportedon,modifiedon,_modifiedby_value";

export const LOOKUP = {
  // mlc_rule.mlc_ruleset: the rule's set. Protected on the server: written on the stable rule row
  // (never a draft), with no working draft needed.
  ruleSetOfRule: "_mlc_ruleset_value",
  acgAction: "_mlc_ruleaction_value",
  acgParent: "_mlc_parentgroup_value",
  actGroup: "_mlc_actionconditiongroup_value",
  actOutcome: "_mlc_outcome_value",
  ruleOfGroup: "_mlc_rule_value",
  parentGroup: "_mlc_parentconditiongroup_value",
  ruleOfAction: "_mlc_rule_value",
  conditionTableConfig: "_mlc_tableconfig_value",
  comparisonValueNode: "_mlc_comparisonvaluenode_value",
  actionTargetNode: "_mlc_targetnode_value",
  parentTableOfConfig: "_mlc_parenttable_value",
  ruleOfTableConfig: "_mlc_roottableconfig_value",
  // mlc_nodefiltergroup / mlc_nodefiltercriterion (docs/Schema.md §2.7-2.8)
  filterGroupCondition: "_mlc_rulecondition_value",
  filterGroupTargetNode: "_mlc_tableconfignode_value",
  filterParentGroup: "_mlc_parentfiltergroup_value",
  filterGroupOfCriterion: "_mlc_filtergroup_value",
  filterCriterionValueNode: "_mlc_comparisonvaluenode_value",
  // Nestable EXISTS predicate (docs/Schema.md §2.7-2.8). Owning-criterion is on
  // the GROUP (the sub-filter's root); collection-node is on the CRITERION (Exists target).
  filterGroupOwningCriterion: "_mlc_owningcriterion_value",
  filterCriterionCollectionNode: "_mlc_collectionnode_value",
  // mlc_nodefiltergroup.mlc_ruleaction: a set action's Rows filter, on every group of its tree
  filterGroupAction: "_mlc_ruleaction_value",
  // mlc_rulerun.mlc_rule (docs/Schema.md §2.13): same Web API lookup-value field name as every
  // other "mlc_rule" attribute above, just on a different owning entity.
  ruleOfRun: "_mlc_rule_value",
  // mlc_ruleschedule.mlc_rule: same lowercase lookup-value field name pattern as above.
  ruleOfSchedule: "_mlc_rule_value",
  // A Fires when group's rule, through its action (every tree node carries mlc_ruleaction), so one
  // $filter reads a rule's whole tree. Round-tripped by bindNav.dev.test.ts.
  acgRule: "mlc_RuleAction/_mlc_rule_value",
} as const;

export const NAV = {
  ruleGroups: "mlc_rule_conditiongroup",
  groupConditions: "mlc_conditiongroup_condition",
  ruleActions: "mlc_rule_ruleaction",
  // action → localized messages; confirm nav name in live smoke if a fetch 400s
  actionLocalizedMessages: "mlc_ruleaction_localizedmessage",
  filterGroupCriteria: "mlc_nodefiltergroup_criterion",
  // Fires when group → its tests (relationship mlc_actionconditiongroup_actionconditiontest)
  actionConditionGroupTests: "mlc_actionconditiongroup_actionconditiontest",
} as const;

export const RULE_SELECT =
  "mlc_ruleid,mlc_name,mlc_tablelogicalname,statuscode,_mlc_publishedrevision_value,mlc_publishedversion,_mlc_draftof_value," +
  "mlc_triggers,mlc_channels,mlc_effectivefrom,mlc_effectiveto,mlc_evaluationcontext,mlc_evaluationtimezone,mlc_triggercolumns,mlc_ondemandscope," +
  LOOKUP.ruleOfTableConfig;
export const GROUP_SELECT =
  "mlc_conditiongroupid,mlc_name,mlc_logicaloperator,mlc_isexecutioncondition," +
  LOOKUP.parentGroup;
export const CONDITION_SELECT =
  "mlc_ruleconditionid,mlc_name,mlc_conditiontype,mlc_comparisoncolumn," +
  "mlc_comparisonoperator,mlc_comparisonvaluesource,mlc_comparisonvalue," +
  "mlc_comparisonvaluecolumn,mlc_minexpectedrows,mlc_maxexpectedrows,mlc_conditionexpression,mlc_expressionfilters," +
  LOOKUP.conditionTableConfig + "," + LOOKUP.comparisonValueNode;
export const ACTION_SELECT =
  "mlc_ruleactionid,mlc_name,mlc_order,mlc_actiontype," +
  "mlc_targetcolumn,mlc_targettable,mlc_message,mlc_fieldmapping," +
  "mlc_valuebool,mlc_applyinversewhennotfired,mlc_severity,mlc_isactive,mlc_applytoprevious," +
  LOOKUP.actionTargetNode;
export const ACG_SELECT =
  "mlc_actionconditiongroupid,mlc_logicaloperator,mlc_order," + LOOKUP.acgAction + "," + LOOKUP.acgParent;
export const ACT_SELECT =
  "mlc_actionconditiontestid,mlc_expected,mlc_order," + LOOKUP.actGroup + "," + LOOKUP.actOutcome;
export const TABLECONFIG_SELECT =
  "mlc_tableconfigid,mlc_name,mlc_tablelogicalname,mlc_tableconfigtype," +
  LOOKUP.parentTableOfConfig + ",mlc_lookupcolumnlogicalname,mlc_childlinkfield,mlc_lookuptargetidattribute";
export const LOCALIZEDMSG_SELECT =
  "mlc_localizedmessageid,mlc_languagecode,mlc_message";
export const NODEFILTERGROUP_SELECT =
  "mlc_nodefiltergroupid,mlc_logicaloperator," +
  LOOKUP.filterGroupCondition + "," + LOOKUP.filterGroupTargetNode + "," + LOOKUP.filterParentGroup + "," +
  LOOKUP.filterGroupOwningCriterion + "," + LOOKUP.filterGroupAction;
export const NODEFILTERCRITERION_SELECT =
  "mlc_nodefiltercriterionid,mlc_fieldname,mlc_operator,mlc_value," +
  "mlc_comparisonvaluesource,mlc_comparisonvaluecolumn," +
  "mlc_criteriontype,mlc_mincount,mlc_maxcount," +
  LOOKUP.filterCriterionValueNode + "," + LOOKUP.filterCriterionCollectionNode;

// Entity set (collection) names for $batch URLs and @odata.bind targets.
export const ENTITY_SET = {
  rule: "mlc_rules",
  group: "mlc_conditiongroups",
  condition: "mlc_ruleconditions",
  action: "mlc_ruleactions",
  tableConfig: "mlc_tableconfigs",
  localizedMessage: "mlc_localizedmessages",
  nodeFilterGroup: "mlc_nodefiltergroups",
  nodeFilterCriterion: "mlc_nodefiltercriterions",
  ruleRun: "mlc_ruleruns",
  ruleSchedule: "mlc_ruleschedules",
  schedulerStatus: "mlc_schedulerstatuses",
  ruleSet: "mlc_rulesets",
  actionConditionGroup: "mlc_actionconditiongroups",
  actionConditionTest: "mlc_actionconditiontests",
} as const;

// @odata.bind navigation-property names. The referencing-side navigation
// property is NOT the relationship schema name; it is the lookup attribute's
// navigation-property name (the SchemaName casing of the referencing attribute).
// Every entry round-tripped against DEV by client/test-dev/bindNav.dev.test.ts
// (npm run test:dev).
// NOTE: conditionValueNode + actionTargetNode are PascalCased, and @odata.bind is case-sensitive.
export const BIND_NAV = {
  // mlc_rule.mlc_ruleset: SchemaName mlc_RuleSet, so the nav property is PascalCased.
  ruleRuleSet: "mlc_RuleSet",
  groupRule: "mlc_rule",
  groupParent: "mlc_parentconditiongroup",
  conditionGroup: "mlc_conditiongroup",
  conditionTableConfig: "mlc_tableconfig",
  conditionValueNode: "mlc_ComparisonValueNode",
  actionRule: "mlc_rule",
  actionTargetNode: "mlc_TargetNode",
  localizedMessageAction: "mlc_RuleAction",
  tableConfigParent: "mlc_parenttable",
  ruleRootTableConfig: "mlc_RootTableConfig",
  // mlc_nodefiltergroup / mlc_nodefiltercriterion binds. The two owner/value-node lookups are
  // PascalCased (created with PascalCase SchemaNames). @odata.bind is case-sensitive; the four
  // pre-existing lookups are lowercase.
  filterGroupCondition: "mlc_RuleCondition",
  filterGroupConditionGroup: "mlc_conditiongroup",
  filterGroupTargetNode: "mlc_tableconfignode",
  filterGroupParent: "mlc_parentfiltergroup",
  filterCriterionGroup: "mlc_filtergroup",
  filterCriterionValueNode: "mlc_ComparisonValueNode",
  // Nestable EXISTS predicate binds: both lookups were created with LOWERCASE schema names,
  // so the nav property is lowercase (mlc_collectionnode / mlc_owningcriterion), like the four
  // lowercase lookups above.
  filterCriterionCollectionNode: "mlc_collectionnode",
  filterGroupOwningCriterion: "mlc_owningcriterion",
  // EnsureLookup SchemaName mlc_RuleAction ⇒ PascalCase nav, like localizedMessageAction
  filterGroupAction: "mlc_RuleAction",
  // mlc_rulerun.mlc_rule: provisioned by EnsureLookup with SchemaName "mlc_Rule"
  // (pipelines/Configure-RuleAuthoring.ps1) and no ReferencingEntityNavigationPropertyName
  // override, so the nav property is PascalCased, unlike the plain-lowercase mlc_rule lookups
  // on mlc_conditiongroup/mlc_ruleaction above. Round-tripped by bindNav.dev.test.ts.
  runRule: "mlc_Rule",
  // mlc_ruleschedule.mlc_rule: same EnsureLookup shape (SchemaName "mlc_Rule") as runRule above.
  scheduleRule: "mlc_Rule",
  // An action's "Fires when" tree (docs/Schema.md 2.18-2.19): EnsureLookup with PascalCase SchemaNames
  // (pipelines/Configure-RuleAuthoring.ps1), so these nav properties are PascalCased too.
  actionConditionGroupAction: "mlc_RuleAction",
  actionConditionGroupParent: "mlc_ParentGroup",
  actionConditionTestGroup: "mlc_ActionConditionGroup",
  actionConditionTestOutcome: "mlc_Outcome",
} as const;
