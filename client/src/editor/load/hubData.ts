import type { WebApiPort } from "../webapi";
import { ENTITY, LOOKUP, RULESET_SELECT } from "./odata";
import { parseMultiSelect } from "../model/enums";
import { loadPublishedGraph } from "./publishedGraph";
import { scheduleSummary } from "../schedule/scheduleModel";
import { formatError } from "../ui/errors";

const FV = "@OData.Community.Display.V1.FormattedValue";

export interface RuleListItem {
  id: string; name: string; tableLogicalName: string; statusCode: number | null;
  triggers: number[]; actionCount: number;
  rootConfigId: string | null; rootConfigName: string | null;
  rootConfigReadOnly?: boolean;
  /** mlc_ondemandscope: which records an On demand run processes; null/absent defaults
   *  to 1 ("a record it's given") — see model/enums.ts's ON_DEMAND_SCOPE_OPTIONS. */
  onDemandScope?: number | null;
  /** _mlc_publishedrevision_value: set once the rule has ever been published, and kept
   *  after a later unpublish, so the Runs button still shows the rule's run history
   *  (its runs outlive an unpublish). */
  publishedRevisionId?: string | null;
  modifiedOn: string | null; modifiedBy: string | null;
  /** _mlc_ruleset_value and its name: the set the rule belongs to, null when it has none. */
  ruleSetId?: string | null;
  ruleSetName?: string | null;
  /** Whether the rule has an On (mlc_on = true) mlc_ruleschedule row (Task 6 hub indicator).
   *  Optional so pre-Task-6 fixtures keep compiling without the field. */
  scheduled?: boolean;
  /** A short summary of that schedule ("Daily at 02:00"), present iff `scheduled`. */
  scheduleSummary?: string;
}
export interface ConfigListItem {
  id: string; name: string; rootTableLogicalName: string;
  nodeCount: number; usedByCount: number;
  modifiedOn: string | null; modifiedBy: string | null;
}
export interface RuleSetItem {
  id: string; name: string; description: string | null;
  lastImportedFrom: string | null; lastImportedOn: string | null;
  modifiedOn: string | null; modifiedBy: string | null;
}
export interface HubData {
  rules: RuleListItem[]; configs: ConfigListItem[]; ruleSets: RuleSetItem[]; truncated: boolean;
  /** The rule set query failed: ruleSets is then empty because it is unknown, not because there are none. */
  ruleSetsFailed?: boolean;
  /** Why it failed, when ruleSetsFailed. */
  ruleSetsError?: string;
}

function toRuleSetItem(e: any): RuleSetItem {
  return {
    id: String(e.mlc_rulesetid), name: String(e.mlc_name ?? ""), description: e.mlc_description ?? null,
    lastImportedFrom: e.mlc_lastimportedfrom ?? null, lastImportedOn: e.mlc_lastimportedon ?? null,
    modifiedOn: e.modifiedon ?? null, modifiedBy: e["_modifiedby_value" + FV] ?? null,
  };
}
const byRuleSetName = (a: RuleSetItem, b: RuleSetItem) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/** All rule sets, sorted by name (case-insensitive), following nextLink. */
export async function loadRuleSets(api: WebApiPort): Promise<RuleSetItem[]> {
  const r = await retrieveAll(api, ENTITY.ruleSet, `?$select=${RULESET_SELECT}`);
  return r.entities.map(toRuleSetItem).sort(byRuleSetName);
}

// Xrm.WebApi returns at most one page (5000 rows) per call and signals more via nextLink,
// which must never be silently dropped. Follow it to exhaustion, with a hard
// page ceiling as a runaway guard: past it we stop and SAY so (truncated flag → warning
// Callout) instead of quietly rendering a partial list.
export const MAX_PAGES = 50;

export async function retrieveAll(
  api: WebApiPort, entity: string, options: string,
): Promise<{ entities: any[]; truncated: boolean }> {
  const entities: any[] = [];
  let opts = options;
  for (let pages = 0; pages < MAX_PAGES; pages++) {
    const r = (await api.retrieveMultipleRecords(entity, opts)) as { entities: any[]; nextLink?: string };
    entities.push(...r.entities);
    if (!r.nextLink) return { entities, truncated: false };
    // Xrm.WebApi accepts the returned nextLink as the options argument for the next page.
    opts = r.nextLink;
  }
  return { entities, truncated: true };
}

export function countByRule(actionRows: any[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of actionRows) {
    const id = r[LOOKUP.ruleOfAction];
    if (!id) continue;
    m.set(id, (m.get(id) ?? 0) + 1);
  }
  return m;
}

export function subtreeSize(parentToChildren: Map<string, string[]>, rootId: string): number {
  let count = 0;
  const seen = new Set<string>();
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    count += 1;
    for (const c of parentToChildren.get(id) ?? []) stack.push(c);
  }
  return count;
}

export function groupUsedBy(rules: { rootConfigId: string | null }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rules) {
    if (!r.rootConfigId) continue;
    m.set(r.rootConfigId, (m.get(r.rootConfigId) ?? 0) + 1);
  }
  return m;
}

// Four bulk queries, each followed to the last page; all counts derived client-side.
// Revisions per query: their ids go in the URL, and a definition can be large.
const REVISIONS_PER_QUERY = 25;

/** Each published revision's definition (mlc_definition JSON), by revision id, in a few bulk
 *  queries rather than one mlc_ReadPublishedRule per rule. */
async function loadRevisionDefinitions(api: WebApiPort, revisionIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < revisionIds.length; i += REVISIONS_PER_QUERY) {
    const ids = revisionIds.slice(i, i + REVISIONS_PER_QUERY).map((id) => `'${id}'`).join(",");
    const r = await retrieveAll(api, "mlc_rulerevision",
      `?$select=mlc_rulerevisionid,mlc_definition&$filter=Microsoft.Dynamics.CRM.In(PropertyName='mlc_rulerevisionid',PropertyValues=[${ids}])`);
    for (const e of r.entities) if (e.mlc_definition) out.set(String(e.mlc_rulerevisionid).toLowerCase(), e.mlc_definition);
  }
  return out;
}

export async function loadHubData(api: WebApiPort): Promise<HubData> {
  const [ruleResp, actionResp, nodeResp, scheduleResp, ruleSetResp] = await Promise.all([
    retrieveAll(api, ENTITY.rule,
      `?$select=mlc_ruleid,mlc_name,mlc_tablelogicalname,statuscode,mlc_triggers,mlc_ondemandscope,_mlc_publishedrevision_value,${LOOKUP.ruleOfTableConfig},${LOOKUP.ruleSetOfRule},modifiedon,_modifiedby_value&$filter=_mlc_draftof_value eq null&$orderby=modifiedon desc`),
    retrieveAll(api, ENTITY.action, `?$select=${LOOKUP.ruleOfAction}`),
    retrieveAll(api, ENTITY.tableConfig,
      `?$select=mlc_tableconfigid,mlc_name,mlc_tablelogicalname,mlc_tableconfigtype,${LOOKUP.parentTableOfConfig},modifiedon,_modifiedby_value&$filter=mlc_isprivate ne true&$orderby=modifiedon desc`),
    // Its own catch, separate from the three queries above: mlc_ruleschedule may not exist yet
    // (solution not upgraded on this environment) or the caller may lack read privilege on it.
    // Either way the hub as a whole must still load — only the scheduled indicators disappear,
    // never "The hub could not load." (client/src/editor/index.tsx's top-level catch).
    retrieveAll(api, ENTITY.ruleSchedule,
      `?$select=${LOOKUP.ruleOfSchedule},mlc_pattern,mlc_every,mlc_timeofday,mlc_daysofweek,mlc_dayofmonth&$filter=mlc_on eq true`)
      .catch(() => ({ entities: [] as any[], truncated: false })),
    // Also its own catch: a failed rule set query leaves the hub loading, just without the sets.
    retrieveAll(api, ENTITY.ruleSet, `?$select=${RULESET_SELECT}`)
      .catch((e) => { console.warn("Could not load rule sets", e); return { entities: [] as any[], truncated: false, failure: formatError(e) }; }),
  ]);
  const truncated = ruleResp.truncated || actionResp.truncated || nodeResp.truncated || scheduleResp.truncated
    || ruleSetResp.truncated;
  const ruleSets = ruleSetResp.entities.map(toRuleSetItem).sort(byRuleSetName);
  const ruleSetsFailure = "failure" in ruleSetResp ? ruleSetResp.failure : undefined;

  const actionCounts = countByRule(actionResp.entities);

  // rule id -> short summary, for the clock-icon tooltip on the hub row (Task 6).
  const scheduleSummaryByRule = new Map<string, string>();
  for (const s of scheduleResp.entities) {
    const ruleId = s[LOOKUP.ruleOfSchedule];
    if (!ruleId) continue;
    scheduleSummaryByRule.set(ruleId, scheduleSummary({
      pattern: s.mlc_pattern, every: s.mlc_every ?? null, timeOfDay: s.mlc_timeofday ?? null,
      days: parseMultiSelect(s.mlc_daysofweek), dayOfMonth: s.mlc_dayofmonth ?? null,
    }));
  }

  const nodeName = new Map<string, string>();
  const parentToChildren = new Map<string, string[]>();
  for (const n of nodeResp.entities) {
    nodeName.set(n.mlc_tableconfigid, n.mlc_name);
    const parent = n[LOOKUP.parentTableOfConfig];
    if (parent) {
      const arr = parentToChildren.get(parent) ?? [];
      arr.push(n.mlc_tableconfigid);
      parentToChildren.set(parent, arr);
    }
  }

  // Published rules show their live definition. It's read from the revisions in a few bulk
  // queries: one mlc_ReadPublishedRule per rule, all at once, exceeded Dataverse's limit of 100
  // concurrent requests and failed the whole hub on an org with 100+ published rules. A revision
  // that's missing or doesn't parse falls back to the rule's own row.
  const definitions = await loadRevisionDefinitions(api,
    ruleResp.entities.map((r) => r._mlc_publishedrevision_value).filter((id): id is string => !!id));
  // No requests in here: the definitions are already loaded.
  const rules: RuleListItem[] = await Promise.all(ruleResp.entities.map(async (r) => {
    const rootConfigId = r[LOOKUP.ruleOfTableConfig] ?? null;
    const definition = r._mlc_publishedrevision_value ? definitions.get(String(r._mlc_publishedrevision_value).toLowerCase()) : undefined;
    const published = definition ? await loadPublishedGraph(definition, r.mlc_ruleid).catch(() => null) : null;
    const publishedRoot = published?.rule.rootTableConfigId;
    return {
      id: r.mlc_ruleid, name: published?.rule.name ?? r.mlc_name, tableLogicalName: r.mlc_tablelogicalname,
      statusCode: r.statuscode ?? null, triggers: published?.rule.triggers ?? parseMultiSelect(r.mlc_triggers),
      actionCount: published?.actions.length ?? actionCounts.get(r.mlc_ruleid) ?? 0,
      rootConfigId: published ? publishedRoot ?? null : rootConfigId,
      rootConfigReadOnly: !!published,
      onDemandScope: r.mlc_ondemandscope ?? null,
      publishedRevisionId: r._mlc_publishedrevision_value ?? null,
      rootConfigName: published ? (publishedRoot ? published.tableConfigs[publishedRoot]?.name ?? null : null) : (rootConfigId ? nodeName.get(rootConfigId) ?? r[LOOKUP.ruleOfTableConfig + FV] ?? null : null),
      modifiedOn: r.modifiedon ?? null, modifiedBy: r["_modifiedby_value" + FV] ?? null,
      ruleSetId: r[LOOKUP.ruleSetOfRule] ?? null,
      ruleSetName: r[LOOKUP.ruleSetOfRule] ? r[LOOKUP.ruleSetOfRule + FV] ?? null : null,
      scheduled: scheduleSummaryByRule.has(r.mlc_ruleid),
      scheduleSummary: scheduleSummaryByRule.get(r.mlc_ruleid),
    };
  }));

  const usedBy = groupUsedBy(rules);
  const configs: ConfigListItem[] = nodeResp.entities
    .filter((n) => n.mlc_tableconfigtype === 1)
    .map((n) => ({
      id: n.mlc_tableconfigid, name: n.mlc_name, rootTableLogicalName: n.mlc_tablelogicalname,
      nodeCount: subtreeSize(parentToChildren, n.mlc_tableconfigid),
      usedByCount: usedBy.get(n.mlc_tableconfigid) ?? 0,
      modifiedOn: n.modifiedon ?? null, modifiedBy: n["_modifiedby_value" + FV] ?? null,
    }));

  return {
    rules, configs, ruleSets, truncated,
    ...(ruleSetsFailure !== undefined && { ruleSetsFailed: true, ruleSetsError: ruleSetsFailure }),
  };
}

/** Loads the (at most one, global) mlc_schedulerstatus row the scheduler add-on's flow
 *  heartbeats on every run. No row means the add-on was never installed/run. */
export async function loadSchedulerStatus(
  api: WebApiPort,
): Promise<{ lastSeenOn: string | null; installed: boolean }> {
  const resp = await api.retrieveMultipleRecords(ENTITY.schedulerStatus, "?$select=mlc_lastseenon&$top=1");
  const raw = resp.entities[0];
  return { lastSeenOn: raw?.mlc_lastseenon ?? null, installed: !!raw };
}

/**
 * The hub header's scheduler status chip (Task 6). Shown only when at least one rule's
 * schedule is On: `anyScheduleOn` gates it regardless of `status`. Otherwise:
 * - no status row (or a row with no heartbeat yet) -> "Scheduler not installed" (warning);
 * - last heartbeat at most 30 minutes before `now` -> "Scheduler: last ran {N} minute(s) ago" (ok);
 * - strictly more than 30 minutes -> "Scheduler not running since {local time}" (warning).
 */
const SCHEDULER_STALE_AFTER_MS = 30 * 60000;

export function schedulerChip(
  status: { lastSeenOn: string | null; installed: boolean },
  anyScheduleOn: boolean,
  now: number,
): { text: string; tone: "ok" | "warning" } | null {
  if (!anyScheduleOn) return null;
  if (!status.installed || !status.lastSeenOn) return { text: "Scheduler not installed", tone: "warning" };
  const elapsed = now - Date.parse(status.lastSeenOn);
  if (elapsed <= SCHEDULER_STALE_AFTER_MS) {
    const minutes = Math.max(0, Math.floor(elapsed / 60000));
    return { text: `Scheduler: last ran ${minutes} minute${minutes === 1 ? "" : "s"} ago`, tone: "ok" };
  }
  return { text: `Scheduler not running since ${new Date(status.lastSeenOn).toLocaleString()}`, tone: "warning" };
}
