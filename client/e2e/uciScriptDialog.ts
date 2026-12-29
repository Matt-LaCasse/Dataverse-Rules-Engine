import type { Frame, Locator, Page } from "@playwright/test";

const SCRIPT_LOAD_ERROR = /ReferenceError:\s*MLC is not defined/i;

type ScriptErrorHit = { frame: Frame; text: string };

export class ScriptLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScriptLoadError";
  }
}

export async function findScriptError(page: Page): Promise<ScriptErrorHit | null> {
  for (const frame of page.frames()) {
    const text = await frame.locator("body").innerText({ timeout: 250 }).catch(() => "");
    if (/Script Error/i.test(text) && SCRIPT_LOAD_ERROR.test(text)) return { frame, text };
  }
  return null;
}

export async function dismissScriptError(page: Page): Promise<boolean> {
  const hit = await findScriptError(page);
  if (!hit) return false;

  await hit.frame.getByRole("button", { name: "OK" }).click({ timeout: 5_000 });
  // eslint-disable-next-line no-console
  console.warn(
    "e2e: dismissed UCI script error 'MLC is not defined' while opening sample_order.",
  );
  return true;
}

function scriptErrorMessage(context: string): string {
  return `${context} raised the UCI script error 'MLC is not defined'. ` +
    "The sample_order form XML and web resource record may be present, but the form runtime " +
    "did not load mlc_/rulesengine/mlc_rulesengine.js into the handler frame.";
}

export async function waitForVisibleOrScriptError(
  page: Page,
  locator: Locator,
  context: string,
  opts: { timeoutMs?: number; dismissAndContinue?: boolean; maxDismissals?: number } = {},
): Promise<void> {
  const deadline = Date.now() + (opts.timeoutMs ?? 60_000);
  let dismissed = 0;

  for (;;) {
    if (await findScriptError(page)) {
      if (!opts.dismissAndContinue) throw new ScriptLoadError(scriptErrorMessage(context));
      dismissed += 1;
      if (dismissed > (opts.maxDismissals ?? 2)) {
        throw new ScriptLoadError(
          `${context} repeatedly raised the UCI script error 'MLC is not defined'. ` +
          "The form runtime did not recover after dismissing the dialog.",
        );
      }
      await dismissScriptError(page);
      await page.waitForTimeout(500);
      continue;
    }

    if (await locator.isVisible().catch(() => false)) return;

    if (Date.now() > deadline) {
      if (await findScriptError(page)) throw new ScriptLoadError(scriptErrorMessage(context));
      throw new Error(`${context} did not become visible within ${opts.timeoutMs ?? 60_000}ms.`);
    }
    await page.waitForTimeout(250);
  }
}

export async function waitForUciFormReady(
  page: Page,
  context: string,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await findScriptError(page)) throw new ScriptLoadError(scriptErrorMessage(context));
    const ready = await page.evaluate(
      () => !!(window as any).Xrm?.Page?.getControl && (window as any).Xrm.Page.ui?.getFormType?.() > 0,
    ).catch(() => false);
    if (ready) return;
    if (Date.now() > deadline) {
      if (await findScriptError(page)) throw new ScriptLoadError(scriptErrorMessage(context));
      throw new Error(`${context} form context did not become ready within ${timeoutMs}ms.`);
    }
    await page.waitForTimeout(250);
  }
}

export async function gotoUciFormWithScriptRetry(
  page: Page,
  url: string,
  context: string,
  opts: { attempts?: number; settleMs?: number } = {},
): Promise<void> {
  const attempts = opts.attempts ?? 2;
  let last: unknown;

  for (let i = 0; i < attempts; i++) {
    await page.goto(url, { waitUntil: "load" });
    try {
      await waitForUciFormReady(page, context);
      await page.waitForTimeout(opts.settleMs ?? 2500);
      if (await findScriptError(page)) throw new ScriptLoadError(scriptErrorMessage(context));
      return;
    } catch (e) {
      last = e;
      if (!(e instanceof ScriptLoadError) || i === attempts - 1) throw e;
      await dismissScriptError(page).catch(() => undefined);
      // eslint-disable-next-line no-console
      console.warn(`e2e: retrying ${context} after UCI loaded the form handler before its library.`);
    }
  }

  throw last instanceof Error ? last : new Error(String(last));
}
