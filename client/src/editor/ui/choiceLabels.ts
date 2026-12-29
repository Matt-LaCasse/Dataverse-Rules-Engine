import type { OptionMeta } from "../metadata";

// Friendly key → Dataverse global-choice logical name (docs/Schema.md §1).
export const SYSTEM_CHOICE = {
  logicalOperator: "mlc_logicaloperator",
  tableConfigType: "mlc_tableconfigtype",
  conditionType: "mlc_conditiontype",
  comparisonOperator: "mlc_comparisonoperator",
  severity: "mlc_severity",
  actionType: "mlc_actiontype",
  triggers: "mlc_triggers",
  channel: "mlc_channel",
  comparisonValueSource: "mlc_comparisonvaluesource",
} as const;

export const SYSTEM_CHOICE_NAMES: string[] = Object.values(SYSTEM_CHOICE);

export type ChoiceMaps = Record<string, Record<number, string>>;

export function buildChoiceMaps(
  entries: Array<{ name: string; options: OptionMeta[] }>,
): ChoiceMaps {
  const maps: ChoiceMaps = {};
  for (const { name, options } of entries) {
    const m: Record<number, string> = {};
    for (const o of options) m[o.value] = o.label;
    maps[name] = m;
  }
  return maps;
}

export function resolveChoiceLabel(
  maps: ChoiceMaps, choiceName: string, value: number | null, fallback: string,
): string {
  if (value == null) return fallback;
  return maps[choiceName]?.[value] ?? fallback;
}
