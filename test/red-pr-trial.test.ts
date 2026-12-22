// Branch protection trial: this test always fails on purpose. Never merge it.
import { test } from "node:test";
import assert from "node:assert/strict";

test("branch protection trial: fails on purpose", () => {
  assert.fail("fails on purpose to see whether main's protection blocks the merge");
});
