// ROADMAP §2.6 / FEAT-007 — per-provider toggle + integer input in CustomConfigCard.
//
// No component-test harness exists in this repo (docs/TESTING.md §1), so this pins
// the contract that is easy to break: the toggle defaults OFF, ON shows the input,
// OFF clears the override, and the card still renders for header-less providers
// (the old `return null` guard would have hidden the timeout control).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const src = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    "../../src/app/(dashboard)/dashboard/providers/[id]/CustomConfigCard.js",
  ),
  "utf8",
);

describe("CustomConfigCard — request timeout control", () => {
  it("defaults the toggle to OFF", () => {
    expect(src).toMatch(/useState\(false\)/);
    expect(src).toMatch(/timeoutEnabled/);
  });

  it("turns ON only when a stored override exists", () => {
    expect(src).toMatch(/setTimeoutEnabled\(overrideMs != null\)/);
  });

  it("renders the integer input only when the toggle is ON", () => {
    expect(src).toMatch(/\{timeoutEnabled && \(/);
    const block = src.slice(src.indexOf("{timeoutEnabled && ("));
    expect(block.slice(0, 900)).toMatch(/type="number"/);
    expect(block.slice(0, 900)).toMatch(/min=\{TIMEOUT_MIN_MS\}/);
    expect(block.slice(0, 900)).toMatch(/max=\{TIMEOUT_MAX_MS\}/);
  });

  it("sends timeoutMs (number when ON, null when OFF) to the override API", () => {
    expect(src).toMatch(/body: JSON\.stringify\(\{ headers, timeoutMs \}\)/);
    expect(src).toMatch(/let timeoutMs = null;/);
    expect(src).toMatch(/timeoutMs = parsed;/);
  });

  it("validates the range client-side before saving", () => {
    expect(src).toMatch(/parsed < TIMEOUT_MIN_MS \|\| parsed > TIMEOUT_MAX_MS/);
  });

  it("mirrors the server-side range constants", () => {
    expect(src).toContain("const TIMEOUT_MIN_MS = 1000;");
    expect(src).toContain("const TIMEOUT_MAX_MS = 600000;");
  });

  it("no longer returns null for providers without registry headers", () => {
    expect(src).not.toMatch(/if \(Object\.keys\(builtin\)\.length === 0 && !hasOverride\) return null;/);
    expect(src).toMatch(/hasHeaderSection/);
  });

  it("warns when the override is lower than the registry default", () => {
    expect(src).toMatch(/Lower than this provider&apos;s registry default/);
  });

  it("uses the shared Toggle component", () => {
    expect(src).toMatch(/import \{[^}]*Toggle[^}]*\} from "@\/shared\/components"/);
    expect(src).toMatch(/<Toggle checked=\{timeoutEnabled\}/);
  });
});
