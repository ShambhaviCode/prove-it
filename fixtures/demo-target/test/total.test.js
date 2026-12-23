import assert from "node:assert/strict";
import { test } from "node:test";
import { total } from "../src/total.js";

test("adds prices", () => {
  assert.equal(total([2, 3]), 5);
});

test("is zero for no prices", () => {
  assert.equal(total([]), 0);
});
