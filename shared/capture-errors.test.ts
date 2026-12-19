import assert from "node:assert/strict";
import test from "node:test";
import { classifyCaptureFailure } from "./capture-errors.ts";

test("classifies the browser's capture failures", () => {
  assert.equal(
    classifyCaptureFailure({ name: "NotAllowedError", message: "Must be handling a user gesture" }, 12),
    "activation",
  );
  assert.equal(classifyCaptureFailure({ name: "NotAllowedError", message: "Permission denied" }, 20), "activation");
  assert.equal(classifyCaptureFailure({ name: "NotAllowedError", message: "Permission denied by user" }, 1400), "dismissed");
  assert.equal(classifyCaptureFailure({ name: "AbortError", message: "cancelled" }, 800), "dismissed");
  assert.equal(classifyCaptureFailure({ name: "NotSupportedError", message: "not available" }, 5), "unsupported");
  assert.equal(classifyCaptureFailure({ name: "SecurityError", message: "secure context" }, 5), "insecure");
  assert.equal(classifyCaptureFailure({ name: "Error", message: "boom" }, 5), "failed");
});
