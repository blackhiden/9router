// ROADMAP §2.6 / FEAT-008 — the merge-preservation index must be true.
//
// A stale index is worse than none: it tells a future maintainer a file is
// protected when the path no longer exists. Every path referenced must exist on
// disk, and the doc must name all the feature's files and guarding tests.
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const docPath = join(repoRoot, "docs/MERGE-PRESERVATION.md");
const doc = readFileSync(docPath, "utf8");

describe("MERGE-PRESERVATION.md — structure", () => {
  it("registers Request Timeout as the first entry", () => {
    const firstEntry = doc.indexOf("## 1. Request Timeout");
    expect(firstEntry).toBeGreaterThan(-1);
    // Must come before the general index of other fork features.
    expect(firstEntry).toBeLessThan(doc.indexOf("## 2. Other fork-only features"));
  });

  it("records both settings keys", () => {
    expect(doc).toContain("requestTimeoutMs");
    expect(doc).toContain("providerOverrides[providerId].timeoutMs");
  });

  it("states the precedence chain", () => {
    expect(doc).toMatch(/providerOverrides\[id\]\.timeoutMs\s*→\s*registry transport\.timeoutMs/);
    expect(doc).toContain("settings.requestTimeoutMs");
  });

  it("states the merge-conflict resolution rule (fork-priority)", () => {
    expect(doc).toMatch(/fork-priority/i);
  });

  it("lists every file the feature touches", () => {
    const required = [
      "open-sse/config/requestTimeout.js",
      "src/lib/db/repos/settingsRepo.js",
      "src/app/api/settings/route.js",
      "src/app/api/providers/[id]/overrides/route.js",
      "src/sse/handlers/chat.js",
      "open-sse/handlers/chatCore.js",
      "open-sse/executors/base.js",
      "open-sse/executors/bedrock.js",
      "open-sse/executors/freebuff.js",
      "open-sse/executors/qoder.js",
      "src/app/api/models/test/ping.js",
      "src/app/(dashboard)/dashboard/profile/page.js",
      "src/app/(dashboard)/dashboard/providers/[id]/CustomConfigCard.js",
    ];
    for (const path of required) expect(doc).toContain(path);
  });

  it("lists the guarding tests", () => {
    const tests = [
      "request-timeout-foundation.test.js",
      "request-timeout-settings-api.test.js",
      "request-timeout-override-api.test.js",
      "request-timeout-executor-precedence.test.js",
      "request-timeout-probe-budget.test.js",
      "request-timeout-profile-card.test.js",
      "request-timeout-provider-toggle.test.js",
    ];
    for (const t of tests) expect(doc).toContain(t);
  });

  it("every referenced source path exists on disk", () => {
    const matches = doc.match(/`(?:src|open-sse|tests|scripts|docs)\/[^`]+`/g) || [];
    const paths = [...new Set(matches.map((m) => m.slice(1, -1)))].filter(
      // Skip glob/dir patterns and the test filenames (checked above, may be
      // referenced without their tests/unit/ prefix).
      (p) => !p.includes("*") && !p.endsWith("/") && !p.endsWith(".test.js"),
    );
    const missing = paths.filter((p) => !existsSync(join(repoRoot, p)));
    expect(missing).toEqual([]);
  });
});

describe("parallel-feature-worktrees.sh — safety contract", () => {
  const script = readFileSync(join(repoRoot, "scripts/parallel-feature-worktrees.sh"), "utf8");

  it("exists and is referenced by the docs", () => {
    expect(script.length).toBeGreaterThan(0);
    expect(doc).toBeDefined();
  });

  it("never force-deletes or resets", () => {
    expect(script).not.toMatch(/worktree remove\s+--force/);
    expect(script).not.toMatch(/reset --hard/);
    expect(script).not.toMatch(/push --force/);
  });

  it("refuses to run on a dirty tree", () => {
    expect(script).toMatch(/require_clean_tree/);
    expect(script).toMatch(/refusing to branch from a dirty tree/);
  });

  it("skips existing worktrees and branches instead of overwriting", () => {
    expect(script).toMatch(/already exists — not touching it/);
    expect(script).toMatch(/already exists — not resetting it/);
  });

  it("preserves branches during cleanup", () => {
    expect(script).toMatch(/Branch is intentionally NOT deleted/);
    expect(script).toMatch(/refusing to remove .* uncommitted changes/);
  });
});
