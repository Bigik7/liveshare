import assert from "node:assert/strict";
import test from "node:test";
import { buildLinks, parseHostHash, sessionIdFromInput, tokenFromHash, tokenFromHref } from "./links.ts";

test("buildLinks keeps secrets in the hash", () => {
  const links = buildLinks("http://127.0.0.1:43123/", "abcd2345", "a".repeat(22), "b".repeat(22));
  assert.equal(links.share, `http://127.0.0.1:43123/s/abcd2345?t=${"a".repeat(22)}`);
  assert.equal(links.watch, "http://127.0.0.1:43123/v/abcd2345");
  assert.equal(links.stop, `http://127.0.0.1:43123/x/abcd2345?t=${"b".repeat(22)}`);
  assert.equal(parseHostHash(`#${"a".repeat(22)}.${"b".repeat(22)}`)?.stopToken, "b".repeat(22));
  assert.equal(tokenFromHash(`#${"a".repeat(22)}`), "a".repeat(22));
  assert.equal(tokenFromHref(links.share), "a".repeat(22));
  assert.equal(tokenFromHref(`http://127.0.0.1:43123/s/abcd2345#${"a".repeat(22)}`), "a".repeat(22));
  assert.equal(tokenFromHref(`http://127.0.0.1:43123/s/abcd2345?token=${"a".repeat(22)}`), "a".repeat(22));
});

test("sessionIdFromInput accepts a code or a pasted link", () => {
  assert.equal(sessionIdFromInput("abcd2345"), "abcd2345");
  assert.equal(sessionIdFromInput("http://localhost:43123/v/abcd2345"), "abcd2345");
  assert.equal(sessionIdFromInput("https://example.com/s/abcd2345#secret"), "abcd2345");
  assert.equal(sessionIdFromInput("nope"), null);
  assert.equal(tokenFromHash("#short"), null);
});
