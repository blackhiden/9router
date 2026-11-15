// ROADMAP §2.6 / FEAT-002 — settings PATCH is the trust boundary for the
// system-wide request timeout. Invalid input must be rejected with a 4xx and
// never persisted; valid input must be normalized to an integer.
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

const updateSettings = vi.fn(async (updates) => ({ requestTimeoutMs: 60000, ...updates }));
const getSettings = vi.fn(async () => ({ requestTimeoutMs: 60000, password: "hash" }));

vi.mock("@/lib/localDb", () => ({
  getSettings: (...a) => getSettings(...a),
  updateSettings: (...a) => updateSettings(...a),
}));
vi.mock("@/lib/network/outboundProxy", () => ({ applyOutboundProxyEnv: vi.fn() }));
vi.mock("open-sse/services/combo.js", () => ({ resetComboRotation: vi.fn() }));
vi.mock("bcryptjs", () => ({ default: { compare: vi.fn(), hash: vi.fn(), genSalt: vi.fn() } }));

const { PATCH } = await import("@/app/api/settings/route.js");

function patchReq(body) {
  return new Request("http://localhost/api/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  updateSettings.mockClear();
});

describe("PATCH /api/settings — requestTimeoutMs", () => {
  it("persists a valid integer value", async () => {
    const res = await PATCH(patchReq({ requestTimeoutMs: 30000 }));
    expect(res.status).toBe(200);
    expect(updateSettings).toHaveBeenCalledWith(expect.objectContaining({ requestTimeoutMs: 30000 }));
  });

  it("coerces a digit string to a number before persisting", async () => {
    const res = await PATCH(patchReq({ requestTimeoutMs: "45000" }));
    expect(res.status).toBe(200);
    expect(updateSettings).toHaveBeenCalledWith(expect.objectContaining({ requestTimeoutMs: 45000 }));
  });

  it.each([
    ["zero", 0],
    ["negative", -1],
    ["float", 1.5],
    ["below floor", 999],
    ["above ceiling", 600001],
    ["non-numeric", "abc"],
    ["null", null],
  ])("rejects %s with 400 and does not persist", async (_label, value) => {
    const res = await PATCH(patchReq({ requestTimeoutMs: value }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/requestTimeoutMs/i);
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("leaves the setting alone when the key is absent", async () => {
    const res = await PATCH(patchReq({ rtkEnabled: false }));
    expect(res.status).toBe(200);
    expect(updateSettings).toHaveBeenCalledWith({ rtkEnabled: false });
    expect(updateSettings.mock.calls[0][0]).not.toHaveProperty("requestTimeoutMs");
  });

  it("does not leak the password hash in the response", async () => {
    const res = await PATCH(patchReq({ requestTimeoutMs: 30000 }));
    const body = await res.json();
    expect(body).not.toHaveProperty("password");
  });
});
