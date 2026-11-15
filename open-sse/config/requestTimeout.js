/**
 * Request Timeout — shared contract (ROADMAP §2.6, FEAT-002).
 *
 * "Request timeout" bounds the wait for the upstream's **first response
 * headers** (what `BaseExecutor.execute` already implements via
 * `connectTimer` + `clearTimeout` once `fetch` resolves). It is NOT a total
 * stream duration and NOT a TTFT budget — those are separate knobs
 * (`STREAM_STALL_TIMEOUT_MS`, `STREAM_FIRST_CHUNK_TIMEOUT_MS`).
 *
 * Resolution precedence (highest first):
 *   1. per-provider user override  — settings.providerOverrides[id].timeoutMs
 *   2. registry transport value    — PROVIDERS[id].timeoutMs (e.g. qoder 120000)
 *   3. system setting              — settings.requestTimeoutMs
 *   4. built-in default            — REQUEST_TIMEOUT_DEFAULT_MS (today's 60s)
 *
 * Dependency-free on purpose: imported by both `src/` (settings API, probe)
 * and `open-sse/` (executors), so the engine stays usable standalone.
 */

/** Lower bound for a user-supplied value. Guards against a typo making every request fail. */
export const REQUEST_TIMEOUT_MIN_MS = 1000;

/** Upper bound for a user-supplied value. */
export const REQUEST_TIMEOUT_MAX_MS = 600000;

/**
 * Built-in default. Deliberately equal to `FETCH_CONNECT_TIMEOUT_MS`'s default
 * so a fresh install behaves exactly as it did before this feature existed.
 */
export const REQUEST_TIMEOUT_DEFAULT_MS = 60000;

/** Extra headroom granted to the model-test probe over the effective timeout. */
export const REQUEST_TIMEOUT_PROBE_GRACE_MS = 2000;

function positiveIntOrNull(value) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    value = Number(trimmed);
  }
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) return null;
  return value > 0 ? value : null;
}

/**
 * Strict validation for values arriving from a trust boundary (settings PATCH,
 * provider-override PUT) or from the UI.
 *
 * @returns {{ ok: true, value: number } | { ok: false, reason: string }}
 */
export function parseRequestTimeoutMs(value) {
  if (value === null || value === undefined || value === "") {
    return { ok: false, reason: "missing" };
  }
  const parsed = positiveIntOrNull(value);
  if (parsed === null) return { ok: false, reason: "not_an_integer" };
  if (parsed < REQUEST_TIMEOUT_MIN_MS) return { ok: false, reason: "below_minimum" };
  if (parsed > REQUEST_TIMEOUT_MAX_MS) return { ok: false, reason: "above_maximum" };
  return { ok: true, value: parsed };
}

/** Human-readable 400 message for a rejected value. */
export function requestTimeoutErrorMessage(reason) {
  switch (reason) {
    case "missing":
      return "requestTimeoutMs is required";
    case "below_minimum":
      return `requestTimeoutMs must be at least ${REQUEST_TIMEOUT_MIN_MS} ms`;
    case "above_maximum":
      return `requestTimeoutMs must be at most ${REQUEST_TIMEOUT_MAX_MS} ms`;
    default:
      return "requestTimeoutMs must be an integer number of milliseconds";
  }
}

/**
 * Lenient read path: anything unusable (including values persisted before the
 * range existed) collapses to the built-in default. Existing installs upgrade
 * with no migration and no behavior change.
 */
export function normalizeRequestTimeoutMs(value, fallback = REQUEST_TIMEOUT_DEFAULT_MS) {
  const parsed = parseRequestTimeoutMs(value);
  return parsed.ok ? parsed.value : fallback;
}

/**
 * Single source of truth for the precedence chain. The user override is range-
 * validated (it is user input); registry and system values only need to be
 * positive integers, so an operator-set registry value above the UI ceiling
 * still applies.
 */
export function resolveEffectiveTimeoutMs({ overrideMs, registryMs, systemMs } = {}) {
  const override = parseRequestTimeoutMs(overrideMs);
  if (override.ok) return override.value;
  return (
    positiveIntOrNull(registryMs) ??
    positiveIntOrNull(systemMs) ??
    REQUEST_TIMEOUT_DEFAULT_MS
  );
}

/**
 * Budget for the dashboard "Test model" probe. The probe calls back into this
 * gateway, so the executor's own timeout also applies — the probe must never be
 * the tighter of the two, or raising the setting would show no effect.
 */
export function resolveProbeTimeoutMs(effectiveMs) {
  return normalizeRequestTimeoutMs(effectiveMs) + REQUEST_TIMEOUT_PROBE_GRACE_MS;
}
