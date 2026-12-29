import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, main, parseRules, TableError } from "../tasktext.ts";

const table = (lines: string[]) => lines.join("\n") + "\n";

test("parseRules skips blank and # lines, and refuses a line with another number of cells, an empty cell, an unknown rule, an id given twice or a bad pattern", () => {
  const rules = parseRules(table(["# note", "A-1\tmust\tread only\twhy one\tpilot", "", "A-2\tmust_not\tTODO\twhy two\t"]));
  assert.deepEqual(rules.map((r) => [r.line, r.id, r.rule, r.pattern.source, r.why, r.from]), [[2, "A-1", "must", "read only", "why one", "pilot"], [4, "A-2", "must_not", "TODO", "why two", ""]]);
  const bad: [string, RegExp][] = [
    ["A-1\tmust\tx\twhy", /line 1: 4 cells, expected 5/],
    ["A-1\tmust\t\twhy\tp", /line 1: empty id, pattern or why/],
    ["A-1\tshould\tx\twhy\tp", /line 1: rule "should" is not must or must_not/],
    ["A-1\tmust\tx\twhy\tp\nA-1\tmust\ty\twhy\tp", /line 2: id A-1 given twice/],
    ["A-1\tmust\t(x\twhy\tp", /line 1: bad pattern/],
  ];
  for (const [text, msg] of bad) assert.throws(() => parseRules(text), (e: unknown) => e instanceof TableError && msg.test(e.message));
});

test("check holds a must rule when its pattern matches a line, without case, and breaks a must_not rule when it matches, naming the lines", () => {
  const rules = parseRules(table(["A-1\tmust\t\\bread only\\b\tw\tp", "A-2\tmust\tcannot tell\tw\tp", "A-3\tmust_not\tTODO\tw\tp", "A-4\tmust_not\tnever here\tw\tp"]));
  const results = check("Read Only.\nsay U when unsure\nTODO one\nand todo two\n", rules);
  assert.deepEqual(results.map((r) => [r.id, r.ok, r.at]), [["A-1", true, [1]], ["A-2", false, []], ["A-3", false, [3, 4]], ["A-4", true, []]]);
});

test("the rules for reading tasks in rules/ read, a task that says each of them passes, and one that leaves out the fake-product rule breaks only RT-5", () => {
  const rules = parseRules(readFileSync(join(import.meta.dirname, "..", "rules", "reading-task.tsv"), "utf8"));
  assert.deepEqual(rules.map((r) => r.id), ["RT-1", "RT-2", "RT-3", "RT-4", "RT-5", "RT-6", "RT-7", "RT-8"]);
  const lines = [
    "Read only.",
    "Give one row per promise and tag.",
    "Copy the evidence exactly from the material.",
    "Write U when you cannot tell.",
    "A test that replaces the whole product with a fake (as unknown as App) is not an entrance.",
    "Do not guess an id that only shares a word.",
    "After writing, count your rows.",
  ];
  assert.deepEqual(check(lines.join("\n"), rules).filter((r) => !r.ok), []);
  const without = check(lines.filter((l) => !l.includes("fake")).join("\n"), rules);
  assert.deepEqual(without.filter((r) => !r.ok).map((r) => r.id), ["RT-5"]);
  assert.deepEqual(check([...lines, "Fill in <fill: the path>."].join("\n"), rules).filter((r) => !r.ok).map((r) => [r.id, r.at]), [["RT-8", [8]]]);
});

test("main ends with 0 when every rule holds, 1 when one is broken, and 2 on a missing or unknown flag, an unreadable file or a bad table", () => {
  const dir = mkdtempSync(join(tmpdir(), "tasktext-"));
  const rules = join(dir, "rules.tsv");
  const badRules = join(dir, "bad.tsv");
  const good = join(dir, "good.md");
  const bad = join(dir, "bad.md");
  writeFileSync(rules, table(["A-1\tmust\tread only\tw\tp", "A-2\tmust_not\tTODO\tw\tp"]));
  writeFileSync(badRules, table(["A-1\tmaybe\tx\tw\tp"]));
  writeFileSync(good, "Read only.\n");
  writeFileSync(bad, "Read only.\nTODO\n");
  assert.equal(main(["--task", good, "--rules", rules]), 0);
  assert.equal(main(["--task", bad, "--rules", rules]), 1);
  assert.equal(main(["--task", bad, "--rules", rules, "--json"]), 1);
  assert.equal(main(["--task", good]), 2);
  assert.equal(main(["--task", good, "--rules", rules, "--nope"]), 2);
  assert.equal(main(["--task", join(dir, "none.md"), "--rules", rules]), 2);
  assert.equal(main(["--task", good, "--rules", badRules]), 2);
});
