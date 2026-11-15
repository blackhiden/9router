// ROADMAP §2.6 / FEAT-004 — dispatch resolves the effective connect timeout and
// threads it to every executor.
//
// The timeout line is duplicated across four executors (base, bedrock, freebuff,
// qoder). Missing one silently ignores the user's setting for that provider, so
// each is asserted here against the same precedence contract:
//   passed requestTimeoutMs → this.config.timeoutMs → FETCH_CONNECT_TIMEOUT_MS
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const execDir = join(dirname(fileURLToPath(import.meta.url)), "../../open-sse/executors");

// Network layer is mocked so a request can hang forever and we observe the abort.
const fetchMock = vi.fn();
vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: (...args) => fetchMock(...args),
}));

const { BaseExecutor } = await import("../../open-sse/executors/base.js");
const { FETCH_CONNECT_TIMEOUT_MS } = await import("../../open-sse/config/runtimeConfig.js");
const { resolveEffectiveTimeoutMs } = await import("../../open-sse/config/requestTimeout.js");

const creds = { apiKey: "k" };

/** A fetch that never settles on its own — only the executor's abort can end it. */
function hangingFetch() {
  return new Promise((_resolve, reject) => {
    const signal = fetchMock.mock.calls.at(-1)[1].signal;
    if (signal) signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => hangingFetch());
});

afterEach(() => {
  vi.useRealTimers();
});

/** Run execute() with fake timers and advance past `ms`, returning elapsed fake time. */
async function abortAfter(promise, ms) {
  vi.advanceTimersByTime(ms);
  await vi.runAllTimersAsync();
  return promise;
}

describe("BaseExecutor — connect timeout precedence", () => {
  it("uses the passed requestTimeoutMs over the registry config value", async () => {
    vi.useFakeTimers();
    const ex = new BaseExecutor("test", { baseUrl: "https://x/api", timeoutMs: 90000, retry: {} });
    const p = ex.execute({ model: "m", body: {}, stream: false, credentials: creds, requestTimeoutMs: 20000 })
      .catch((e) => e);
    const err = await abortAfter(p, 20000);
    expect(String(err?.message || err)).toMatch(/connect timeout/i);
  });

  it("falls back to the registry config value when nothing is passed", async () => {
    vi.useFakeTimers();
    const ex = new BaseExecutor("test", { baseUrl: "https://x/api", timeoutMs: 30000, retry: {} });
    const p = ex.execute({ model: "m", body: {}, stream: false, credentials: creds }).catch((e) => e);
    // Not aborted before the registry value...
    vi.advanceTimersByTime(29000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // ...but is by the time we reach it.
    const err = await abortAfter(p, 1000);
    expect(String(err?.message || err)).toMatch(/connect timeout/i);
  });

  it("falls back to the env default when neither is set", async () => {
    vi.useFakeTimers();
    const ex = new BaseExecutor("test", { baseUrl: "https://x/api", retry: {} });
    const p = ex.execute({ model: "m", body: {}, stream: false, credentials: creds }).catch((e) => e);
    vi.advanceTimersByTime(FETCH_CONNECT_TIMEOUT_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const err = await abortAfter(p, 1);
    expect(String(err?.message || err)).toMatch(/connect timeout/i);
  });
});

describe("resolveEffectiveTimeoutMs — the value dispatch passes down", () => {
  it("override wins over a large registry value (qoder case)", () => {
    expect(resolveEffectiveTimeoutMs({ overrideMs: 20000, registryMs: 120000, systemMs: 60000 })).toBe(20000);
  });

  it("system value applies when the provider toggle is OFF and there is no registry value", () => {
    expect(resolveEffectiveTimeoutMs({ overrideMs: null, registryMs: undefined, systemMs: 45000 })).toBe(45000);
  });

  it("registry value still wins over the system default (today's behavior preserved)", () => {
    expect(resolveEffectiveTimeoutMs({ registryMs: 120000, systemMs: 60000 })).toBe(120000);
  });
});


// Guard: the timeout expression is duplicated in four executors. A refactor that
// updates three of them silently ignores the user's setting for the fourth, which
// no behavioral test would catch (each provider has its own executor). This pins
// the contract textually so a miss fails loudly.
describe("every executor with a connect timer honors requestTimeoutMs", () => {
  it.each(["base.js", "bedrock.js", "freebuff.js", "qoder.js"])("%s threads the passed value", (file) => {
    const src = readFileSync(join(execDir, file), "utf8");
    expect(src).toContain("requestTimeoutMs");
    // The precedence chain must be `??`, not `||`, so an explicit value wins.
    expect(src).toMatch(/requestTimeoutMs\s*\?\?\s*this\.config\?\.timeoutMs\s*\?\?\s*FETCH_CONNECT_TIMEOUT_MS/);
  });

  it("no executor still uses the old `||` fallback for the connect timer", () => {
    for (const file of ["base.js", "bedrock.js", "freebuff.js", "qoder.js"]) {
      const src = readFileSync(join(execDir, file), "utf8");
      expect(src).not.toMatch(/this\.config\?\.timeoutMs\s*\|\|\s*FETCH_CONNECT_TIMEOUT_MS/);
    }
  });
});
