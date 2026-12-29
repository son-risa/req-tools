import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundle, choose, main, tiedFiles } from "../bundle.ts";

const ledger = (promises: unknown, tests: unknown = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "bundle-"));
  writeFileSync(join(dir, "promises.json"), JSON.stringify(promises));
  writeFileSync(join(dir, "tests.json"), JSON.stringify(tests));
  return dir;
};

test("bundle puts each promise under its first key, largest bundle first, and counts the bundles that reach the share", () => {
  const promises = new Map(Object.entries({
    "PRM-1": { requirement: ["REQ-1", "REQ-2"] },
    "PRM-2": { requirement: "REQ-1" },
    "PRM-3": { requirement: ["REQ-1"] },
    "PRM-4": { requirement: ["REQ-2"] },
    "PRM-5": {},
  }));
  const files = new Map([["PRM-1", ["a.test.ts"]], ["PRM-2", ["a.test.ts", "b.test.ts"]]]);
  const b = bundle(["PRM-1", "PRM-2", "PRM-3", "PRM-4", "PRM-5"], promises, files, "requirement", 0.6);
  assert.deepEqual(b.bundles.map((x) => [x.key, x.promises]), [["REQ-1", ["PRM-1", "PRM-2", "PRM-3"]], ["(none)", ["PRM-5"]], ["REQ-2", ["PRM-4"]]]);
  assert.deepEqual(b.bundles[0].files, ["a.test.ts", "b.test.ts"], "files are the union, each once");
  assert.deepEqual(b.cover, { share: 0.6, bundles: 1, promises: 3 });
  const byFile = bundle(["PRM-1", "PRM-2", "PRM-5"], promises, files, "test_file");
  assert.deepEqual(byFile.bundles.map((x) => [x.key, x.promises.length]), [["a.test.ts", 2], ["(none)", 1]]);
});

test("tiedFiles follows `promises` of a test and `check` by TST id or by test name, using the name's class when there is no file", () => {
  const files = tiedFiles(
    [["PRM-1", { check: "T/Cls/testA" }], ["PRM-2", { check: ["TST-2"] }], ["PRM-3", {}]],
    [["TST-1", { name: "T/Cls/testA" }], ["TST-2", { file: "x.test.ts" }], ["TST-3", { file: "y.test.ts", promises: ["PRM-3", "PRM-1"] }]],
  );
  assert.deepEqual(Object.fromEntries(files), { "PRM-1": ["y.test.ts", "T/Cls"], "PRM-2": ["x.test.ts"], "PRM-3": ["y.test.ts"] });
});

test("choose takes active promises lacking a field (empty counts as lacking), in ledger order, and skips notes and retired ones", (t) => {
  const dir = ledger({
    _note: "not a promise",
    "PRM-1": { state: "active", origin: { repo: "r" } },
    "PRM-2": { state: "active", origin: {} },
    "PRM-3": { state: "retired" },
    "PRM-4": { state: "current", origin: "" },
    "PRM-5": { state: "active" },
  });
  t.after(() => rmSync(dir, { recursive: true }));
  assert.deepEqual(choose(dir, [], ["origin"]).chosen, ["PRM-2", "PRM-4", "PRM-5"]);
});

test("main refuses a run with nothing to select, an unknown key or a share outside (0, 1], and reads a broken ledger as 2", (t) => {
  const dir = ledger({ "PRM-1": { state: "active", module: "m" } });
  const broken = mkdtempSync(join(tmpdir(), "bundle-"));
  writeFileSync(join(broken, "promises.json"), "{");
  t.after(() => {
    rmSync(dir, { recursive: true });
    rmSync(broken, { recursive: true });
  });
  const quiet = t.mock.method(console, "error", () => {});
  const out = t.mock.method(console, "log", () => {});
  assert.equal(main(["--ledger", dir]), 2);
  assert.equal(main(["--ledger", dir, "--missing", "origin", "--by", "colour"]), 2);
  assert.equal(main(["--ledger", dir, "--missing", "origin", "--cover", "1.5"]), 2);
  assert.equal(main(["--ledger", dir, "--select", "nothing"]), 2);
  assert.equal(main(["--ledger", broken, "--missing", "origin"]), 2);
  assert.equal(main(["--ledger", dir, "--missing", "origin", "--by", "module", "--json"]), 0);
  assert.deepEqual(JSON.parse(out.mock.calls.at(-1)!.arguments[0] as string).bundles, [{ key: "m", promises: ["PRM-1"], files: [] }]);
  assert.ok(quiet.mock.callCount() >= 5);
});
