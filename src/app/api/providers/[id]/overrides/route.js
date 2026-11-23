import { NextResponse } from "next/server";
import { getSettings, updateSettings } from "@/lib/localDb";
import { PROVIDERS } from "open-sse/config/providers.js";
import { resolveProviderAlias } from "open-sse/services/model.js";
import {
  parseRequestTimeoutMs,
  requestTimeoutErrorMessage,
  normalizeRequestTimeoutMs,
  REQUEST_TIMEOUT_DEFAULT_MS,
} from "open-sse/config/requestTimeout.js";

export const dynamic = "force-dynamic";

// Validation at the trust boundary — the UI also validates, but this is the gate.
const MAX_HEADERS = 20;
const MAX_HEADER_VALUE_LENGTH = 8192;
// RFC 7230 token subset: letters, digits, hyphen (no spaces, no unicode)
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;
// Request-structure / auth headers a user override must never touch
const BLOCKED_HEADERS = new Set([
  "host",
  "content-length",
  "content-type",
  "connection",
  "transfer-encoding",
  "authorization",
  "cookie",
]);

/**
 * Validate + normalize an override payload. Returns { override } or { error }.
 * An override with no headers and no timeout is normalized to null (= delete).
 *
 * `headers` and `timeoutMs` are independent: a payload carrying only one of them
 * must preserve the other, so the caller merges onto the stored override instead
 * of replacing it.
 */
function normalizeOverride({ headers, timeoutMs }) {
  const out = {};

  // A payload that names neither field keeps the original "empty override → delete"
  // contract, so the UI can clear a provider by PUTting `{}`.
  if (headers === undefined && timeoutMs === undefined) {
    return { override: null };
  }

  if (headers !== undefined && headers !== null) {
    if (typeof headers !== "object" || Array.isArray(headers)) {
      return { error: "headers must be an object" };
    }
    const entries = Object.entries(headers).filter(([, v]) => v !== "" && v != null);
    if (entries.length > MAX_HEADERS) {
      return { error: `Too many headers (max ${MAX_HEADERS})` };
    }
    const clean = {};
    for (const [name, value] of entries) {
      if (!HEADER_NAME_RE.test(name)) {
        return { error: `Invalid header name: ${name}` };
      }
      if (typeof value !== "string" || /[\r\n]/.test(value)) {
        return { error: `Invalid value for header ${name}` };
      }
      if (value.length > MAX_HEADER_VALUE_LENGTH) {
        return { error: `Header ${name} value too long (max ${MAX_HEADER_VALUE_LENGTH})` };
      }
      if (BLOCKED_HEADERS.has(name.toLowerCase())) {
        return { error: `Header ${name} cannot be overridden` };
      }
      clean[name] = value;
    }
    if (Object.keys(clean).length) out.headers = clean;
  }

  // Per-provider connect timeout. `null`/"" = explicit clear; absent = untouched.
  if (timeoutMs !== undefined) {
    if (timeoutMs === null || timeoutMs === "") {
      out.clearTimeout = true;
    } else {
      const parsed = parseRequestTimeoutMs(timeoutMs);
      if (!parsed.ok) {
        return { error: requestTimeoutErrorMessage(parsed.reason) };
      }
      out.timeoutMs = parsed.value;
    }
  }

  return { override: out };
}

async function readOverrides() {
  const settings = await getSettings();
  return settings.providerOverrides || {};
}

/**
 * GET /api/providers/[id]/overrides — user override for this provider
 */
export async function GET(request, { params }) {
  try {
    const { id } = await params;
    // URL may use an alias (gcli, cc…) — key everything by canonical registry id
    const canonical = resolveProviderAlias(id);
    const settings = await getSettings();
    const override = (settings.providerOverrides || {})[canonical] || {};
    // Built-in headers come straight from the registry transport — single source of
    // truth, so the UI pre-fills exactly what this provider sends upstream.
    // builtinTimeoutMs/systemTimeoutMs let the UI show the value actually in force
    // when the toggle is OFF instead of guessing it.
    return NextResponse.json({
      headers: override.headers || {},
      builtinHeaders: PROVIDERS[canonical]?.headers || {},
      timeoutMs: override.timeoutMs ?? null,
      builtinTimeoutMs: PROVIDERS[canonical]?.timeoutMs ?? null,
      systemTimeoutMs: normalizeRequestTimeoutMs(settings.requestTimeoutMs, REQUEST_TIMEOUT_DEFAULT_MS),
    });
  } catch (error) {
    console.log("Error getting provider overrides:", error);
    return NextResponse.json({ error: "Failed to get overrides" }, { status: 500 });
  }
}

/**
 * PUT /api/providers/[id]/overrides — body: { headers?: {name: value}, timeoutMs?: number|null }
 * Empty payload clears the override. Fields are MERGED, never replaced, so a
 * timeout-only save cannot drop the user's custom headers (and vice versa).
 */
export async function PUT(request, { params }) {
  try {
    const { id } = await params;
    const canonical = resolveProviderAlias(id);
    const body = await request.json().catch(() => ({}));
    const { override, error } = normalizeOverride(body);
    if (error) {
      return NextResponse.json({ error }, { status: 400 });
    }

    const current = await readOverrides();
    const existing = current[canonical] || {};
    // Merge: a field absent from this payload keeps its stored value.
    // `override === null` means "clear this provider's override entirely".
    const merged = override === null ? {} : { ...existing };
    if (override?.headers !== undefined) {
      if (Object.keys(override.headers).length) merged.headers = override.headers;
      else delete merged.headers;
    }
    if (override?.timeoutMs !== undefined) merged.timeoutMs = override.timeoutMs;
    else if (override?.clearTimeout) delete merged.timeoutMs;

    const next = { ...current };
    if (Object.keys(merged).length) next[canonical] = merged;
    else delete next[canonical];

    await updateSettings({ providerOverrides: next });
    return NextResponse.json({
      headers: merged.headers || {},
      timeoutMs: merged.timeoutMs ?? null,
    });
  } catch (error) {
    console.log("Error saving provider overrides:", error);
    return NextResponse.json({ error: "Failed to save overrides" }, { status: 500 });
  }
}
