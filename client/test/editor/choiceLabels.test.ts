import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  SYSTEM_CHOICE, SYSTEM_CHOICE_NAMES, buildChoiceMaps, resolveChoiceLabel,
} from "../../src/editor/ui/choiceLabels";

describe("choiceLabels", () => {
  it("lists every system choice name for prefetch", () => {
    expect(SYSTEM_CHOICE_NAMES).toContain("mlc_conditiontype");
    expect(SYSTEM_CHOICE_NAMES).toContain("mlc_comparisonoperator");
    expect(SYSTEM_CHOICE_NAMES.length).toBe(Object.keys(SYSTEM_CHOICE).length);
  });

  it("prefetches only choices the solution defines as global", () => {
    // A local choice (e.g. mlc_rule_mlc_evaluationcontext) has no GlobalOptionSetDefinitions
    // row, so prefetching it 404s on every editor load.
    const dir = fileURLToPath(new URL("../../../Solutions/mlc_RulesEngine/mlc_RulesEngine_unmanaged/OptionSets", import.meta.url));
    const globals = readdirSync(dir).map((f) => f.replace(/\.xml$/, ""));
    expect(SYSTEM_CHOICE_NAMES.filter((n) => !globals.includes(n))).toEqual([]);
  });

  it("builds value→label maps keyed by choice name", () => {
    const maps = buildChoiceMaps([
      { name: "mlc_conditiontype", options: [{ value: 1, label: "Field Comparison" }] },
    ]);
    expect(maps["mlc_conditiontype"][1]).toBe("Field Comparison");
  });

  it("resolves a localized label, else the fallback", () => {
    const maps = buildChoiceMaps([
      { name: "mlc_actiontype", options: [{ value: 3, label: "Show Message" }] },
    ]);
    expect(resolveChoiceLabel(maps, "mlc_actiontype", 3, "ShowMessage")).toBe("Show Message");
    expect(resolveChoiceLabel(maps, "mlc_actiontype", 9, "Mystery")).toBe("Mystery");
    expect(resolveChoiceLabel(maps, "mlc_missing", 1, "Fallback")).toBe("Fallback");
    expect(resolveChoiceLabel(maps, "mlc_actiontype", null, "None")).toBe("None");
  });
});
