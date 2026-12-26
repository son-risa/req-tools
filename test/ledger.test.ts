import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countLedger, countPromises, main, report } from "../ledger.ts";

test("countPromises sorts promises by text shape and counts what each shape lacks", () => {
  const c = countPromises({
    _schema: 2,
    _why: ["notes are not promises"],
    "PRM-1": { state: "active", en: "Codes are used once", ja: "コードは一度だけ使える" },
    "PRM-2": { state: "active", text: "訳の前の文" },
    "PRM-3": { state: "candidate", en: "No translation yet" },
    "PRM-4": { state: "retired", text: "引退した約束は訳さない" },
    "PRM-5": { state: "active", detail: "RD-5", text_sha256: "a".repeat(64) },
    "PRM-6": { state: "active", detail: "RD-6" },
    "PRM-7": { state: "current", name: "Name is read as en", ja: "名" },
    "PRM-8": { state: "active", detail: "RD-8", en: "both shapes" },
    "PRM-9": { state: "active" },
    "PRM-10": { state: "retired", en: "Retired with en only is not counted as lacking ja" },
  });
  assert.equal(c.promises, 10);
  assert.deepEqual([c.inline, c.detail, c.both, c.neither], [6, 2, 1, 1]);
  assert.equal(c.inlineWithoutEn, 1, "PRM-2 only; the retired PRM-4 is not counted");
  assert.equal(c.inlineWithoutJa, 1, "PRM-3 only; text counts as the Japanese text");
  assert.equal(c.detailWithoutHash, 1);
  assert.equal(c.stateAlias, 1);
  assert.deepEqual(c.stateUnknown, []);
});

test("countPromises reports unknown states, ids that are not PRM-<number>, and fields outside the core and known extensions", () => {
  const c = countPromises({
    "PRM-1": { state: "draft", en: "a", ja: "あ", category: "once", colour: "red" },
    "P-2": { state: "active", en: "b", ja: "い", colour: "blue", shade: 1 },
  });
  assert.deepEqual(c.stateUnknown, ["PRM-1: draft"]);
  assert.deepEqual(c.badIds, ["P-2"]);
  assert.deepEqual(c.unknownFields, { colour: 2, shade: 1 });
  const odd = countPromises(JSON.parse('{"PRM-1": {"state": "toString", "en": "a", "ja": "あ", "__proto__": 1}}'));
  assert.equal(odd.stateAlias, 0);
  assert.deepEqual(odd.stateUnknown, ["PRM-1: toString"]);
  assert.equal(odd.unknownFields["__proto__"], 1);
  const many = countPromises(Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [`X-${n}`, { state: `s${n}`, en: "a", ja: "あ" }])));
  assert.equal(many.badIds.length, 7);
  assert.equal(many.stateUnknown.length, 7);
  const text = report(many);
  assert.match(text, /ids not PRM-<number>: 7 \(X-1, X-2, X-3, X-4, X-5\)$/m);
  assert.match(text, /state outside the core: 7 \(X-1: s1; X-2: s2; X-3: s3; X-4: s4; X-5: s5\)$/m);
});

test("countPromises stops on a file that is not an object or list of objects", () => {
  for (const bad of [42, "x", null]) assert.throws(() => countPromises(bad), /neither an object nor a list/);
  assert.throws(() => countPromises({ "PRM-1": "text" }), /entry PRM-1 is not an object/);
  assert.throws(() => countPromises({ "PRM-1": null }), /entry PRM-1 is not an object/);
});

test("countLedger counts tests with neither name nor file, and mutations without tests or without a promise", () => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-"));
  try {
    writeFileSync(join(dir, "promises.json"), JSON.stringify({ "PRM-1": { state: "active", en: "a", ja: "あ" } }));
    writeFileSync(join(dir, "tests.json"), JSON.stringify({ _why: [], "TST-1": { name: "t", runner: "r" }, "TST-2": { file: "a.test.ts" }, "TST-3": { runner: "r" } }));
    writeFileSync(
      join(dir, "mutations.json"),
      JSON.stringify([
        { promise: "PRM-1", expect_red: ["TST-1"] },
        { expect_red: ["TST-2"] },
        { promise: "PRM-1", expect_red: [] },
        { promise: "PRM-1", expect_red: ["", 5] },
      ]),
    );
    const c = countLedger(dir);
    assert.equal(c.testsMissing, 1);
    assert.equal(c.mutationsMissing, 2);
    assert.equal(c.mutationsWithoutPromise, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("main ends with 0 when it can read the ledger, and with 2 on a missing flag, a missing promises.json or bad JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-"));
  const err = console.error;
  const log = console.log;
  console.error = () => {};
  console.log = () => {};
  try {
    assert.equal(main([]), 2);
    assert.equal(main(["--ledger", dir]), 2);
    writeFileSync(join(dir, "promises.json"), "{");
    assert.equal(main(["--ledger", dir]), 2);
    writeFileSync(join(dir, "promises.json"), JSON.stringify({ "PRM-1": { state: "active", detail: "RD-1" } }));
    writeFileSync(join(dir, "tests.json"), JSON.stringify("x"));
    assert.equal(main(["--ledger", dir]), 2);
    writeFileSync(join(dir, "tests.json"), JSON.stringify({}));
    assert.equal(main(["--ledger", dir]), 0);
    assert.equal(main(["--ledger", dir, "--json"]), 0);
  } finally {
    console.error = err;
    console.log = log;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("countLedger counts current requirements that no active promise holds and that carry no no_promise reason", () => {
  const root = mkdtempSync(join(tmpdir(), "ledger-"));
  const dir = join(root, ".vicara", "ledger");
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "promises.json"),
      JSON.stringify({
        "PRM-1": { state: "active", en: "a", ja: "あ", requirement: "REQ-1" },
        "PRM-2": { state: "retired", en: "b", ja: "い", requirement: "REQ-2" },
        "PRM-3": { state: "current", en: "c", ja: "う", requirement: ["REQ-5"] },
      }),
    );
    let c = countLedger(dir);
    assert.equal(c.requirements, 0, "no requirements.json: nothing to count");
    assert.deepEqual(c.requirementsWithoutPromise, []);
    writeFileSync(
      join(dir, "requirements.json"),
      JSON.stringify({
        _note: "notes are not requirements",
        "REQ-1": { state: "current", name: "held by PRM-1" },
        "REQ-2": { state: "current", name: "only a retired promise" },
        "REQ-3": { state: "active", name: "no promise, but a reason", no_promise: "PRM-1 holds it" },
        "REQ-4": { state: "active", name: "no promise and no reason" },
        "REQ-5": { state: "active", name: "held through a list" },
        "REQ-6": { state: "retired", name: "retired is not counted" },
        "REQ-7": { state: "planned", name: "planned is not counted" },
        "REQ-8": { state: "active", name: "an empty reason is no reason", no_promise: "" },
      }),
    );
    c = countLedger(dir);
    assert.equal(c.requirements, 8);
    assert.deepEqual(c.requirementsWithoutPromise, ["REQ-2", "REQ-4", "REQ-8"]);
    assert.match(report(c), /^requirements without an active promise or no_promise: 3 \(REQ-2, REQ-4, REQ-8\)$/m);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("countLedger counts test-index entries whose file is missing, whose requirement is unknown or retired, or whose kind is not A to D", () => {
  // Real path, so a mutation that stops resolving symlinks fails on the link row, not on macOS's /var -> /private/var.
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ledger-")));
  const root = join(base, "repo");
  const dir = join(root, ".vicara", "ledger");
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(base, "outside.test.ts"), "");
    mkdirSync(join(root, "tests"));
    writeFileSync(join(root, "tests", "login.test.ts"), "");
    writeFileSync(join(root, "tests", "unit.test.ts"), "");
    writeFileSync(join(root, "..dots.test.ts"), "");
    symlinkSync(join(base, "outside.test.ts"), join(root, "tests", "link.test.ts"));
    writeFileSync(join(dir, "promises.json"), JSON.stringify({ "PRM-1": { state: "active", en: "a", ja: "あ", requirement: "REQ-1" } }));
    writeFileSync(join(dir, "requirements.json"), JSON.stringify({ "REQ-1": { state: "current" }, "REQ-2": { state: "retired" } }));
    writeFileSync(
      join(dir, "test-index.json"),
      JSON.stringify({
        _note: "an index, not a tie",
        "tests/login.test.ts": { requirements: ["REQ-1"], kind: "A" },
        "tests/unit.test.ts": { requirements: ["REQ-2", "REQ-9"], kind: "E" },
        "tests/gone.test.ts": { requirements: [], kind: "B" },
        "../outside.test.ts": { requirements: ["REQ-1"], kind: "C" },
        "tests/link.test.ts": { requirements: ["REQ-1"], kind: "A" },
        tests: { requirements: ["REQ-1"], kind: "A" },
        "..dots.test.ts": { requirements: ["REQ-1"], kind: "A" },
      }),
    );
    const c = countLedger(dir);
    assert.equal(c.indexEntries, 7);
    assert.deepEqual(c.indexFileMissing, ["tests/gone.test.ts", "../outside.test.ts", "tests/link.test.ts", "tests"]);
    assert.deepEqual(c.indexBadRequirement, ["tests/unit.test.ts: REQ-2", "tests/unit.test.ts: REQ-9", "tests/gone.test.ts: (none)"]);
    assert.deepEqual(c.indexBadKind, ["tests/unit.test.ts: E"]);
    const text = report(c);
    assert.match(text, /^test-index: 7 files; file missing 4, requirement unknown or retired 3, kind not A-D 1$/m);
    writeFileSync(join(dir, "test-index.json"), JSON.stringify({ "tests/login.test.ts": "A" }));
    assert.throws(() => countLedger(dir), /entry tests\/login.test.ts is not an object/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
