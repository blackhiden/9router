// ROADMAP §2.6 / FEAT-003 — provider-override API accepts `timeoutMs`.
//
// The stored value lives inside the EXISTING providerOverrides[id] object, which
// also holds `headers`. The most dangerous regression is a timeout-only save
// wiping the user's custom headers (or a header-only save wiping the timeout),
// so those merge cases are pinned here alongside set/clear/validation/alias.
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/server", () => ({
  NextResponse: {
    json(body, init = {}) {
      return new Response(JSON.stringify(body), {
        status: init.status || 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  },
}));

// In-memory settings row — the route reads via getSettings and writes via updateSettings.
let store = {};
vi.mock("@/lib/localDb", () => ({
  getSettings: vi.fn(async () => ({
    requestTimeoutMs: 60000,
    providerOverrides: structuredClone(store.providerOverrides || {}),
  })),
  updateSettings: vi.fn(async (updates) => {
    Object.assign(store, structuredClone(updates));
    return { requestTimeoutMs: 60000, ...store };
  }),
}));

const { GET, PUT } = await import("@/app/api/providers/[id]/overrides/route.js");

function ctx(id) {
  return { params: Promise.resolve({ id }) };
}

function putReq(body) {
  return new Request("http://localhost/api/providers/x/overrides", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  store = {};
});

describe("PUT overrides — timeoutMs", () => {
  it("persists a timeout override under the canonical provider id", async () => {
    const res = await PUT(putReq({ timeoutMs: 30000 }), ctx("qoder"));
    expect(res.status).toBe(200);
    expect(store.providerOverrides.qoder).toEqual({ timeoutMs: 30000 });
  });

  it("coerces a digit string", async () => {
    await PUT(putReq({ timeoutMs: "45000" }), ctx("qoder"));
    expect(store.providerOverrides.qoder.timeoutMs).toBe(45000);
  });

  it("canonicalizes an alias id to the registry id", async () => {
    await PUT(putReq({ timeoutMs: 30000 }), ctx("qd"));
    expect(store.providerOverrides).toHaveProperty("qoder");
    expect(store.providerOverrides).not.toHaveProperty("qd");
  });

  it("clears the timeout with null while keeping headers", async () => {
    store.providerOverrides = { qoder: { timeoutMs: 30000, headers: { "X-Test": "1" } } };
    await PUT(putReq({ timeoutMs: null }), ctx("qoder"));
    expect(store.providerOverrides.qoder).toEqual({ headers: { "X-Test": "1" } });
  });

  it("drops the whole entry when the last field is cleared", async () => {
    store.providerOverrides = { qoder: { timeoutMs: 30000 } };
    await PUT(putReq({ timeoutMs: null }), ctx("qoder"));
    expect(store.providerOverrides).not.toHaveProperty("qoder");
  });

  it("clears everything with an empty payload", async () => {
    store.providerOverrides = { qoder: { timeoutMs: 30000, headers: { "X-Test": "1" } } };
    await PUT(putReq({}), ctx("qoder"));
    expect(store.providerOverrides).not.toHaveProperty("qoder");
  });

  it.each([
    ["zero", 0],
    ["negative", -1],
    ["float", 1.5],
    ["below floor", 999],
    ["above ceiling", 600001],
    ["non-numeric", "abc"],
  ])("rejects %s with 400 and does not persist", async (_label, value) => {
    const res = await PUT(putReq({ timeoutMs: value }), ctx("qoder"));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/requestTimeoutMs/i);
    expect(store.providerOverrides || {}).not.toHaveProperty("qoder");
  });
});


describe("PUT overrides — headers are never dropped by a timeout save", () => {
  it("keeps existing headers when only timeoutMs is sent", async () => {
    store.providerOverrides = { qoder: { headers: { "X-Custom": "abc" } } };
    await PUT(putReq({ timeoutMs: 30000 }), ctx("qoder"));
    expect(store.providerOverrides.qoder).toEqual({
      headers: { "X-Custom": "abc" },
      timeoutMs: 30000,
    });
  });

  it("keeps an existing timeout when only headers are sent (header-only regression)", async () => {
    store.providerOverrides = { qoder: { timeoutMs: 30000 } };
    await PUT(putReq({ headers: { "X-Custom": "abc" } }), ctx("qoder"));
    expect(store.providerOverrides.qoder).toEqual({
      timeoutMs: 30000,
      headers: { "X-Custom": "abc" },
    });
  });

  it("header-only payload on a provider with no prior override behaves as before", async () => {
    const res = await PUT(putReq({ headers: { "X-New": "v" } }), ctx("qoder"));
    expect(res.status).toBe(200);
    expect(store.providerOverrides.qoder).toEqual({ headers: { "X-New": "v" } });
    const body = await res.json();
    expect(body.headers).toEqual({ "X-New": "v" });
    expect(body.timeoutMs).toBeNull();
  });

  it("still blocks request-structure headers", async () => {
    const res = await PUT(putReq({ headers: { authorization: "x" } }), ctx("qoder"));
    expect(res.status).toBe(400);
    expect(store.providerOverrides || {}).not.toHaveProperty("qoder");
  });

  it("still rejects non-object headers", async () => {
    const res = await PUT(putReq({ headers: "nope" }), ctx("qoder"));
    expect(res.status).toBe(400);
  });
});

describe("GET overrides — exposes the values in force", () => {
  it("returns override, registry and system values", async () => {
    store.providerOverrides = { qoder: { timeoutMs: 30000 } };
    const res = await GET(new Request("http://localhost/x"), ctx("qoder"));
    const body = await res.json();
    expect(body.timeoutMs).toBe(30000);
    expect(body.builtinTimeoutMs).toBe(120000); // registry value for qoder
    expect(body.systemTimeoutMs).toBe(60000);
    expect(body.builtinHeaders).toBeTypeOf("object");
  });

  it("returns null timeoutMs when the provider has no override (toggle OFF)", async () => {
    const res = await GET(new Request("http://localhost/x"), ctx("qoder"));
    const body = await res.json();
    expect(body.timeoutMs).toBeNull();
    expect(body.headers).toEqual({});
  });

  it("resolves an alias id on read too", async () => {
    store.providerOverrides = { qoder: { timeoutMs: 30000 } };
    const res = await GET(new Request("http://localhost/x"), ctx("qd"));
    const body = await res.json();
    expect(body.timeoutMs).toBe(30000);
  });
});
