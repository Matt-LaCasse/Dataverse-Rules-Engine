import { describe, it, expect } from "vitest";
import { buildBatch, parseBatchOutcome } from "../../src/editor/save/batch";
import type { Operation } from "../../src/editor/save/diff";

const opts = {
  clientUrl: "https://org.crm.dynamics.com",
  apiVersion: "v9.2",
  batchId: "B1",
  changesetId: "C1",
};

describe("buildBatch", () => {
  it("wires a new child to a new parent via Content-ID and binds the rule by URL", () => {
    const ops: Operation[] = [
      { kind: "create", entity: "mlc_conditiongroup", set: "mlc_conditiongroups", tempId: "new-1",
        attrs: { mlc_name: "G", mlc_logicaloperator: 1, mlc_isexecutioncondition: false },
        binds: [{ navProp: "mlc_rule_conditiongroup", targetSet: "mlc_rules", ref: { kind: "existing", id: "r1" } }] },
      { kind: "create", entity: "mlc_rulecondition", set: "mlc_ruleconditions", tempId: "new-2",
        attrs: { mlc_name: "C" },
        binds: [{ navProp: "mlc_conditiongroup_condition", targetSet: "mlc_conditiongroups", ref: { kind: "new", tempId: "new-1" } }] },
    ];
    const { boundary, body } = buildBatch(ops, opts);
    expect(boundary).toBe("batch_B1");
    expect(body).toContain("--batch_B1");
    expect(body).toContain("boundary=changeset_C1");
    expect(body).toContain("Content-ID: 1");
    expect(body).toContain("Content-ID: 2");
    expect(body).toContain("POST https://org.crm.dynamics.com/api/data/v9.2/mlc_conditiongroups HTTP/1.1");
    // existing rule bind = absolute URL
    expect(body).toContain('"mlc_rule_conditiongroup@odata.bind":"https://org.crm.dynamics.com/api/data/v9.2/mlc_rules(r1)"');
    // new parent bind = $1 content-id ref
    expect(body).toContain('"mlc_conditiongroup_condition@odata.bind":"$1"');
    expect(body.trimEnd().endsWith("--batch_B1--")).toBe(true);
  });

  it("updates the latest existing version even when an old etag is supplied", () => {
    const ops: Operation[] = [
      { kind: "update", entity: "mlc_rule", set: "mlc_rules", id: "r1",
        attrs: { mlc_name: "X" }, binds: [], etag: 'W/"42"' },
    ];
    const { body } = buildBatch(ops, opts);
    expect(body).toContain("PATCH https://org.crm.dynamics.com/api/data/v9.2/mlc_rules(r1) HTTP/1.1");
    expect(body).toContain('If-Match: *');
    expect(body).not.toContain('If-Match: W/"42"');
  });

  it("emits a DELETE request", () => {
    const ops: Operation[] = [
      { kind: "delete", entity: "mlc_ruleaction", set: "mlc_ruleactions", id: "a1" },
    ];
    const { body } = buildBatch(ops, opts);
    expect(body).toContain("DELETE https://org.crm.dynamics.com/api/data/v9.2/mlc_ruleactions(a1) HTTP/1.1");
  });

  it("emits a DELETE $ref request for an unbind", () => {
    const ops: Operation[] = [
      { kind: "unbind", entity: "mlc_ruleaction", set: "mlc_ruleactions", id: "a1", navProp: "mlc_TargetNode" },
    ];
    const { body } = buildBatch(ops, opts);
    expect(body).toContain("DELETE https://org.crm.dynamics.com/api/data/v9.2/mlc_ruleactions(a1)/mlc_TargetNode/$ref HTTP/1.1");
  });
});

describe("parseBatchOutcome", () => {
  it("treats all-2xx inner responses as ok", () => {
    const text = "--bresp\nContent-Type: application/http\n\nHTTP/1.1 204 No Content\n\n--bresp--";
    expect(parseBatchOutcome(text)).toEqual({ ok: true, message: null });
  });
  it.each([400, 403, 404, 412, 500])("returns the server error for HTTP %s without inferring a version conflict", (status) => {
    const text = `HTTP/1.1 ${status} Error\n\n{"error":{"message":"Request rejected"}}`;
    expect(parseBatchOutcome(text)).toEqual({ ok: false, message: "Request rejected" });
  });
});
