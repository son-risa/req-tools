import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasId, questionFailures, shapeProblems, type Question } from "../qa/questions-check.ts";

const files: Record<string, string> = {
  "index.md": "- `permissions/passkey.md`\n",
  "permissions/passkey.md": "## A-035\n上限 10\n",
  "steps.md": "## T-00\n",
};
const read = (rel: string) => files[rel];
const q = (over: Partial<Question> = {}): Question => ({ id: "Q1", question: "上限は?", route: "permissions/passkey.md", must_contain: ["上限 10"], ...over });

test("a question whose facts are in the routed file passes", () => {
  assert.deepEqual(questionFailures(q({ rows: ["A-035"] }), read), []);
});

test("a missing fact, a fact that should be gone and a missing row each fail", () => {
  const f = questionFailures(q({ must_contain: ["上限 20"], must_not_contain: ["上限 10"], rows: ["A-099"] }), read);
  assert.equal(f.length, 3);
  assert.match(f[0], /lacks "上限 20"/);
  assert.match(f[1], /still has "上限 10"/);
  assert.match(f[2], /lacks row A-099/);
});

test("a route the index does not name fails; index.md itself needs no naming", () => {
  assert.match(questionFailures(q({ route: "steps.md", must_contain: ["T-00"] }), read)[0], /index.md does not name `steps.md`/);
  assert.deepEqual(questionFailures(q({ route: "index.md", must_contain: ["passkey"] }), read), []);
});

test("a route that is not a file stops that question", () => {
  assert.deepEqual(questionFailures(q({ route: "permissions/none.md" }), read), ["Q1: route permissions/none.md is not a file in the QA folder"]);
});

test("the shape check refuses unknown keys, empty facts, repeated ids and routes outside the folder", () => {
  assert.deepEqual(shapeProblems({ questions: [q()] }), []);
  const p = shapeProblems({ questions: [{ ...q(), extra: 1 }, q({ must_contain: [] }), q({ route: "../x.md" })] });
  assert.ok(p.some((s) => /unknown key extra/.test(s)));
  assert.ok(p.some((s) => /must_contain must be a non-empty list/.test(s)));
  assert.ok(p.some((s) => /id Q1 repeats/.test(s)));
  assert.ok(p.some((s) => /plain relative path/.test(s)));
  assert.deepEqual(shapeProblems([]), ['the file must be {"questions": [...]}']);
});

test("the command exits 0 when all pass and 1 when one fails", () => {
  const dir = mkdtempSync(join(tmpdir(), "qcheck-"));
  try {
    mkdirSync(join(dir, "qa", "permissions"), { recursive: true });
    for (const [k, v] of Object.entries(files)) writeFileSync(join(dir, "qa", k), v);
    const run = (qs: Question[]) => {
      writeFileSync(join(dir, "q.json"), JSON.stringify({ questions: qs }));
      return spawnSync(process.execPath, ["qa/questions-check.ts", "--qa", join(dir, "qa"), "--questions", join(dir, "q.json")], { encoding: "utf8" });
    };
    const ok = run([q()]);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /1 questions\. 0 failures/);
    const bad = run([q({ must_contain: ["上限 20"] })]);
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /1 questions\. 1 failures/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a row id is matched whole, not as the start of a longer id", () => {
  assert.match(questionFailures(q({ rows: ["A-03"] }), read)[0], /lacks row A-03/);
  assert.ok(hasId("## A-035 passkey", "A-035"));
  assert.ok(!hasId("A-0351", "A-035"));
  assert.ok(!hasId("RD-22", "D-22"));
});

test("an empty list and an unknown top key are refused", () => {
  assert.ok(shapeProblems({ questions: [] }).some((s) => /questions is empty/.test(s)));
  assert.ok(shapeProblems({ questions: [q()], qustions: [] }).some((s) => /unknown key qustions at the top/.test(s)));
});

test("a folder as the route, broken JSON and an unknown flag give a line, not a stack", () => {
  assert.match(questionFailures(q({ route: "permissions" }), (rel) => (rel === "permissions" ? undefined : read(rel)))[0], /not a file/);
  const dir = mkdtempSync(join(tmpdir(), "qcheck-"));
  try {
    mkdirSync(join(dir, "qa", "permissions"), { recursive: true });
    for (const [k, v] of Object.entries(files)) writeFileSync(join(dir, "qa", k), v);
    writeFileSync(join(dir, "q.json"), JSON.stringify({ questions: [q({ route: "permissions" })] }));
    const folder = spawnSync(process.execPath, ["qa/questions-check.ts", "--qa", join(dir, "qa"), "--questions", join(dir, "q.json")], { encoding: "utf8" });
    assert.equal(folder.status, 1);
    assert.match(folder.stdout, /route permissions is not a file/);
    writeFileSync(join(dir, "bad.json"), "{");
    const broken = spawnSync(process.execPath, ["qa/questions-check.ts", "--qa", join(dir, "qa"), "--questions", join(dir, "bad.json")], { encoding: "utf8" });
    assert.equal(broken.status, 1);
    assert.match(broken.stdout, /cannot read/);
    assert.doesNotMatch(broken.stderr, /at .*questions-check/);
    const flag = spawnSync(process.execPath, ["qa/questions-check.ts", "--foo"], { encoding: "utf8" });
    assert.equal(flag.status, 2);
    const half = spawnSync(process.execPath, ["qa/questions-check.ts", "--qa", join(dir, "qa")], { encoding: "utf8" });
    assert.equal(half.status, 2);
    assert.match(half.stderr, /usage:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
