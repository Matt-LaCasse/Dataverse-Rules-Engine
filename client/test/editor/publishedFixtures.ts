export const publishedRuleId = "11111111-1111-1111-1111-111111111111";
export const publishedModelId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
export const publishedDefinition = JSON.stringify({ Format: 1, RuleId: publishedRuleId, Rows: [
  { Entity: "mlc_rule", Id: publishedRuleId, Attributes: [
    { Key: "mlc_name", Value: { Kind: "string", Value: "Frozen version" } },
    { Key: "mlc_tablelogicalname", Value: { Kind: "string", Value: "account" } },
    { Key: "statuscode", Value: { Kind: "option", Value: "753840000" } },
    { Key: "mlc_triggers", Value: { Kind: "options", Value: "2,3" } },
    { Key: "mlc_roottableconfig", Value: { Kind: "reference", Value: publishedModelId, Entity: "mlc_tableconfig" } },
    { Key: "mlc_effectiveto", Value: { Kind: "date", Value: "2026-09-30T23:59:42.1250000Z" } },
  ] },
  { Entity: "mlc_tableconfig", Id: publishedModelId, Attributes: [
    { Key: "mlc_name", Value: { Kind: "string", Value: "Frozen account model" } },
    { Key: "mlc_tablelogicalname", Value: { Kind: "string", Value: "account" } },
    { Key: "mlc_tableconfigtype", Value: { Kind: "option", Value: "1" } },
  ] },
] });
