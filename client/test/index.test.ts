import { describe, it, expect, vi } from "vitest";

describe("entry point", () => {
  it("exposes MLC.RulesEngine.onLoad on the global", async () => {
    await import("../src/index");
    const ns = (globalThis as any).MLC;
    expect(ns).toBeDefined();
    expect(typeof ns.RulesEngine.onLoad).toBe("function");
  });

  it("registers under MLC and leaves an existing Ascentix global untouched", async () => {
    // A form can load the old library beside this one while its rules are being moved.
    const old = { RulesEngine: { onLoad: () => "old" } };
    (globalThis as any).Ascentix = old;
    vi.resetModules();
    await import("../src/index");
    expect((globalThis as any).Ascentix).toBe(old);
    expect(old.RulesEngine.onLoad()).toBe("old");
    expect(typeof (globalThis as any).MLC.RulesEngine.onLoad).toBe("function");
  });
});
