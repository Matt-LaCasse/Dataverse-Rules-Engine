import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "../..");
const page = readFileSync(resolve(root, "docs/guide/03-administering/10-moving-from-0-1-0-5.md"), "utf8").replace(/\r\n/g, "\n");
const script = readFileSync(resolve(root, "scripts/migrate/Migrate-FromAscentix.ps1"), "utf8").replace(/\r\n/g, "\n");

/** The numbered steps of "Move your rules", each with its whitespace collapsed. */
const steps = page.split("\n## Move your rules\n")[1].split("\n## ")[0]
  .split(/\n(?=\d+\. )/).filter((s) => /^\d+\. /.test(s)).map((s) => s.replace(/\s+/g, " "));

describe("the page on moving from v0.1.0.5", () => {
  it("puts every preparation before the step that moves the rules", () => {
    const phrases = [
      "Update the old solution to v0.1.0.5",
      "Install Rules Engine 0.2.0.0",
      "Assign the new roles",
      "Install and turn on the new scheduler",
      "Add the new form library",
      "Run the script",
      "Prepare your own code",
      "adding `-Apply`",
      "Remove the old form library",
      "Uninstall the old solution",
    ];
    expect(steps).toHaveLength(phrases.length);
    phrases.forEach((phrase, i) => expect(steps[i]).toContain(phrase));
  });

  it("gives the dry run without -Apply, and the move with both readiness switches", () => {
    expect(steps[5]).toContain("./Migrate-FromAscentix.ps1");
    expect(steps[5]).not.toContain("-Apply");
    expect(steps[7]).toContain("-Apply -FormsReady -SchedulerReady");
  });

  it("names only parameters the script has", () => {
    const declared = script.match(/\nparam\(([\s\S]*?)\n\)/)![1];
    const used = [...page.matchAll(/(?<=[\s`])-([A-Z][A-Za-z]+)/g)].map((m) => m[1]).filter((p) => p !== "Scope");
    expect(used).toContain("SkipFailed");
    for (const parameter of used) expect(declared).toContain(`$${parameter}`);
  });

  it("says what the reader must install and which rules can fire differently", () => {
    expect(page).toContain("Install-Module Az.Accounts");
    expect(page).toMatch(/nested groups can fire differently/);
  });

  it("says what to do for each item the script does not carry over", () => {
    const items = script.match(/Not carried over: ([\s\S]*?)\.\n\.PARAMETER/)![1].replace(/\s+/g, " ")
      .split(/, and |, | and /).map((item) => item.trim());
    expect(items).toHaveLength(11);
    const table = page.split("\n## What is not carried over\n")[1].split("\n## ")[0].toLowerCase();
    for (const item of items) expect(table).toContain(item);
  });
});
