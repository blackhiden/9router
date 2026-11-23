# Code Graph — 9Router (MIBP Fork)

High-level module map, request flow, and package boundaries.

**Last Updated:** 2026-11-15  
**Baseline Commit:** `358f195f90267ab4f7efcbb864d765ddfd44342a` (2026-11-15 16:57:42 +0700)  
**Commit Message:** "docs: move CODE_GRAPH.md to docs/ directory for organization"

> **Note for Future Scans:** This document reflects the codebase state at the commit above. When updating, scan changes since this commit to identify new modules, removed files, or structural changes.

## Published Packages & Tooling

- **Root (`9router-app`)**: Next.js 15 (Canary) dashboard + `/v1/*` API gateway (`custom-server.js`, `next.config.mjs`, `src/`, `open-sse/`).
- **`cli/` (`9router`)**: Separate CLI launcher & tray package (`cli/cli.js`, `cli/src/cli/`, `cli/hooks/`, `cli/scripts/`).
- **`tests/`**: Independent Vitest ESM package (`tests/vitest.config.js`, `tests/setup/isolateDataDir.js`, `tests/unit/`, `tests/translator/`, `tests/__baseline__/`).
- **`scripts/`**: Lockfile guard (`verify-lockfile-npm10.mjs`), undefined-identifier gate (`verify-no-undef.mjs`), standalone copy (`copy-standalone-assets.mjs`), registry scripts (`migrate-registry.mjs`, `injectDisplayToRegistry.mjs`), and baseline realigner.

## Request & Runtime Flow

```text
Client / CLI Tool
  │
  ▼
custom-server.js (TCP client IP normalization; strips untrusted X-Forwarded-For)
  │
  ▼
src/dashboardGuard.js (PUBLIC_PREFIXES, PUBLIC_API_PATHS, PROTECTED_API_PATHS, LOCAL_ONLY_PATHS)
  │
  ├─► Public compatibility routes (next.config.mjs rewrites /v1/*, /v1beta/*, /codex/*, /responses/*, /systemone/*)
  │     │
  │     ▼
  │   src/app/api/v1/* & src/app/api/v1beta/*
  │     │  (chat, responses, messages, models, models/info, audio/voices, audio/speech,
  │     │   audio/transcriptions, images, embeddings, search, web, videos, systemone)
  │     ▼
  │   src/sse/handlers/* + src/sse/services/{keyAccess,model,auth,tokenRefresh}.js
  │     │
  │     ▼
  │   open-sse/handlers/{chatCore,embeddingsCore,imageGenerationCore,ttsCore,sttCore,searchCore}.js
  │     ├─► open-sse/rtk/* (fail-open tool_result / prompt compression)
  │     ├─► open-sse/translator/* (format detection & OpenAI-pivot / direct translation)
  │     └─► open-sse/executors/* (BaseExecutor + provider executors + proxyAwareFetch)
  │
  └─► Dashboard APIs (src/app/api/*) & UI (src/app/(dashboard)/*)
        │
        ▼
      src/lib/* (db/repos, oauth, network proxy fitness, ttsVoices, updateNotifier)
        │
        ▼
      ${DATA_DIR}/db/data.sqlite
```

## Module Map

### Core Application (`src/`)

- **`src/instrumentation.js`**: Server startup hooks — console log buffer, `open-sse/providers/catalogOverride.js`, `src/lib/modelCaps/overrides.js`, and `src/lib/modelCatalog/sync.js`.

- **`src/app/`**: Next.js App Router structure
  - `(dashboard)/`: Protected dashboard UI (providers, combos, keys, usage, settings, proxy-fitness, etc.)
  - `api/`: REST API routes (auth, providers, models, combos, keys, usage, oauth, proxy-pools, system, etc.)
  - `api/v1/` & `api/v1beta/`: OpenAI-compatible public endpoints (chat, completions, models, audio, images, embeddings, search, web)

- **`src/sse/`**: App-side gateway bridge
  - `handlers/*`: Route handlers for `/v1/*` endpoints
  - `services/keyAccess.js`: Per-key allow-list and `combosOnly` checks
  - `services/model.js`: Model resolution and validation
  - `services/auth.js`: Authentication helpers
  - `services/tokenRefresh.js`: Token refresh orchestration
  - `services/systemoneRouter.js`: SystemOne routing logic
  - `services/antigravityQuota.js`: Antigravity quota tracking
  - `services/backgroundTokenRefresh.js`: Background token refresh scheduler
  - `utils/logger.js`: SSE logger utilities

- **`src/lib/`**: Application services and utilities
  - `db/`: SQLite database layer (`driver.js`, `schema.js`, `migrate.js`, `migrations/`, `repos/*`)
  - `oauth/`: OAuth 2.0 flows (`providers/`, `services/`, `providerHelpers.js`, constants)
  - `network/`: Proxy and network utilities
    - `connectionProxy.js`: Proxy pool selection (integrates with `proxyPoolFitness`)
    - `proxyTest.js`: Proxy connection testing
    - `poolEgressProbe.js`: Background egress IP/geo probe (fork-specific)
    - `stateSweeper.js`: Periodic state sweeper (fork-specific)
  - `modelCaps/overrides.js`: Dashboard-editable capability overrides
  - `modelCatalog/sync.js`: Remote catalog sync logic
  - `ttsVoices.js`: TTS voice-listing service (direct use, no HTTP self-fetch)
  - `updateNotifier.js`: Fork git-tag update checker & SSE broadcaster
  - Other services: auth, headroom, mcp, pxpipe, qoder, tunnel, updater

- **`src/shared/`**: Cross-cutting code (server + client)
  - `constants/`: `providers.js`, `models.js`, `keyAccess.js`, `monaco.js`
  - `utils/`: `usageProviders.js`, `machineId.js`, `ssrfGuard.js`
  - `components/`: `ModelSelectModal.js`, `UsageStats.js`, `OAuthModal.js`, `UpdateNotificationPopup.js`
  - `hooks/`: `useModelCaps.js`

- **`src/mitm/`**: Local MITM proxy for CLI tool interception

- **`src/dashboardGuard.js`**: Auth guard (PUBLIC_PREFIXES, PROTECTED_API_PATHS, LOCAL_ONLY_PATHS)

### Provider Engine (`open-sse/`)

Standalone provider execution engine, reusable across environments.

- **`open-sse/config/`**: All configuration constants
  - `providers.js`: Provider metadata (PROVIDERS object)
  - `providerModels.js`: Provider → model mappings, alias matrix
  - `runtimeConfig.js`: Timeouts, retry policies, token limits
  - `appConstants.js`: OAuth endpoints, AG headers, tool defaults
  - `awsConstants.js`: AWS EventStream, SigV4, Bedrock
  - `ttsModels.js`: TTS model configs and voice lists

- **`open-sse/providers/`**: Provider registry
  - `registry/`: One file per provider (100+ providers: freebuff, anthropic, openai, gemini, kiro, codex, cline, trae, zed, windsurf, devin-cli, etc.)
  - `index.js`: Compiled registry (auto-generated imports from `registry/index.js`)
  - `capabilities.js`: Model capability resolution
  - `pricing.js`: Provider pricing metadata
  - `catalogOverride.js`: Remote catalog override loader
  - `customCaps.js`: Dashboard-editable capability keys

- **`open-sse/executors/`**: Provider execution logic
  - `base.js`: `BaseExecutor` class (URL resolution, headers, retry, proxy)
  - `default.js`: `DefaultExecutor` for OpenAI-compatible providers
  - `index.js`: Executor registry (maps provider IDs, falls back to DefaultExecutor)
  - Provider-specific executors: `freebuff.js` (fork), `antigravity.js`, `azure.js`, `bedrock.js`, `kiro.js`, `codex.js`, `cursor.js`, `gemini-cli.js`, `gemini-web.js`, `grok-cli.js`, `grok-web.js`, `github.js`, `iflow.js`, `trae.js`, `zed.js`, `windsurf.js`, `devin-cli.js`, web scrapers, etc.

- **`open-sse/handlers/`**: Per-modality core handlers
  - `chatCore/`: Chat completion (streaming/non-streaming, pool-scoped retry)
  - `embeddingsCore.js`, `imageGenerationCore.js`, `ttsCore.js`, `sttCore.js`, `searchCore.js`
  - `ttsProviders/`: TTS adapters (edgeTts, localDevice, elevenlabs, gemini, etc.)

- **`open-sse/translator/`**: Format conversion
  - `index.js`: Translation registry
  - `formats.js` + `formats/`: Format detection (OpenAI, Claude, Gemini, etc.)
  - `request/`, `response/`: Translators (`<from>-to-<to>.js`)
  - `schema/`: Shared enums (ROLE, CLAUDE_BLOCK, GEMINI_PART)
  - `concerns/`: Shared logic (toolCall, thinking, mediaBlocks)

- **`open-sse/services/`**: Core services
  - `proxyPoolFitness.js`: Pool fitness registry (fork-specific)
  - `poolGeo.js`: Pool egress geo cache (fork-specific)
  - `tokenRefresh.js`, `tokenRefresh/providers.js`: Token refresh
  - `usage/`: Per-provider usage fetchers (freebuff, kiro, antigravity, etc.)
  - `*Models.js`: Live model catalogs (kiroModels, cursorModels, qoderModels, commandCodeModels, grokCliModels)
  - `projectId.js`: Google Cloud project ID resolution
  - `mediaLaneSupport.js`: Media lane rejection tracking

- **`open-sse/shared/`**: Shared utilities
  - `kiroIdentity.js`: Kiro identity headers (fork-specific)
  - `clineAuth.js`: Cline/ClinePass auth product headers
  - `commandCodeHeaders.js`: CommandCode auth
  - `zedAuth.js`: Zed auth chain

- **`open-sse/rtk/`**: Request Toolkit (tool_result compression, prompt truncation)

- **`open-sse/utils/`**: Utilities
  - `proxyFetch.js`: Proxy-aware fetch (TLS ECDH curve default)
  - `awsEventStream.js`: AWS EventStream parsing
  - `awsSigV4.js`: AWS SigV4 signing
  - `opencodeFingerprint.js`: OpenCode free-tier tool fingerprinting
  - `logger.js`, `sessionManager.js`

### CLI (`cli/`)

Separate npm package (`9router`).

- **`cli/cli.js`**: Main launcher (server process management, PID file, tray mode, update checks)
- **`cli/src/cli/`**: Command implementations (`commands/`, `tray/`, `utils/`)
- **`cli/hooks/`**: Installation hooks (`postinstall.js`, `trayRuntime.js`)
- **`cli/scripts/`**: Build scripts (`build-cli.js`, `build-tray-menu.js`)
- **`cli/package.json`**: Does NOT bundle better-sqlite3/sql.js (avoids Windows EBUSY on global updates)

### Tests (`tests/`)

Independent Vitest ESM package.

- **`tests/vitest.config.js`**: Vitest configuration
- **`tests/setup/isolateDataDir.js`**: Data directory isolation (prevents writes to `~/.9router`)
- **`tests/unit/`**: 100+ unit tests (providers, executors, translators, services, etc.)
- **`tests/translator/`**: Translator tests (request/response format conversion)
- **`tests/__baseline__/`**: Baseline snapshots
  - `verify-providers.mjs`, `verify-oauth-urls.mjs`, `verify-alias.mjs`: Verifiers
  - `providers-baseline.json`, `oauth-urls-baseline.json`, `alias-baseline.json`: Snapshots

### Scripts (`scripts/`)

- **`verify-lockfile-npm10.mjs`**: Enforces npm 10 lockfile (checks `@emnapi/*` entries)
- **`verify-no-undef.mjs`**: Enforces zero undefined identifiers (ESLint `no-undef`)
- **`copy-standalone-assets.mjs`**: Copies assets for standalone builds
- **`migrate-registry.mjs`**: Regenerates `open-sse/providers/registry/index.js`
- **`injectDisplayToRegistry.mjs`**: Injects display names into registry
- **`buildTrayArm64.js`**: Builds arm64 macOS tray binary
- **`realign-*.js`**: Baseline realigner scripts

### Docker (`Dockerfile`, `docker-compose.yml`)

- **`Dockerfile`**: Multi-stage build (digest-pinned `node:22-alpine`, npm 10.9.8, `npm ci`, `HEALTHCHECK`) (fork-specific)
- **`docker-compose.yml`**: Docker Compose (MIBP branding)
- **`.github/workflows/deploy.yaml`**: Docker build/push (GHCR, multi-platform) (fork-specific)

### Database (`${DATA_DIR}/db/data.sqlite`)

SQLite database, managed via `src/lib/db/`. Schema includes:
- `providerConnections`: Provider OAuth/API-key credentials
- `apiKeys`: API keys for public endpoints
- `combos`: Model combos (fallback chains)
- `settings`: Application settings (including `proxyPoolFitness` snapshot)
- `usage`, `proxyPools`, `customModels`, `providerTags`, `modelCapabilityOverrides`

## Fork-Specific Features (MIBP Edition)

The following features are MIBP fork additions, not present in upstream `decolua/9router`:

1. **Freebuff Provider**
   - Files: `open-sse/executors/freebuff.js`, `open-sse/providers/registry/freebuff.js`, `open-sse/services/usage/freebuff.js`, `src/lib/oauth/providers/freebuff.js`, `public/providers/freebuff.png`
   - Claude Fable 5.1 sessions with quota (5 runs/session, 2000 global cap/day)
   - Idle session eviction, limited-IP pool rotation cooldown

2. **Proxy Pool Fitness**
   - Files: `open-sse/services/proxyPoolFitness.js`, `open-sse/services/poolGeo.js`, `src/lib/network/poolEgressProbe.js`, `src/lib/network/stateSweeper.js`, `src/app/(dashboard)/dashboard/proxy-fitness/`, `src/app/api/proxy-pools/**`
   - Pool-scoped error tracking (5-min cooldowns per `provider::model`)
   - Background egress IP/geo probe (4-endpoint chain)
   - Dashboard UI for viewing/clearing fitness marks
   - Persistent state in SQLite `settings.proxyPoolFitness`

3. **Kiro Identity Centralization**
   - File: `open-sse/shared/kiroIdentity.js`
   - `KIRO_IDE_VERSION = "1.4.154"`, `buildKiroIdentityHeaders(credentials, client)`
   - SHA-256 hashed machine ID (no raw credentials in User-Agent)

4. **Docker Hardening**
   - Digest-pinned `node:22-alpine`, committed `package-lock.json` (npm 10.9.8)
   - `npm ci`, `HEALTHCHECK` against `/api/health`
   - `.github/workflows/deploy.yaml` publishes to GHCR (`mhiqrambhrng/9router-mibp-version`)

5. **DOMPurify Security Override**
   - `package.json`: `overrides.dompurify: "^3.2.5"` + direct dependency
   - Ensures Monaco Editor's CDN copy matches overridden version

6. **Cline Free-Tier Models**
   - `open-sse/providers/registry/cline.js`: `authModes: ["oauth", "apikey"]`
   - Free models: Muse Spark 1.3, DeepSeek V4 Flash, GLM 5.3 Flash, Solar Pro 4, LongCat 2.0, Laguna S 2.1
   - `open-sse/shared/clineAuth.js`: `isApiKey` detection, `X-Product` header

7. **MIBP Branding**
   - `README.md`, `docker-compose.yml`, dashboard profile page

8. **TLS ECDH Curve Default**
   - `open-sse/utils/proxyFetch.js`: Default `X25519:prime256v1:secp384r1`
   - Override: `NINEROUTER_TLS_ECDH_CURVE` env var

9. **Update Notifier**
   - `src/lib/updateNotifier.js`: Fork git-tag update checker, SSE broadcaster

10. **Hidden Provider Filtering**
    - `src/shared/utils/usageProviders.js`: Filters `!p.hidden` (prevents `devin-cli`, `mimo-free` from Usage)

## Key Architectural Patterns

1. **BaseExecutor Pattern**: Provider executors inherit from `BaseExecutor`, override `getBaseUrls`, `buildHeaders`, `buildUrl`, `execute`. `DefaultExecutor` handles OpenAI-compatible providers.

2. **Translator Registry**: Request/response translators registered via `register(...)` in `open-sse/translator/index.js`. Format detection is automatic.

3. **Repository Pattern**: Database access through `src/lib/db/repos/*` (e.g., `providerConnectionRepo`, `apiKeyRepo`, `settingsRepo`).

4. **Provider Registry**: One file per provider in `open-sse/providers/registry/*.js`, auto-imported via `registry/index.js` (regenerated by `scripts/migrate-registry.mjs`).

5. **Proxy Pool Integration**: `src/lib/network/connectionProxy.js` selects pools, `open-sse/services/proxyPoolFitness.js` tracks failures, `open-sse/handlers/chatCore.js` retries through next pool on `poolScoped` errors.

6. **Token Refresh**: Background scheduler in `src/sse/services/backgroundTokenRefresh.js`, per-provider logic in `open-sse/services/tokenRefresh/providers.js`.

7. **Live Model Catalogs**: Cursor, Cline, ClinePass, Kiro, Qoder, CommandCode, Grok CLI fetch live model lists (used by `ModelSelectModal`).

8. **Data Isolation**: Tests use `tests/setup/isolateDataDir.js` to create throwaway temp dirs, preventing writes to `~/.9router` during `npx vitest run`.

## Dependencies of Note

- **Next.js**: 15.0.1-canary.12 (App Router, React 19.1 RC)
- **better-sqlite3**: Native SQLite driver (not bundled in CLI to avoid Windows EBUSY)
- **sql.js**: Pure JS SQLite fallback
- **undici**: 8.x (happy-eyeballs, HTTP/2)
- **jose**: JWT signing/verification (Vertex SA tokens)
- **dompurify**: 3.2.5+ (security override)
- **monaco-editor**: 0.57.0 (pinned CDN loader copy)

## Documentation

- **`AGENTS.md`**: Fork guardrails (lockfile, data isolation, hidden providers, etc.)
- **`docs/ARCHITECTURE.md`**: Detailed architecture, security model
- **`docs/SPECIFICATION.md`**: Feature specifications
- **`docs/ROADMAP.md`**: Feature roadmap
- **`docs/TESTING.md`**: Testing strategy
- **`docs/MERGE-PRESERVATION.md`**: Fork-only feature index + merge-conflict rules
- **`session.md`**: Session continuity (objective, decisions, discoveries)
- **`CHANGELOG.md`**: Release notes (mirrors upstream)
- **`CONTRIBUTING.md`**: Contribution guidelines
- **`CLAUDE.md`**: Claude-specific guidance
- **`DOCKER.md`**: Docker deployment guide
- **`SCHEMA.md`**: Database schema
- **`README.md`**: Fork README (MIBP branding)

---

**Maintenance Notes:**

- After touching provider registry / aliases / OAuth URLs, run `tests/__baseline__/verify-*.mjs`.
- After dependency changes, regenerate lockfile with npm 10: `npx -y npm@10.9.8 install --package-lock-only && node scripts/verify-lockfile-npm10.mjs`.
- After code changes, run `node scripts/verify-no-undef.mjs` to catch undefined identifiers.
- Keep fork features (§ Fork-Specific Features) intact during upstream merges (see `AGENTS.md` §5).
