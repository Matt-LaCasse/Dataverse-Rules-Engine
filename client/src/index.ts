import { onLoad } from "./engine";

// Expose the form-registered entry point under a stable global namespace.
// The form's OnLoad handler references `MLC.RulesEngine.onLoad`.
const g = globalThis as unknown as { MLC?: { RulesEngine?: { onLoad: typeof onLoad } } };
g.MLC = g.MLC || {};
g.MLC.RulesEngine = { onLoad };

export { onLoad };
