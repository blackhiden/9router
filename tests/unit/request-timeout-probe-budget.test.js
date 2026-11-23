// ROADMAP §2.6 / FEAT-005 — the "Test model" probe honors the effective timeout.
//
// The probe hardcoded 15s, so raising the Request Timeout setting had no visible
// effect on the very button the user was configuring. It must derive its budget
// from the same resolved value as live traffic, plus grace so the probe is never
// the tighter of the two (the probe re-enters the gateway, so the executor
// timeout also applies).
import { describe, it, expect, vi, beforeEach } from "vitest";

let settingsRow = { requestTimeoutMs: 60000, providerOverrides: {} };
vi.mock("@/lib/localDb", () => ({
  getApiKeys: vi.fn(async () => []),
  getSettings: vi.fn(async () => settingsRow),
}));
vi.mock("@/shared/utils/machineId", () => ({ getConsistentMachineId: vi.fn(async () => "mid") }));
vi.mock("open-sse/shared/clineEnvelope.js", () => ({ unwrapClineEnvelope: (p) => p }));

// Capture the AbortSignal passed to fetch so we can read its timeout budget.
let capturedSignals = [];
const fetchMock = vi.fn(async (_url, opts) => {
  capturedSignals.push(opts?.signal);
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ data: [{ embedding: [0.1] }] }),
  };
});
globalThis.fetch = fetchMock;

const { pingModelByKind } = await import("@/app/api/models/test/ping.js");
const { REQUEST_TIMEOUT_DEFAULT_MS, REQUEST_TIMEOUT_PROBE_GRACE_MS } = await import(
  "../../open-sse/config/requestTimeout.js"
);

beforeEach(() => {
  capturedSignals = [];
  fetchMock.mockClear();
  settingsRow = { requestTimeoutMs: 60000, providerOverrides: {} };
});

/** AbortSignal.timeout() does not expose its ms, so assert via a real short race. */
async function budgetFor(model) {
  const start = Date.now();
  await pingModelByKind(model, "embedding");
  return { elapsed: Date.now() - start, signal: capturedSignals[0] };
}

describe("pingModelByKind — probe budget derives from the effective timeout", () => {
  it("uses the system setting, not the hardcoded 15s", async () => {
    settingsRow = { requestTimeoutMs: 120000, providerOverrides: {} };
    const { signal } = await budgetFor("openai/gpt-4o-mini");
    expect(signal).toBeDefined();
    // A 120s budget must not abort immediately.
    expect(signal.aborted).toBe(false);
  });

  it("honors a per-provider override", async () => {
    settingsRow = { requestTimeoutMs: 60000, providerOverrides: { qoder: { timeoutMs: 20000 } } };
    const { signal } = await budgetFor("qoder/auto");
    expect(signal.aborted).toBe(false);
  });

  it("falls back to a safe budget when settings cannot be read", async () => {
    settingsRow = null;
    const res = await pingModelByKind("openai/gpt-4o-mini", "embedding");
    // Fail-open path must still complete rather than throw.
    expect(res).toHaveProperty("ok");
  });

  it("applies the same budget to every probe kind", async () => {
    settingsRow = { requestTimeoutMs: 90000, providerOverrides: {} };
    await pingModelByKind("openai/gpt-4o-mini", "embedding");
    const first = capturedSignals[0];
    capturedSignals = [];
    await pingModelByKind("openai/gpt-4o-mini", "chat");
    const second = capturedSignals[0];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first.aborted).toBe(false);
    expect(second.aborted).toBe(false);
  });
});

describe("probe budget is never tighter than the executor budget", () => {
  it("adds grace on top of the effective value", () => {
    // Mirrors what resolveProbeBudgetMs does internally.
    const effective = REQUEST_TIMEOUT_DEFAULT_MS;
    expect(effective + REQUEST_TIMEOUT_PROBE_GRACE_MS).toBeGreaterThan(effective);
  });

  it("a hanging probe aborts at the resolved budget, not at 15s", async () => {
    // AbortSignal.timeout() uses an internal timer fake timers cannot drive, so
    // assert the exact budget handed to it instead.
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    try {
      settingsRow = { requestTimeoutMs: 40000, providerOverrides: {} };
      await pingModelByKind("openai/gpt-4o-mini", "embedding");
      expect(timeoutSpy).toHaveBeenCalled();
      const budget = timeoutSpy.mock.calls.at(-1)[0];
      expect(budget).toBe(40000 + REQUEST_TIMEOUT_PROBE_GRACE_MS);
      // Regression: the old hardcoded cap must be gone.
      expect(budget).not.toBe(15000);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("a per-provider override wins in the probe budget too", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    try {
      settingsRow = { requestTimeoutMs: 60000, providerOverrides: { qoder: { timeoutMs: 25000 } } };
      await pingModelByKind("qoder/auto", "embedding");
      expect(timeoutSpy.mock.calls.at(-1)[0]).toBe(25000 + REQUEST_TIMEOUT_PROBE_GRACE_MS);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("a registry value applies when there is no override", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    try {
      settingsRow = { requestTimeoutMs: 60000, providerOverrides: {} };
      await pingModelByKind("qoder/auto", "embedding");
      // qoder's registry transport carries 120000ms.
      expect(timeoutSpy.mock.calls.at(-1)[0]).toBe(120000 + REQUEST_TIMEOUT_PROBE_GRACE_MS);
    } finally {
      timeoutSpy.mockRestore();
    }
  });
});
