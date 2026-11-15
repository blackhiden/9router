# 9Router Roadmap

_Last updated: 2026-11-15_

> **Standing constraint:** 9Router must stay **lightweight** — single-node, small memory, no heavyweight runtime machinery, minimal dependencies, opt-in features only. Every planned item below is sized and scoped against that constraint; any item that would violate it is marked and requires explicit re-scoping before work starts.

## How to read this roadmap

- **Phase 0 / 1** = near-term hardening & polish. **Phase 2** = feature enablement. **Phase 3** = experience & ecosystem.
- Each part is a shippable increment (implementation + tests + docs in the same change).
- Status legend: 🟢 in progress · 🟡 planned · 🔵 investigating · ⚪ backlog · ✅ shipped · ⊘ skipped.
- After a part ships, update both this file and `session.md`.

---

## Phase 0 — Baseline (already shipping)

| Part | Title | Status |
|---|---|---|
| 0.1 | Core gateway: `/v1` OpenAI-compatible surface, chat/responses/models | ✅ |
| 0.2 | 40+ providers, 100+ models, registry + executors + translators | ✅ |
| 0.3 | RTK token saver (fail-open, pre-translate) | ✅ |
| 0.4 | Combo strategies: fallback / round-robin / fusion / capacity | ✅ |
| 0.5 | Quota tracking, OAuth refresh, usage analytics, cloud sync | ✅ |
| 0.6 | Dashboard, tray CLI, Docker/CLI distribution | ✅ |
| 0.7 | Docs: README (+5 i18n), CLAUDE.md, DOCKER.md, ARCHITECTURE.md, this roadmap | ✅ |

---

## Phase 1 — Near-Term Hardening & Lightweight Polish

### 1.1 Baseline test health 🟡

**Problem:** The committed vitest baseline is ~938 pass / ~64 fail by design (26 catalogued in `known-fails.txt`; `cloud/` tests can't run here; 2 timeouts/xAI). Raw runs can't be used to judge regressions.

**Plan:**
1. Keep `verify-no-regression.mjs` as the canonical gate; document it in `docs/` so new contributors don't get scared by red.
2. Opportunistically fix catalogued fails that are cheap and deterministic (no new dependencies).
3. Add a lightweight smoke suite (5–10 tests) exercising the public `/v1` surface with a stubbed provider, so CI gets a fast positive signal.

**Done means:** documented baseline procedure in `docs/TESTING.md`; smoke suite green on clean checkout; no new dev dependencies beyond what already exists (vitest).

### 1.2 Unified request-log viewing 🔵

**Problem:** `ENABLE_REQUEST_LOGS=true` writes deep `logs/` files but viewing them is manual.

**Plan:**
1. Investigate the cheapest read path (a small dashboard Logs tab that tails the last N KB per file — no new service, no polling daemon).
2. Add basic filtering (provider/model/status) if zero-cost.
3. Respect `OBSERVABILITY_ENABLED` gating.

**Done means:** logs viewable from dashboard without external tools; feature off and zero-cost when `ENABLE_REQUEST_LOGS=false`.

---

## Phase 2 — Feature Enablement (lightweight-scoped)

### 2.1 Deeper token-saving: RTK filter expansion 🟡

**Plan:**
1. Audit which popular tool outputs still lack a filter (e.g. `terraform plan`, `kubectl get -o yaml`, `npm ls`, JSON log blobs).
2. Add 2–4 new lossless filters following the fail-open RTK pattern.
3. Publish per-filter savings stats in the Token Saver dashboard page.

**Done means:** new filters shipped with tests; zero regression on existing filters (baseline snapshots updated intentionally).

### 2.2 Lightweight "combo budget guard" 🔵

**Problem:** Some users want a hard per-combo cost/month cap without per-provider config.

**Plan:**
1. Design a per-combo `budgetUsdPerMonth` field (opt-in, advisory).
2. Track spend from existing usage stats (already persisted) — no new machinery.
3. When exceeded, combo routes past the expensive members to cheaper/free ones (existing fallback path).

**Done means:** config field + dashboard toggle + tests; no new services/deps.

### 2.3 Provider registry hygiene automation 🔵

**Problem:** Registry index + display map are auto-generated but regeneration is manual scripts.

**Plan:**
1. Wrap `scripts/migrate-registry.mjs` / `injectDisplayToRegistry.mjs` into one `npm run registry:sync`.
2. Add a CI check that registry/display files are in sync (fail loudly on drift).
3. Document the workflow in `open-sse/AGENTS.md`.

**Done means:** one command syncs; CI catches drift; no runtime change.

### 2.4 Migration tooling for the SQLite layer 🟡

**Problem:** DB layer went from `db.json` to SQLite with a migration path, but user-facing import/export from older/db.json installs is not fully documented.

**Plan:**
1. Document the supported upgrade paths in README/DOCKER (including legacy `~/.9router/db.json`).
2. Add a one-shot `npm run db:migrate-legacy` help that converts old JSON state to SQLite where possible (opt-in, read-only on source).

**Done means:** documented, backed by tests; no behavior change for fresh installs.

### 2.5 Free-tier health radar 🔵

**Problem:** Free providers (Kiro, OpenCode Free, Vertex) occasionally change terms; users can't tell before a request fails.

**Plan:**
1. Add a lightweight "provider health" probe page in the dashboard (cheap, on-demand only — no background polling).
2. Show last-known status + stale timestamp for free/cheap providers.

**Done means:** manual refresh; no background jobs; no new deps.

### 2.6 Request Timeout — system default + per-provider override 🟡

**Domain:** *Request Timeout* — the connect / response-header budget for upstream provider calls. It spans several layers and is planned as one domain:

| Layer | Component |
|---|---|
| Persistence | `src/lib/db/repos/settingsRepo.js` (`DEFAULT_SETTINGS`, `mergeWithDefaults`, `updateSettings`) |
| Settings API | `src/app/api/settings/route.js` (GET/PATCH) |
| Dispatch | `src/sse/handlers/chat.js` → `open-sse/handlers/chatCore.js` → `open-sse/executors/*` |
| Model-test probe | `src/app/api/models/test/ping.js` (`pingModelByKind`), `src/app/api/models/test/route.js`, `src/app/api/providers/[id]/test-models/route.js` |
| Dashboard UI | `src/app/(dashboard)/dashboard/profile/page.js`, `src/app/(dashboard)/dashboard/providers/[id]/page.js` + `CustomConfigCard.js` |
| Merge safety | `docs/MERGE-PRESERVATION.md` (**does not exist yet — created by this plan**) |

#### Problem

Users cannot bound how long 9Router waits for an upstream provider. The only knobs today are environment variables and hardcoded registry values, neither reachable from the dashboard:

- `open-sse/config/runtimeConfig.js:64` — `FETCH_CONNECT_TIMEOUT_MS = envMs("FETCH_CONNECT_TIMEOUT_MS", 60 * 1000)`.
- `open-sse/executors/base.js:139` — `const timeoutMs = this.config?.timeoutMs || FETCH_CONNECT_TIMEOUT_MS;` (same pattern in `bedrock.js:129`, `freebuff.js:810`, `qoder.js:796`).
- `open-sse/providers/schema.js:61` — `timeoutMs: FETCH_CONNECT_TIMEOUT_MS` (skeleton, not wired to user config).
- Registry entries already carry per-provider values (`qoder.js:22` 120000, `nvidia.js:23` 90000, `ollama.js:51` 30000, …).
- The dashboard model-test probe hardcodes `AbortSignal.timeout(15000)` in `src/app/api/models/test/ping.js` (embedding, image, chat paths).

A slow or black-holed provider therefore either hangs for the full 60 s default or is capped at 15 s in the test probe, with no user control.

#### Confirmed requirements (from the feature description)

1. **Profile page** (`/dashboard/profile`) exposes a system-wide **Request Timeout** setting.
2. **Provider detail page** (`/dashboard/providers/[provider]`) exposes a per-provider **toggle**, **default OFF**.
   - OFF → the provider uses the system Request Timeout.
   - ON → an integer input appears; its value overrides the system Request Timeout for that provider.
3. The effective timeout applies to **user requests** and to **"Test model"** on the provider page.
4. The feature is documented in `docs/MERGE-PRESERVATION.md` so it survives `upstream` / MIBP merges.

#### Verified current behavior (evidence, not assumption)

| Fact | Evidence |
|---|---|
| Settings are a single JSON row merged with defaults; unknown keys are preserved | `settingsRepo.js:80-106` (`mergeWithDefaults`), `:114-127` (`updateSettings`, atomic read-merge-write) |
| `providerOverrides` already exists as `{ [providerId]: { headers } }` | `settingsRepo.js:69-70` |
| Chat dispatch already forwards `providerOverrides` for the resolved provider | `src/sse/handlers/chat.js:326,374` |
| Executor consumes only `providerOverrides.headers` | `open-sse/executors/base.js:133` |
| `executor.execute()` receives `providerOverrides` | `open-sse/handlers/chatCore.js:458` |
| The executor timeout covers **response headers only** — the timer is cleared once headers arrive | `base.js:139-157` (`clearTimeout(connectTimer)`) |
| Per-provider override API validates/normalizes **headers only** | `src/app/api/providers/[id]/overrides/route.js:28-59` |
| Provider page already renders a per-provider override card | `providers/[id]/page.js:1968` → `CustomConfigCard.js` |
| Model-test probe caps every request at 15 s | `src/app/api/models/test/ping.js:67,181` |
| Model-test probe calls back into the gateway (`/api/v1/chat/completions`), so it traverses the same executor path | `ping.js:168-182` |
| Connection test (`/api/providers/[id]/test`) uses its own 15 s cap | `src/app/api/providers/[id]/test/testUtils.js:539` |

#### Implementation decisions (proposed, grounded in the above)

- **D1 — Storage.** Add `requestTimeoutMs` to `DEFAULT_SETTINGS`; store the per-provider override inside the existing `providerOverrides[providerId]` object as `{ timeoutMs }`. No new table, no new repo, no migration — `mergeWithDefaults` already backfills missing keys.
- **D2 — Precedence.** `providerOverrides[provider].timeoutMs` → registry `transport.timeoutMs` → `FETCH_CONNECT_TIMEOUT_MS`. Resolved once in `src/sse/handlers/chat.js` and passed down, so executors stay provider-agnostic.
- **D3 — Semantics.** The value bounds *time to first response headers* (what `base.js` already implements), not total stream duration. Stream stall/TTFT limits (`STREAM_STALL_TIMEOUT_MS`, `STREAM_FIRST_CHUNK_TIMEOUT_MS`) stay separate.
- **D4 — Validation.** Integer milliseconds; reject non-integers, `<= 0`, and values above a documented ceiling. Validate at the API trust boundary (`/api/settings` PATCH and `/api/providers/[id]/overrides` PUT), mirroring the existing header validation style; the UI validates for UX only.
- **D5 — Model test.** `pingModelByKind` must derive its abort budget from the effective timeout instead of the hardcoded 15 s, otherwise a user raising the timeout above 15 s sees no effect on "Test model".
- **D6 — UI placement.** System setting goes in a new card on the Profile page next to the existing Network card (`profile/page.js:1571`). The per-provider toggle goes in `CustomConfigCard.js` (already the per-provider override surface) rather than a new component.

#### Open questions — RESOLVED 2026-11-15 (FEAT-001)

All five were answered before FEAT-003/FEAT-005 started, so no later task had
to guess. The single source of truth for the resulting constants and the
precedence chain is `open-sse/config/requestTimeout.js` (FEAT-002).

| # | Question | Decision | Rationale |
|---|---|---|---|
| 1 | Units and default | **Milliseconds**, default **60 000** (`REQUEST_TIMEOUT_DEFAULT_MS`) | Equal to today's `FETCH_CONNECT_TIMEOUT_MS` default, so a fresh install and every existing install behave byte-identically until a user sets a value. Consistent with `headroomTimeoutMs` / `pxpipeTimeoutMs`. |
| 2 | Allowed range | **1 000 – 600 000 ms**, integers only (`REQUEST_TIMEOUT_MIN_MS` / `REQUEST_TIMEOUT_MAX_MS`) | The floor stops a typo from failing every request; 600 s is above every registry value (`qoder` 120 000 is the largest). Rejected values return 400 and are never persisted. |
| 3 | Scope of "wait until provider replay" | **Time to first response headers only** — exactly what `base.js:139-157` already implements | Reuses the existing `connectTimer` + `clearTimeout` mechanism: smallest possible diff, no interaction with SSE translation. `STREAM_STALL_TIMEOUT_MS` and `STREAM_FIRST_CHUNK_TIMEOUT_MS` remain separate concerns. UI copy must say "first response", not "total request time". |
| 4 | Registry precedence | **User override wins**, even when lowering a registry value; order is `override → registry → system → default` | A user who explicitly sets a value on a specific provider means it. The UI shows the registry value as read-only helper text so lowering `qoder`'s 120 000 is a visible, deliberate act. |
| 5 | Connection test (`/api/providers/[id]/test`) | **Out of scope for §2.6** — keeps its own 15 s cap (`testUtils.js:539`) | Not part of the confirmed feature description, and that file has provider-specific branches that would widen the diff and the test surface. Recorded as a follow-up (REC-006) rather than silently changed. |

#### Tasks

| ID | Title | Status | Depends on |
|---|---|---|---|
| FEAT-001 | Resolve open questions 1–5 and record decisions | ✅ Done | — |
| FEAT-002 | Add `requestTimeoutMs` to settings defaults + validation helper | ✅ Done | FEAT-001 |
| FEAT-003 | Extend provider-override API to accept `timeoutMs` | ✅ Done | FEAT-002 |
| FEAT-004 | Resolve effective timeout in chat dispatch and thread it to executors | ✅ Done | FEAT-002 |
| FEAT-005 | Honor effective timeout in the model-test probe | ✅ Done | FEAT-004 |
| FEAT-006 | Profile page: system Request Timeout card | ✅ Done | FEAT-002 |
| FEAT-007 | Provider page: per-provider toggle + input in `CustomConfigCard` | ✅ Done | FEAT-003 |
| FEAT-008 | Create `docs/MERGE-PRESERVATION.md` and register the feature | ✅ Done | FEAT-001 |
| FEAT-009 | Tests (unit + route + regression) | ✅ Done (117 tests) | FEAT-002…FEAT-007 |
| FEAT-010 | Docs sync (`SPECIFICATION.md`, `ARCHITECTURE.md`, `SCHEMA.md`, `session.md`) | 🟡 Pending merge approval | FEAT-009 |

**FEAT-001 — Resolve open questions**
- Objective: lock units, default, range, semantics, precedence, and connection-test scope so later tasks have no ambiguity.
- Files affected: `docs/ROADMAP.md` (this section), `session.md`.
- Acceptance: each open question has a recorded decision or an explicit deferral.

**FEAT-002 — Settings default + validation helper**
- Objective: persist the system default and expose one shared validator.
- Files affected: `src/lib/db/repos/settingsRepo.js` (add `requestTimeoutMs` to `DEFAULT_SETTINGS`), new small helper (e.g. `src/shared/utils/requestTimeout.js`) exporting `MIN/MAX/DEFAULT` and `normalizeRequestTimeoutMs(value)`.
- Implementation details: `mergeWithDefaults` already backfills missing keys, so existing installs need no migration. Keep the helper dependency-free and importable from both `src/` and `open-sse/`.
- Acceptance: `getSettings()` returns `requestTimeoutMs` on a fresh DB and on a DB written before the feature; invalid values normalize to the default.
- Tests: unit test for `normalizeRequestTimeoutMs` (non-integer, `0`, negative, above ceiling, string digits, `null`).
- Verification: `cd tests && npx vitest run unit/<new>.test.js`.
- Risks: a too-low default would break slow providers — default must equal today's effective behavior.

**FEAT-003 — Provider-override API accepts `timeoutMs`**
- Objective: let the provider page persist a per-provider override.
- Files affected: `src/app/api/providers/[id]/overrides/route.js`.
- Implementation details: extend `normalizeOverride` to accept `timeoutMs` alongside `headers`; keep the "empty override → delete" rule; keep `resolveProviderAlias` canonicalization; return `timeoutMs` from GET. Do not weaken the existing header validation.
- Acceptance: `PUT { timeoutMs: 30000 }` persists under the canonical provider id; `PUT {}` clears it; invalid values return 400 with a message; header-only payloads behave exactly as before.
- Tests: route-level test covering set/clear/invalid/alias-id, plus a regression test that header-only PUT still works.
- Verification: `cd tests && npx vitest run unit/<new>.test.js`.
- Risks: `providerOverrides` is shared with headers — a careless write could drop `headers`. Preserve merge semantics.

**FEAT-004 — Resolve effective timeout in dispatch**
- Objective: make user requests honor the resolved timeout.
- Files affected: `src/sse/handlers/chat.js`, `open-sse/handlers/chatCore.js`, `open-sse/executors/base.js` (and the three executors that duplicate the pattern: `bedrock.js`, `freebuff.js`, `qoder.js`).
- Implementation details: compute `effectiveTimeoutMs` in `chat.js` from `chatSettings.requestTimeoutMs` and `providerOverrides[provider].timeoutMs`; pass it through `handleChatCore` → `executor.execute({ ..., timeoutMs })`; in executors use `timeoutMs ?? this.config?.timeoutMs ?? FETCH_CONNECT_TIMEOUT_MS`. Keep the existing `clearTimeout` behavior so the budget still covers headers only.
- Acceptance: with a provider override set, the abort fires at the override; with the toggle off, the system value applies; with neither, behavior is byte-identical to today.
- Tests: unit test on `BaseExecutor.execute` with a stubbed `proxyAwareFetch` that never resolves, asserting the abort timing for each precedence level (use fake timers).
- Verification: `cd tests && npx vitest run unit/<new>.test.js`.
- Risks: four executors duplicate the timeout line — missing one silently ignores the setting for that provider. Add a test that asserts all four read the passed value.

**FEAT-005 — Model-test probe honors the effective timeout**
- Objective: "Test model" reflects the configured timeout.
- Files affected: `src/app/api/models/test/ping.js`, `src/app/api/models/test/route.js`, `src/app/api/providers/[id]/test-models/route.js`.
- Implementation details: replace the hardcoded `AbortSignal.timeout(15000)` with the effective timeout for the model's provider (resolved from settings + overrides). Keep a sane floor so a misconfigured tiny value cannot make every test fail instantly.
- Acceptance: raising the timeout above 15 s lets a slow model pass; lowering it makes the probe fail earlier; default behavior unchanged.
- Tests: extend the `tests/unit/ping-reasoning-models-3010.test.js`-style coverage with a fake-timer abort assertion.
- Verification: `cd tests && npx vitest run unit/ping-reasoning-models-3010.test.js unit/<new>.test.js`.
- Risks: the probe calls back into the gateway, so both the probe abort and the executor timeout apply — the probe must not be the tighter of the two when the user raised the value.

**FEAT-006 — Profile page card**
- Objective: expose the system setting.
- Files affected: `src/app/(dashboard)/dashboard/profile/page.js`.
- Implementation details: new `Card` following the existing Network card pattern (`:1571`); load from the existing `fetch("/api/settings")` effect (`:103`); save via `PATCH /api/settings`; show inline success/error like `proxyStatus`; integer input with min/max from the shared helper.
- Acceptance: value persists across reload; invalid input is rejected client-side and server-side; no layout regression on mobile.
- Tests: manual UI check (no component-test harness exists in this repo).
- Verification: `npm run dev`, edit, reload, confirm `GET /api/settings` returns the value.
- Risks: the Profile page is large; keep the diff additive.

**FEAT-007 — Provider page toggle + input**
- Objective: per-provider override, default OFF.
- Files affected: `src/app/(dashboard)/dashboard/providers/[id]/CustomConfigCard.js` (and its render site `page.js:1968` if props change).
- Implementation details: `Toggle` (already imported in `page.js`) + integer `Input`; OFF hides the input and clears the override; ON shows the input pre-filled with the system default; save through the existing `PUT /api/providers/[id]/overrides`; reuse `useNotificationStore` for feedback.
- Acceptance: toggle defaults OFF for every provider; ON + save persists; OFF + save clears; the card still renders for providers with no registry headers (today it returns `null` when there is nothing to customize — that early return must be relaxed for the timeout control).
- Tests: manual UI check; route behavior covered by FEAT-003.
- Verification: `npm run dev`, toggle on/off, confirm `GET /api/providers/<id>/overrides`.
- Risks: the `return null` guard at `CustomConfigCard.js:87` currently hides the card for providers without headers — the timeout control must still be reachable.

**FEAT-008 — `docs/MERGE-PRESERVATION.md`**
- Objective: make the feature survive upstream/MIBP merges.
- Files affected: new `docs/MERGE-PRESERVATION.md`; cross-reference from `AGENTS.md` §5 table and `docs/CODE_GRAPH.md` documentation list.
- Implementation details: one entry per fork-only feature with: feature name, domain, key files/symbols, settings keys, tests that guard it, and merge-conflict resolution rule (fork-priority). Register Request Timeout as the first entry; list the existing fork features from `AGENTS.md` §5 so the document is the single index.
- Acceptance: the document names every file FEAT-002…FEAT-007 touches, plus the guarding tests.
- Verification: read-back; confirm every referenced path exists.

**FEAT-009 — Tests**
- Objective: prove precedence, validation, and no regression.
- Files affected: `tests/unit/*.test.js` (new files); `tests/__baseline__/known-fails.txt` only if a pre-existing failure is touched (never add regressions).
- Coverage required: validator edge cases; override API set/clear/invalid/alias; executor precedence (override → registry → env) with fake timers; model-test probe budget; regression that a request with no override behaves as before.
- Verification: `cd tests && npx vitest run` then `node tests/__baseline__/verify-no-regression.mjs`; `node scripts/verify-no-undef.mjs`.
- Risks: the suite is not all-green by design (`docs/TESTING.md` §2) — judge only new failures.

**FEAT-010 — Documentation sync**
- Objective: keep authoritative docs truthful.
- Files affected: `docs/SPECIFICATION.md` (§2.6 dashboard / §6 edge cases), `docs/ARCHITECTURE.md` (timeout resolution in the request lifecycle), `SCHEMA.md` (`settings` JSON keys), `session.md`.
- Acceptance: each document states the resolved precedence and the units; `CHANGELOG.md` is **not** edited (fork rule, `CONTRIBUTING.md`).

#### Feature-level acceptance criteria

1. A fresh install has a system Request Timeout and every provider toggle OFF.
2. With the toggle OFF, a provider request aborts at the system value.
3. With the toggle ON and a value set, that provider aborts at the override; other providers are unaffected.
4. "Test model" on the provider page uses the same effective value.
5. Invalid input (non-integer, `<= 0`, above ceiling) is rejected by the API with a 4xx and a message, and never persisted.
6. Existing installs upgrade with no migration step and no behavior change until a value is set.
7. `docs/MERGE-PRESERVATION.md` lists the feature and its guarding tests.

#### Risks and mitigations

| Risk | Mitigation |
|---|---|
| Four executors duplicate the timeout expression; one is missed | FEAT-004 test asserts all four honor the passed value |
| A very low value makes every request fail | Server-side floor + UI min; default equals today's behavior |
| `providerOverrides` write drops existing `headers` | Merge, never replace; regression test in FEAT-003 |
| Model-test probe stays capped at 15 s | FEAT-005 explicitly derives the probe budget |
| Upstream merge deletes the feature | FEAT-008 + `AGENTS.md` §5 entry |
| Confusing semantics (headers vs full stream) | D3 + UI helper text; open question 3 resolved in FEAT-001 |

---

## Phase 3 — Experience & Ecosystem (lightweight-constrained)

### 3.1 Improved CLI launcher onboarding 🟡

**Plan:**
1. Guided first-run (detect platform, ask for data dir, open dashboard, print quick-start config snippets for the 3 most common tools).
2. `9router status` command (checks port/health/MITM/tunnel state).
3. Keep it a single-file addition in `cli/`; no new runtime deps.

**Done means:** first-run flow + status command tested; `cli/` bundle stays slim.

### 3.2 Stable machine-id / key migration assistant 🔵

**Problem:** `API_KEY_SECRET`/`MACHINE_ID_SALT` defaults are shared examples; changing them later changes generated keys/ids.

**Plan:**
1. Document the semantics + migration (regenerate keys, no data loss).
2. Add a dashboard hint when defaults are detected in production.

**Done means:** documentation + warning; no code path complexity added.

### 3.3 Community docs & recipe library ⚪

**Plan:**
1. Grow `docs/` with provider-specific recipes, combo templates, and troubleshooting-from-the-field.
2. Link from README; keep `session.md`/docs synchronized.

**Done means:** a curated recipe set; no code impact.

### 3.4 Explore embedding the `open-sse` engine as a standalone library ⚪

**Plan:**
1. Investigate publishing `open-sse` (the provider-agnostic engine) as its own npm package with a stable API.
2. Would let other tools reuse routing/translation without the dashboard.

**Done means:** investigation note with exit criteria; publish only if it adds no maintenance burden.

---

## Explicitly Out of Scope (lightweight constraint)

- Cluster/HA modes, multi-node storage backends.
- Heavy analytics/ML pipelines, model fine-tuning, inference hosting.
- Managed cloud control plane (the local process is the product).
- Any background daemon that runs when not explicitly enabled.
- Introducing new non-optional dependencies.

## Recommendations (new, from the 2026-08-16 documentation pass)

1. **Adopt `session.md`** in this repo as the project-continuity log (create it); currently absent.
2. **Add `docs/TESTING.md`** referencing the real baseline procedure (see 1.1) so the ~64 committed failures stop being mistaken for regressions.
3. **Refresh ARCHITECTURE.md periodically** — `CLAUDE.md` notes it's already stale in the persistence section; treat docs as equal citizens of each PR.
4. **Keep the `open-sse` ↔ `src/sse` boundary explicit** in code review so the engine stays usable standalone.

## Feature Recommendations for User Review

Recommendations below are **proposals, not requirements**. They are not part of the confirmed scope of §2.6 until explicitly accepted. Each has a technical rationale and trade-offs.

### REC-001: Bound the timeout to response headers, not the whole stream

**Category:** Architecture / Semantics

**Recommendation:** Keep the setting meaning "time to first response headers" (what `base.js:139-157` already implements) and leave stream stall/TTFT limits (`STREAM_STALL_TIMEOUT_MS`, `STREAM_FIRST_CHUNK_TIMEOUT_MS`) as separate concerns.

**Reasoning:** The executor already clears the connect timer once headers arrive. Reusing that mechanism is the smallest change and avoids re-implementing streaming budgets.

**Expected Benefits:** Minimal diff; no interaction with SSE translation; predictable behavior for streaming providers.

**Trade-offs:** A user who expects "total request time" will see long streams still run. Needs clear UI helper text.

**Implementation Impact:** `open-sse/executors/base.js`, `bedrock.js`, `freebuff.js`, `qoder.js`; UI copy in FEAT-006/FEAT-007.

**Priority:** High

**Status:** Pending User Review

### REC-002: Store the per-provider override inside `providerOverrides`

**Category:** Data modeling

**Recommendation:** Extend the existing `providerOverrides[providerId]` object with a `timeoutMs` field instead of adding a new settings key or table.

**Reasoning:** `providerOverrides` is already threaded from `src/sse/handlers/chat.js:374` through `chatCore.js:458` into `executor.execute()`. Reusing it avoids a second lookup and a second write path.

**Expected Benefits:** No schema/migration change; one canonical override surface; the provider page already renders this card.

**Trade-offs:** The override API must merge, not replace, to avoid dropping `headers` — needs a regression test.

**Implementation Impact:** `src/app/api/providers/[id]/overrides/route.js`, `settingsRepo.js`.

**Priority:** High

**Status:** Pending User Review

### REC-003: Derive the model-test probe budget from the effective timeout

**Category:** Correctness / UX

**Recommendation:** Replace the hardcoded `AbortSignal.timeout(15000)` in `src/app/api/models/test/ping.js` with the effective timeout for the model's provider.

**Reasoning:** The description says the setting applies "while testing model". If the probe stays at 15 s, raising the timeout has no visible effect on the very surface the user is configuring.

**Expected Benefits:** The setting behaves consistently between live traffic and the test button.

**Trade-offs:** A very large timeout makes a failing test take that long to report. Keep a sane floor and surface the elapsed time.

**Implementation Impact:** `ping.js`, `src/app/api/models/test/route.js`, `src/app/api/providers/[id]/test-models/route.js`.

**Priority:** High

**Status:** Pending User Review

### REC-004: Centralize the duplicated timeout expression

**Category:** Maintainability

**Recommendation:** Add a single helper (e.g. `resolveUpstreamTimeoutMs({ overrideMs, registryMs })`) used by `base.js`, `bedrock.js`, `freebuff.js`, and `qoder.js` instead of repeating `this.config?.timeoutMs || FETCH_CONNECT_TIMEOUT_MS`.

**Reasoning:** The expression is duplicated in four files; a missed site silently ignores the user setting for that provider.

**Expected Benefits:** One precedence rule; easier to test; fewer merge conflicts.

**Trade-offs:** Touches four executors; must keep the `??` vs `||` distinction so an explicit `0`/`null` does not fall through unexpectedly.

**Implementation Impact:** `open-sse/executors/*`, new shared helper.

**Priority:** Medium

**Status:** Pending User Review

### REC-005: Show the effective value in the provider UI

**Category:** UX

**Recommendation:** In `CustomConfigCard.js`, when the toggle is OFF, display the resolved value (registry or system) as read-only helper text, and warn when the user's override is lower than the registry value.

**Reasoning:** Registry values like `qoder` 120 000 ms exist for a reason; silently lowering them is surprising.

**Expected Benefits:** Users understand what value is actually in force.

**Trade-offs:** Requires reading the registry transport value on the client or returning it from the override GET (the GET already returns `builtinHeaders`; a parallel `builtinTimeoutMs` is a small addition).

**Implementation Impact:** `src/app/api/providers/[id]/overrides/route.js` (GET), `CustomConfigCard.js`.

**Priority:** Medium

**Status:** Pending User Review

### REC-006: Include the connection test in scope

**Category:** Scope / Consistency

**Recommendation:** Apply the same effective timeout to `/api/providers/[id]/test` (`testUtils.js:539`, currently a fixed 15 s).

**Reasoning:** The description mentions "testing model" but not "testing connection"; both are provider probes on the same page and users will expect them to agree.

**Expected Benefits:** One mental model for all provider probes.

**Trade-offs:** Widens the diff into `testUtils.js`, which has provider-specific branches; slightly more test surface.

**Implementation Impact:** `src/app/api/providers/[id]/test/testUtils.js`.

**Priority:** Low

**Status:** Pending User Review

## How to Influence This Roadmap

Open an issue or PR against this repo. The maintainers prioritize items by: (1) does it serve "route + save tokens + never stop coding"? (2) does it stay lightweight? (3) is it well-scoped and testable?