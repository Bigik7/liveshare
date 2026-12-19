import assert from "node:assert/strict";
import test from "node:test";
import { describeShareHealth, normalizeSurface } from "./capture-health.ts";

const base = {
  hidden: false,
  muted: false,
  stalled: false,
  surface: "monitor" as const,
  wakeLock: "on" as const,
  viewerSummary: "1 viewer connected.",
  signaling: "open" as const,
};

test("normalizeSurface only keeps the three standard values", () => {
  assert.equal(normalizeSurface("monitor"), "monitor");
  assert.equal(normalizeSurface("application"), "unknown");
  assert.equal(normalizeSurface(undefined), "unknown");
});

test("a visible whole-screen share does not claim background capture", () => {
  const text = describeShareHealth(base);
  assert.match(text, /whole screen/);
  assert.match(text, /awake while this tab is visible/);
  assert.doesNotMatch(text, /locked screen/);
});

test("a hidden whole-screen share stays honest about phones and Safari", () => {
  const text = describeShareHealth({ ...base, hidden: true, wakeLock: "off" });
  assert.match(text, /desktop Chrome/);
  assert.match(text, /phones usually pause/);
});

test("a minimized window is called out when frames stall in the foreground", () => {
  const text = describeShareHealth({ ...base, surface: "window", stalled: true });
  assert.match(text, /Minimized windows/);
});
