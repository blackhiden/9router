# Merge Preservation — Fork-Only Features

**Purpose.** This fork (`9router-blackhiden-version`) carries features that upstream
`decolua/9router` or `mipb/9router` do not have. An upstream or MIBP merge can silently delete
them during conflict resolution. This document is the **single index** of those
features, the files/symbols that implement them, and the tests that guard them.

**Rule:** when a merge conflict touches anything listed here, resolve
**fork-priority** and re-run the guarding test before committing. If a feature
must genuinely be removed, say so explicitly and get confirmation — never drop it
quietly (see `AGENTS.md` §5).

Related: `AGENTS.md` §5 (guardrail table), §7 (upstream sync procedure).

---

## 1. Request Timeout — system default + per-provider override

**Status:** shipped in ROADMAP §2.6. **Domain:** request dispatch / settings.

The connect budget (time to first response headers) is user-configurable instead
of only environment- and registry-driven.

### Settings keys

| Key | Shape | Meaning |
|---|---|---|
| `requestTimeoutMs` | integer 1 000–600 000 | System-wide default (ms). Default `60000`. |
| `providerOverrides[providerId].timeoutMs` | integer 1 000–600 000 | Per-provider override; absent = use the system value. |

Both live inside the existing single `settings` JSON row. **No migration** — the
key backfills via `mergeWithDefaults`, and `providerOverrides` already existed for
custom headers.

### Precedence (single source of truth)

```
providerOverrides[id].timeoutMs  →  registry transport.timeoutMs  →  settings.requestTimeoutMs  →  60000
```

### Key files / symbols

| File | Symbols / role |
|---|---|
| `open-sse/config/requestTimeout.js` | **Contract.** `REQUEST_TIMEOUT_MIN_MS`, `_MAX_MS`, `_DEFAULT_MS`, `_PROBE_GRACE_MS`, `parseRequestTimeoutMs`, `requestTimeoutErrorMessage`, `normalizeRequestTimeoutMs`, `resolveEffectiveTimeoutMs`, `resolveProbeTimeoutMs`. Dependency-free; imported by both `src/` and `open-sse/`. |
| `src/lib/db/repos/settingsRepo.js` | `DEFAULT_SETTINGS.requestTimeoutMs`; normalization inside `mergeWithDefaults` |
| `src/app/api/settings/route.js` | `PATCH` validates `requestTimeoutMs` (400 on invalid, never persisted) |
| `src/app/api/providers/[id]/overrides/route.js` | `normalizeOverride` accepts `timeoutMs`; `GET` returns `timeoutMs` / `builtinTimeoutMs` / `systemTimeoutMs`; `PUT` **merges** so headers and timeout never clobber each other |
| `src/sse/handlers/chat.js` | Resolves `requestTimeoutMs` once per request and passes it to `handleChatCore` |
| `open-sse/handlers/chatCore.js` | Forwards `requestTimeoutMs` to **both** `executor.execute()` call sites (initial + post-refresh retry) |
| `open-sse/executors/base.js` | `requestTimeoutMs ?? this.config?.timeoutMs ?? FETCH_CONNECT_TIMEOUT_MS` |
| `open-sse/executors/bedrock.js` | same expression |
| `open-sse/executors/freebuff.js` | same expression |
| `open-sse/executors/qoder.js` | same expression |
| `src/app/api/models/test/ping.js` | `resolveProbeBudgetMs()` — probe budget = effective + grace (all five fetch sites) |
| `src/app/(dashboard)/dashboard/profile/page.js` | System **Request Timeout** card (`updateRequestTimeout`) |
| `src/app/(dashboard)/dashboard/providers/[id]/CustomConfigCard.js` | Per-provider `Toggle` + integer input; card renders even without registry headers |

### Guarding tests

| Test | Guards |
|---|---|
| `tests/unit/request-timeout-foundation.test.js` | validator edge cases, normalization, precedence chain, probe grace, settings backfill/sanitization |
| `tests/unit/request-timeout-settings-api.test.js` | `PATCH /api/settings` set / coerce / reject / no-op |
| `tests/unit/request-timeout-override-api.test.js` | override set/clear/invalid/alias **and** header↔timeout merge preservation |
| `tests/unit/request-timeout-executor-precedence.test.js` | abort timing per precedence level **and** all four executors use the `??` chain |
| `tests/unit/request-timeout-probe-budget.test.js` | probe uses the resolved budget, not the old hardcoded 15 000 |
| `tests/unit/request-timeout-profile-card.test.js` | Profile card wiring + range validation |
| `tests/unit/request-timeout-provider-toggle.test.js` | toggle defaults OFF, input gated on ON, header-less card still renders |

### Merge-conflict resolution rules

1. The four executor timeout lines must keep `requestTimeoutMs ?? …`. Upstream
   may rewrite them as `this.config?.timeoutMs || FETCH_CONNECT_TIMEOUT_MS` —
   **keep the fork version**.
2. `chatCore.js` must keep `requestTimeoutMs` in **both** `executor.execute()`
   calls. Upstream adding a third call site needs the same parameter.
3. `overrides/route.js` must keep the **merge** semantics (`{ ...existing }`).
   A naive upstream rewrite that replaces the whole override object drops the
   user's custom headers.
4. `settingsRepo.js` must keep `requestTimeoutMs` in `DEFAULT_SETTINGS` and the
   `normalizeRequestTimeoutMs` call in `mergeWithDefaults`.
5. `ping.js` must not go back to `AbortSignal.timeout(15000)`.

### Known limitations

- Connection test (`/api/providers/[id]/test`, `testUtils.js`) still uses its own
  15 s cap — deliberately out of scope (ROADMAP REC-006).
- `qoder`, `bedrock` and `freebuff` executors do not consume
  `providerOverrides.headers` (pre-existing gap, unrelated to this feature); they
  do honor `requestTimeoutMs`.


Implemented once in `resolveEffectiveTimeoutMs()`. Semantics: **time to first

---

## 2. Other fork-only features (index)

Full detail for these lives in `AGENTS.md` §5; listed here so this file is the
complete index.

| Feature | Key files / markers |
|---|---|
| **Freebuff provider** | `open-sse/executors/freebuff.js`, `open-sse/providers/registry/freebuff.js`, `open-sse/services/usage/freebuff.js`, `src/lib/oauth/providers/freebuff.js`, `public/providers/freebuff.png`, registry + executor index entries |
| **Proxy-pool fitness** | `open-sse/services/proxyPoolFitness.js`, `open-sse/services/poolGeo.js`, `src/lib/network/poolEgressProbe.js`, `src/lib/network/stateSweeper.js`, `src/app/(dashboard)/dashboard/proxy-fitness/`, `src/app/api/proxy-pools/**` |
| **Docker hardening** | `Dockerfile` (digest-pinned `NODE_IMAGE`, tracked lockfile, `npm ci`, `HEALTHCHECK`, `verify-no-undef.mjs`), `.github/workflows/docker-publish.yml` |
| **npm-10 lockfile** | `package-lock.json`, `scripts/verify-lockfile-npm10.mjs` |
| **dompurify security override** | `package.json` `overrides.dompurify` + direct dependency at the same range (npm `ci` rejects a conflicting direct range) |
| **MIBP branding** | `README.md`, `docker-compose.yml`, `.env.example`, MIBP Edition link in `profile/page.js` |
| **Cline free-tier models** | `open-sse/providers/registry/cline.js` (`authModes: ["oauth","apikey"]`, `cline-free/*`), `open-sse/shared/clineAuth.js` |
| **Kiro identity in refresh logs** | `formatKiroAccountLabel` + `account` threading in `open-sse/services/tokenRefresh*`, `open-sse/executors/kiro.js`, `open-sse/services/kiroModels.js` |
| **Test data isolation** | `tests/setup/isolateDataDir.js`, `tests/unit/test-data-dir-isolation.test.js` |
| **Hidden providers excluded from Usage** | `!p.hidden` in `src/shared/utils/usageProviders.js` |

response headers**, not total stream duration and not TTFT.
