// ROADMAP §2.6 / FEAT-002 — Request Timeout shared contract.
//
// Locks the three things every later task depends on:
//   1. strict validation at a trust boundary (settings PATCH, override PUT),
//   2. lenient normalization on the read path (no migration needed),
//   3. the precedence chain override → registry → system → default.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import {
  REQUEST_TIMEOUT_MIN_MS,
  REQUEST_TIMEOUT_MAX_MS,
  REQUEST_TIMEOUT_DEFAULT_MS,
  REQUEST_TIMEOUT_PROBE_GRACE_MS,
  parseRequestTimeoutMs,
  requestTimeoutErrorMessage,
  normalizeRequestTimeoutMs,
  resolveEffectiveTimeoutMs,
  resolveProbeTimeoutMs,
} from "../../open-sse/config/requestTimeout.js";

describe("parseRequestTimeoutMs — strict trust-boundary validation", () => {
  it("accepts integers inside the documented range", () => {
    expect(parseRequestTimeoutMs(30000)).toEqual({ ok: true, value: 30000 });
    expect(parseRequestTimeoutMs(REQUEST_TIMEOUT_MIN_MS)).toEqual({ ok: true, value: REQUEST_TIMEOUT_MIN_MS });
    expect(parseRequestTimeoutMs(REQUEST_TIMEOUT_MAX_MS)).toEqual({ ok: true, value: REQUEST_TIMEOUT_MAX_MS });
  });

  it("accepts digit strings (form input arrives as text)", () => {
    expect(parseRequestTimeoutMs("30000")).toEqual({ ok: true, value: 30000 });
    expect(parseRequestTimeoutMs(" 45000 ")).toEqual({ ok: true, value: 45000 });
  });

  it.each([
    ["null", null, "missing"],
    ["undefined", undefined, "missing"],
    ["empty string", "", "missing"],
    ["zero", 0, "not_an_integer"],
    ["negative", -1, "not_an_integer"],
    ["float", 1.5, "not_an_integer"],
    ["NaN", Number.NaN, "not_an_integer"],
    ["Infinity", Number.POSITIVE_INFINITY, "not_an_integer"],
    ["non-numeric string", "abc", "not_an_integer"],
    ["numeric-looking string", "30s", "not_an_integer"],
    ["hex string", "0x10", "not_an_integer"],
    ["exponent string", "3e4", "not_an_integer"],
    ["boolean", true, "not_an_integer"],
    ["object", {}, "not_an_integer"],
    ["array", [], "not_an_integer"],
  ])("rejects %s", (_label, input, reason) => {
    expect(parseRequestTimeoutMs(input)).toEqual({ ok: false, reason });
  });

  it("rejects values below the floor", () => {
    expect(parseRequestTimeoutMs(999)).toEqual({ ok: false, reason: "below_minimum" });
    expect(parseRequestTimeoutMs(1)).toEqual({ ok: false, reason: "below_minimum" });
  });

  it("rejects values above the ceiling", () => {
    expect(parseRequestTimeoutMs(REQUEST_TIMEOUT_MAX_MS + 1)).toEqual({ ok: false, reason: "above_maximum" });
    expect(parseRequestTimeoutMs(9999999)).toEqual({ ok: false, reason: "above_maximum" });
  });

  it("produces an actionable message per rejection reason", () => {
    expect(requestTimeoutErrorMessage("below_minimum")).toContain(String(REQUEST_TIMEOUT_MIN_MS));
    expect(requestTimeoutErrorMessage("above_maximum")).toContain(String(REQUEST_TIMEOUT_MAX_MS));
    expect(requestTimeoutErrorMessage("not_an_integer")).toMatch(/integer/i);
    expect(requestTimeoutErrorMessage("missing")).toMatch(/required/i);
  });
});


describe("normalizeRequestTimeoutMs — lenient read path", () => {
  it("passes valid values through", () => {
    expect(normalizeRequestTimeoutMs(30000)).toBe(30000);
    expect(normalizeRequestTimeoutMs("30000")).toBe(30000);
  });

  it("collapses anything unusable to the built-in default (no migration needed)", () => {
    for (const bad of [null, undefined, "", 0, -5, 1.5, "abc", 999, REQUEST_TIMEOUT_MAX_MS + 1, {}]) {
      expect(normalizeRequestTimeoutMs(bad)).toBe(REQUEST_TIMEOUT_DEFAULT_MS);
    }
  });

  it("honors an explicit fallback", () => {
    expect(normalizeRequestTimeoutMs(null, 12345)).toBe(12345);
  });

  it("defaults to today's 60s so a fresh install is byte-identical", () => {
    expect(REQUEST_TIMEOUT_DEFAULT_MS).toBe(60000);
  });
});

describe("resolveEffectiveTimeoutMs — precedence chain", () => {
  it("override beats registry and system", () => {
    expect(
      resolveEffectiveTimeoutMs({ overrideMs: 20000, registryMs: 120000, systemMs: 60000 }),
    ).toBe(20000);
  });

  it("registry beats system when there is no override", () => {
    expect(resolveEffectiveTimeoutMs({ registryMs: 120000, systemMs: 60000 })).toBe(120000);
  });

  it("system applies when there is neither override nor registry value", () => {
    expect(resolveEffectiveTimeoutMs({ systemMs: 45000 })).toBe(45000);
  });

  it("falls back to the built-in default when nothing is configured", () => {
    expect(resolveEffectiveTimeoutMs({})).toBe(REQUEST_TIMEOUT_DEFAULT_MS);
    expect(resolveEffectiveTimeoutMs()).toBe(REQUEST_TIMEOUT_DEFAULT_MS);
  });

  it("an out-of-range override is ignored rather than trusted", () => {
    expect(resolveEffectiveTimeoutMs({ overrideMs: 999, registryMs: 120000, systemMs: 60000 })).toBe(120000);
    expect(resolveEffectiveTimeoutMs({ overrideMs: 0, systemMs: 60000 })).toBe(60000);
    expect(resolveEffectiveTimeoutMs({ overrideMs: "abc", systemMs: 60000 })).toBe(60000);
  });

  it("allows a user override to LOWER a registry value (user wins, decision Q4)", () => {
    expect(resolveEffectiveTimeoutMs({ overrideMs: 5000, registryMs: 120000 })).toBe(5000);
  });

  it("a registry value above the UI ceiling still applies (operator-set)", () => {
    expect(resolveEffectiveTimeoutMs({ registryMs: 900000, systemMs: 60000 })).toBe(900000);
  });

  it("ignores a garbage registry/system value", () => {
    expect(resolveEffectiveTimeoutMs({ registryMs: null, systemMs: 45000 })).toBe(45000);
    expect(resolveEffectiveTimeoutMs({ registryMs: "nope", systemMs: 45000 })).toBe(45000);
  });
});

describe("resolveProbeTimeoutMs — probe is never the tighter budget", () => {
  it("grants headroom over the effective timeout", () => {
    expect(resolveProbeTimeoutMs(30000)).toBe(30000 + REQUEST_TIMEOUT_PROBE_GRACE_MS);
    expect(resolveProbeTimeoutMs(REQUEST_TIMEOUT_MAX_MS)).toBe(REQUEST_TIMEOUT_MAX_MS + REQUEST_TIMEOUT_PROBE_GRACE_MS);
  });

  it("is strictly greater than the effective timeout for any accepted value", () => {
    for (const ms of [REQUEST_TIMEOUT_MIN_MS, 15000, 60000, 120000]) {
      expect(resolveProbeTimeoutMs(ms)).toBeGreaterThan(ms);
    }
  });

  it("normalizes a garbage budget before adding grace", () => {
    expect(resolveProbeTimeoutMs(null)).toBe(REQUEST_TIMEOUT_DEFAULT_MS + REQUEST_TIMEOUT_PROBE_GRACE_MS);
  });
});


describe("settingsRepo — requestTimeoutMs default and backfill", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock("@/lib/db/driver.js");
    vi.resetModules();
  });

  // The repo reads through the DB adapter; stub it so this stays a pure unit test.
  async function loadRepo(rawRow) {
    vi.doMock("@/lib/db/driver.js", () => ({
      getAdapter: async () => ({
        get: () => (rawRow === undefined ? undefined : { data: JSON.stringify(rawRow) }),
        run: () => {},
        transaction: (fn) => fn(),
      }),
    }));
    return import("../../src/lib/db/repos/settingsRepo.js");
  }

  it("returns requestTimeoutMs on a fresh DB (no settings row at all)", async () => {
    const { getSettings } = await loadRepo(undefined);
    await expect(getSettings()).resolves.toMatchObject({ requestTimeoutMs: REQUEST_TIMEOUT_DEFAULT_MS });
  });

  it("backfills requestTimeoutMs on a DB written before the feature existed", async () => {
    const { getSettings } = await loadRepo({ cloudEnabled: false, rtkEnabled: true, providerOverrides: {} });
    const settings = await getSettings();
    expect(settings.requestTimeoutMs).toBe(REQUEST_TIMEOUT_DEFAULT_MS);
  });

  it("preserves a valid persisted value", async () => {
    const { getSettings } = await loadRepo({ requestTimeoutMs: 30000 });
    await expect(getSettings()).resolves.toMatchObject({ requestTimeoutMs: 30000 });
  });

  it("sanitizes a persisted value outside the range", async () => {
    const { getSettings } = await loadRepo({ requestTimeoutMs: 5 });
    await expect(getSettings()).resolves.toMatchObject({ requestTimeoutMs: REQUEST_TIMEOUT_DEFAULT_MS });
  });

  it("keeps unknown keys (forward compatibility)", async () => {
    const { mergeWithDefaults } = await loadRepo({});
    expect(mergeWithDefaults({ someFutureKey: 1 })).toMatchObject({ someFutureKey: 1 });
  });
});
