// The anchor ledger: the known-answer targets are not weakened without the ledger changing too
// 錨の台帳: 答えの決まった的は、台帳を変えずには弱められない
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { againstLedger, loadAnchors, type AnchorRow } from "../src/anchors.ts";

const rows = (JSON.parse(readFileSync(join(import.meta.dirname, "..", "data", "anchors-ledger.json"), "utf-8")) as { anchors: AnchorRow[] }).anchors;

test("the known-answer targets agree with their ledger", () => {
  assert.deepEqual(againstLedger(rows, loadAnchors()), []);
  assert.ok(loadAnchors().anchors.length >= 12, String(loadAnchors().anchors.length));
});

test("removing a known-answer target, changing its answer or leaving it out of the ledger is reported, and so is an empty ledger", () => {
  const set = loadAnchors(), [first, second] = set.anchors;
  assert.deepEqual(againstLedger(rows, { ...set, anchors: set.anchors.slice(1) }), [`${first.id}: removed`]);
  assert.deepEqual(againstLedger(rows, { ...set, anchors: set.anchors.map((a) => (a === second ? { ...a, want: "died" } : a)) }), [`${second.id}: answer ${second.want} -> died`]);
  assert.deepEqual(againstLedger(rows.slice(1), set), [`${first.id}: not in the ledger`]);
  assert.deepEqual(againstLedger([], set), ["the anchor ledger is empty"]);
  assert.deepEqual(againstLedger(rows, { ...set, anchors: [...set.anchors, { ...second, id: first.id }] }), [`${first.id}: listed twice in the targets`]);
  assert.deepEqual(againstLedger([...rows, rows[0]], set), [`${first.id}: listed twice in the ledger`]);
});

test("changing what decides a target's answer (its runner or its fake file) is reported for the targets that use it", () => {
  const moved = structuredClone(loadAnchors());
  const at = moved.anchors.find((a) => a.id === "contract-must-red")!;
  assert.notDeepEqual(at.mutation.expect_red, ["TST-1"]);
  at.mutation.expect_red = ["TST-1"];
  assert.deepEqual(againstLedger(rows, moved), ["contract-must-red: content changed"]);
  const edited = structuredClone(loadAnchors());
  const one = edited.anchors.find((a) => a.id === "must-red")!;
  edited.files[one.mutation.file] += "\n";
  const said = againstLedger(rows, edited);
  assert.ok(said.includes("must-red: content changed"), said.join("; "));
  assert.ok(said.every((s) => s.endsWith(": content changed")));
});
