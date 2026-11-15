// ROADMAP §2.6 / FEAT-006 — Profile page exposes the system Request Timeout.
//
// There is no component-test harness in this repo (see docs/TESTING.md), so this
// pins the wiring that is easy to break silently: the card exists, it loads from
// GET /api/settings, saves via PATCH, and validates the range client-side.
// The authoritative gate is the API test in request-timeout-settings-api.test.js.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const pageSrc = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../../src/app/(dashboard)/dashboard/profile/page.js"),
  "utf8",
);

describe("Profile page — Request Timeout card", () => {
  it("renders a Request Timeout card", () => {
    expect(pageSrc).toContain("Request Timeout");
    expect(pageSrc).toMatch(/updateRequestTimeout/);
  });

  it("loads the value from GET /api/settings", () => {
    expect(pageSrc).toMatch(/requestTimeoutMs:\s*String\(data\?\.requestTimeoutMs/);
  });

  it("saves with PATCH /api/settings and the requestTimeoutMs key", () => {
    const handler = pageSrc.slice(pageSrc.indexOf("const updateRequestTimeout"));
    const body = handler.slice(0, handler.indexOf("finally"));
    expect(body).toMatch(/method:\s*"PATCH"/);
    expect(body).toMatch(/requestTimeoutMs:\s*value/);
  });

  it("validates the documented range client-side (UX only)", () => {
    const handler = pageSrc.slice(pageSrc.indexOf("const updateRequestTimeout"));
    const body = handler.slice(0, handler.indexOf("setTimeoutLoading(true)"));
    expect(body).toContain("1000");
    expect(body).toContain("600000");
  });

  it("warns that the budget covers the first response, not the whole stream", () => {
    expect(pageSrc).toMatch(/does not limit the total duration/i);
  });

  it("uses the integer input constrained to the documented range", () => {
    const card = pageSrc.slice(pageSrc.indexOf("Default timeout (ms)"));
    expect(card.slice(0, 800)).toMatch(/type="number"/);
    expect(card.slice(0, 800)).toMatch(/min=\{1000\}/);
    expect(card.slice(0, 800)).toMatch(/max=\{600000\}/);
  });
});
