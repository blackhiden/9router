"use client";

import { useCallback, useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Card, Badge, Toggle } from "@/shared/components";
import { useNotificationStore } from "@/store/notificationStore";

// Mirrors the server-side gate in /api/providers/[id]/overrides — client check is UX only
const BLOCKED_HEADERS = ["host", "content-length", "content-type", "connection", "transfer-encoding", "authorization", "cookie"];
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;
// Mirrors open-sse/config/requestTimeout.js (client check is UX only; the API is the gate)
const TIMEOUT_MIN_MS = 1000;
const TIMEOUT_MAX_MS = 600000;

export default function CustomConfigCard({ providerId }) {
  const notify = useNotificationStore();
  const [expanded, setExpanded] = useState(false);
  const [rows, setRows] = useState([{ name: "", value: "" }]);
  const [builtin, setBuiltin] = useState({});
  const [hasOverride, setHasOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  // Request Timeout (ROADMAP §2.6) — toggle defaults OFF = use the system value.
  const [timeoutEnabled, setTimeoutEnabled] = useState(false);
  const [timeoutValue, setTimeoutValue] = useState("");
  const [timeoutSaved, setTimeoutSaved] = useState(null);
  const [systemTimeoutMs, setSystemTimeoutMs] = useState(null);
  const [builtinTimeoutMs, setBuiltinTimeoutMs] = useState(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/providers/${providerId}/overrides`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        // Effective set = registry built-ins with user overrides layered on top
        const builtinHeaders = data.builtinHeaders || {};
        const effective = { ...builtinHeaders, ...(data.headers || {}) };
        const headerRows = Object.entries(effective).map(([name, value]) => ({ name, value }));
        setBuiltin(builtinHeaders);
        setRows(headerRows.length ? headerRows : [{ name: "", value: "" }]);
        setHasOverride(Object.keys(data.headers || {}).length > 0);

        // Timeout state: an override present means the toggle is ON.
        const overrideMs = data.timeoutMs ?? null;
        setSystemTimeoutMs(data.systemTimeoutMs ?? null);
        setBuiltinTimeoutMs(data.builtinTimeoutMs ?? null);
        setTimeoutSaved(overrideMs);
        setTimeoutEnabled(overrideMs != null);
        // Pre-fill with the override, else the value that is actually in force.
        setTimeoutValue(String(overrideMs ?? data.builtinTimeoutMs ?? data.systemTimeoutMs ?? ""));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [providerId]);

  const setRow = (i, field, value) => {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)));
  };

  const save = useCallback(async () => {
    // Diff-on-save: only rows differing from the registry default become overrides,
    // so a code-side registry bump still wins for everything the user left alone.
    const headers = {};
    for (const r of rows.filter((r) => r.name.trim())) {
      const name = r.name.trim();
      if (!HEADER_NAME_RE.test(name)) {
        notify.error(`Invalid header name: ${name}`);
        return;
      }
      if (BLOCKED_HEADERS.includes(name.toLowerCase())) {
        notify.error(`Header ${name} cannot be overridden`);
        return;
      }
      if (name in headers) {
        notify.error(`Duplicate header name: ${name}`);
        return;
      }
      if (r.value !== builtin[name]) headers[name] = r.value;
    }

    setSaving(true);
    try {
      // `timeoutMs` is sent as a number when the toggle is ON and null when OFF,
      // which is how the API distinguishes "override" from "clear".
      let timeoutMs = null;
      if (timeoutEnabled) {
        const raw = String(timeoutValue).trim();
        const parsed = Number(raw);
        if (!/^\d+$/.test(raw) || !Number.isInteger(parsed) || parsed < TIMEOUT_MIN_MS || parsed > TIMEOUT_MAX_MS) {
          notify.error(`Request timeout must be a whole number between ${TIMEOUT_MIN_MS} and ${TIMEOUT_MAX_MS} ms`);
          return;
        }
        timeoutMs = parsed;
      }

      const res = await fetch(`/api/providers/${providerId}/overrides`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ headers, timeoutMs }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        notify.error(err.error || "Failed to save");
        return;
      }
      const saved = await res.json().catch(() => ({}));
      setHasOverride(Object.keys(headers).length > 0);
      setTimeoutSaved(saved.timeoutMs ?? timeoutMs);
      notify.success("Custom configuration saved");
    } finally {
      setSaving(false);
    }
  }, [rows, builtin, providerId, notify, timeoutEnabled, timeoutValue]);

  const resetToBuiltin = () => {
    setRows(Object.entries(builtin).map(([name, value]) => ({ name, value })));
  };

  // Turning the toggle ON pre-fills the value actually in force, so the user edits
  // a real number instead of an empty box. Turning it OFF keeps the text (so an
  // accidental toggle doesn't lose it) but the save will clear the override.
  const onToggleTimeout = (next) => {
    setTimeoutEnabled(next);
    if (next && !String(timeoutValue).trim()) {
      setTimeoutValue(String(builtinTimeoutMs ?? systemTimeoutMs ?? ""));
    }
  };

  // The card must render for providers with no registry headers too — the timeout
  // control is reachable everywhere (ROADMAP §2.6 FEAT-007).
  const hasHeaderSection = Object.keys(builtin).length > 0 || hasOverride;

  return (
    <Card padding="xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between text-left"
      >
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-primary text-[20px]">tune</span>
          <span className="text-sm font-semibold">Custom Configuration</span>
          {hasOverride && (
            <Badge variant="success" size="sm">Headers</Badge>
          )}
          {timeoutSaved != null && (
            <Badge variant="success" size="sm">Timeout</Badge>
          )}
        </div>
        <span className="material-symbols-outlined text-text-muted">
          {expanded ? "expand_less" : "expand_more"}
        </span>
      </button>

      {expanded && (
        <div className="mt-3 border-t border-border pt-3">
          {/* Request Timeout — per-provider override, default OFF */}
          <div className="flex flex-col gap-2 pb-3 border-b border-border/50">
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium">Request Timeout</p>
                <p className="text-xs text-text-muted">
                  {timeoutEnabled
                    ? "This provider uses its own timeout instead of the system default."
                    : `Using the effective default${
                        builtinTimeoutMs ?? systemTimeoutMs
                          ? ` (${builtinTimeoutMs ?? systemTimeoutMs} ms)`
                          : ""
                      }. Turn on to override for this provider only.`}
                </p>
              </div>
              <Toggle checked={timeoutEnabled} onChange={onToggleTimeout} disabled={saving} size="sm" />
            </div>

            {timeoutEnabled && (
              <div className="flex flex-col gap-1 pt-1">
                <input
                  type="number"
                  min={TIMEOUT_MIN_MS}
                  max={TIMEOUT_MAX_MS}
                  step={1}
                  value={timeoutValue}
                  onChange={(e) => setTimeoutValue(e.target.value)}
                  placeholder="60000"
                  className="w-40 rounded-md border border-border bg-background px-2 py-1.5 text-sm focus:border-primary focus:outline-none"
                />
                <p className="text-xs text-text-muted">
                  Milliseconds to wait for the provider&apos;s first response ({TIMEOUT_MIN_MS}–
                  {TIMEOUT_MAX_MS}). Does not limit total stream duration.
                </p>
                {builtinTimeoutMs != null && timeoutValue && Number(timeoutValue) < builtinTimeoutMs && (
                  <p className="text-xs text-amber-500">
                    Lower than this provider&apos;s registry default of {builtinTimeoutMs} ms.
                  </p>
                )}
              </div>
            )}
          </div>

          {hasHeaderSection && (
          <>
          <div className="flex flex-col gap-2">
            {rows.map((row, i) => {
              const overridden = row.name.trim() in builtin && row.value !== builtin[row.name.trim()];
              return (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={row.name}
                    onChange={(e) => setRow(i, "name", e.target.value)}
                    placeholder="Header-Name"
                    spellCheck={false}
                    className="w-44 rounded-md border border-border bg-background px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none"
                  />
                  <input
                    value={row.value}
                    onChange={(e) => setRow(i, "value", e.target.value)}
                    placeholder="Value"
                    spellCheck={false}
                    title={overridden ? "Overridden" : row.name.trim() in builtin ? "Registry default" : ""}
                    className={`min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none ${
                      overridden ? "border-amber-400/60" : "border-border"
                    }`}
                  />
                  <button
                    type="button"
                    title="Remove header"
                    onClick={() => setRows((prev) => (prev.length > 1 ? prev.filter((_, idx) => idx !== i) : [{ name: "", value: "" }]))}
                    className="shrink-0 text-text-muted hover:text-red-500"
                  >
                    <span className="material-symbols-outlined text-[18px]">delete</span>
                  </button>
                </div>
              );
            })}
          </div>

          <div className="mt-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setRows((prev) => [...prev, { name: "", value: "" }])}
              className="flex items-center gap-1 text-xs text-primary hover:underline"
            >
              <span className="material-symbols-outlined text-[16px]">add</span>
              Add header
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={resetToBuiltin}
                className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-black/[0.03] dark:hover:bg-white/[0.03] disabled:opacity-50"
              >
                Reset
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={save}
                className="rounded-full bg-[#e56a4a] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#c24a2f] disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
          </>
          )}

          {!hasHeaderSection && (
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={save}
                className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

CustomConfigCard.propTypes = {
  providerId: PropTypes.string.isRequired,
};
