import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, main, parse, tally } from "../verdicts.ts";

const cols = ["id", "question", "answer", "confidence"];
const sheet = (lines: string[]) => lines.join("\n") + "\n";

test("parse skips blank and # lines, and reports a row with another number of cells or an empty id, question or answer", () => {
  const { rows, problems } = parse(sheet(["# note", "PRM-1\tENTRY\tW\thigh", "", "PRM-2\tENTRY\tW", "PRM-3\t\tE\tlow", " PRM-4 \tOPS\tNONE\tlow"]), cols);
  assert.deepEqual(rows.map((r) => [r.line, r.id, r.question, r.answer, r.cells.confidence]), [[2, "PRM-1", "ENTRY", "W", "high"], [6, "PRM-4", "OPS", "NONE", "low"]]);
  assert.deepEqual(problems, [{ line: 4, id: "PRM-2", what: "3 cells, expected 4" }, { line: 5, id: "PRM-3", what: "empty id, question or answer" }]);
});

test("check reports a promise not in the ledger, a retired promise, a second answer to one question and a value outside --allow", () => {
  const { rows } = parse(sheet(["PRM-1\tENTRY\tW\thigh", "PRM-9\tENTRY\tW\thigh", "PRM-2\tENTRY\tE\thigh", "PRM-1\tENTRY\tE\tlow", "PRM-1\tOPS\tA-12\thigh", "PRM-3\tOPS\tB-1\thigh"]), cols);
  const promises = new Map(Object.entries({ "PRM-1": { state: "active" }, "PRM-2": { state: "retired" }, "PRM-3": { state: "current" } }));
  const problems = check(rows, promises, new Map([["answer", ["W", "E", "A-*"]]]));
  assert.deepEqual(problems.map((p) => [p.line, p.what]), [
    [2, "not in the ledger"],
    [3, "promise is retired"],
    [4, "second answer to ENTRY (first on line 1)"],
    [6, 'answer "B-1" is not one of W,E,A-*'],
  ]);
});

test("tally counts answers per question, lists rows marked low, and picks the same ceil(share × rows) sample whatever the row order", () => {
  const lines = Array.from({ length: 30 }, (_, i) => `PRM-${i}\tENTRY\t${i % 3 === 0 ? "E" : "W"}\t${i % 10 === 0 ? "low" : "high"}`);
  const t = tally(parse(sheet(lines), cols).rows, [], { column: "confidence", value: "low" }, 0.05);
  assert.deepEqual(t.answers, { ENTRY: { W: 20, E: 10 } });
  assert.deepEqual(t.low.map((r) => r.id), ["PRM-0", "PRM-10", "PRM-20"]);
  assert.equal(t.sample.length, 2);
  const reversed = tally(parse(sheet([...lines].reverse()), cols).rows, [], undefined, 0.05);
  assert.deepEqual(reversed.sample.map((r) => r.id).sort(), t.sample.map((r) => r.id).sort());
  assert.deepEqual(reversed.low, []);
});

test("main ends with 1 when a row cannot be taken, 0 when every row can, and 2 on a bad flag, column or share or a missing ledger", (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  const dir = mkdtempSync(join(tmpdir(), "verdicts-"));
  writeFileSync(join(dir, "promises.json"), JSON.stringify({ "PRM-1": { state: "active" } }));
  const good = join(dir, "good.tsv");
  const bad = join(dir, "bad.tsv");
  writeFileSync(good, sheet(["PRM-1\tENTRY\tW\tlow"]));
  writeFileSync(bad, sheet(["PRM-1\tENTRY\tX\thigh"]));
  const base = ["--ledger", dir, "--columns", cols.join(",")];
  assert.equal(main([...base, "--answers", good, "--allow", "answer=W"]), 0);
  assert.equal(main([...base, "--answers", bad, "--allow", "answer=W"]), 1);
  assert.equal(main([...base, "--answers", good, "--allow", "nope=W"]), 2);
  assert.equal(main([...base, "--answers", good, "--sample", "1.5"]), 2);
  assert.equal(main([...base, "--answers", good, "--low", "nope=low"]), 2);
  assert.equal(main([...base, "--answers", join(dir, "none.tsv")]), 2);
  assert.equal(main(["--ledger", join(dir, "none"), "--columns", cols.join(","), "--answers", good]), 2);
  assert.equal(main([...base, "--answers", good, "--bogus"]), 2);
});
