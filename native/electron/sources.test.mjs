import assert from "node:assert/strict";
import test from "node:test";
import { chooseInitial, rememberedSource } from "./sources.mjs";

const screens = [
  { id: "screen:0:0", name: "Built-in" },
  { id: "screen:1:0", name: "External" },
];

test("a remembered screen is reused only while it still exists", () => {
  assert.equal(rememberedSource(screens, ""), null);
  assert.equal(rememberedSource(screens, "screen:1:0")?.name, "External");
  assert.equal(rememberedSource(screens, "screen:9:0"), null);
});

test("one screen is taken without asking, several screens ask once", () => {
  assert.equal(chooseInitial([{ id: "screen:0:0", name: "Built-in" }], "").ask, false);
  assert.equal(chooseInitial([{ id: "screen:0:0", name: "Built-in" }], "").source.id, "screen:0:0");
  assert.equal(chooseInitial(screens, "").ask, true);
  assert.equal(chooseInitial(screens, "screen:1:0").ask, false);
  assert.equal(chooseInitial([], "").source, null);
});
