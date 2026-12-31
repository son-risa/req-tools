import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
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
        "tests/gone.test.ts": { requirements: [] },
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
    assert.deepEqual(c.indexBadKind, ["tests/unit.test.ts: E", "tests/gone.test.ts: undefined"]);
    const text = report(c);
    assert.match(text, /^test-index: 7 files; file missing 4, requirement unknown or retired 3, kind not A-D 2$/m);
    writeFileSync(join(dir, "test-index.json"), JSON.stringify({ "tests/login.test.ts": "A" }));
    assert.throws(() => countLedger(dir), /entry tests\/login.test.ts is not an object/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

/** A repository with a ledger in a temporary folder; `files` are written under the root, ledger files under .vicara/ledger. */
const repo = (files: string[], ledger: Record<string, unknown>) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ledger-")));
  const dir = join(base, ".vicara", "ledger");
  mkdirSync(dir, { recursive: true });
  for (const f of files) {
    mkdirSync(join(base, f, ".."), { recursive: true });
    writeFileSync(join(base, f), "");
  }
  for (const [name, data] of Object.entries(ledger)) writeFileSync(join(dir, name), typeof data === "string" ? data : JSON.stringify(data));
  return { base, dir, done: () => rmSync(base, { recursive: true, force: true }) };
};

test("countLedger counts upstream test files that are neither indexed nor excluded, and skips excluded entries in the other index counts", () => {
  const r = repo(
    ["up/a/one.test.ts", "up/a/two.test.ts", "up/b/three.test.ts", "up/b/notes.md", "up/single.test.ts", "other/four.test.ts", "own/x.spec.ts", "own/y.spec.ts"],
    {
      "promises.json": { "PRM-1": { state: "active", en: "a", ja: "あ" } },
      "test-index.json": {
        _upstream: ["up/a/", "./up/b", "up/single.test.ts", "own/*.spec.ts"],
        "up/a/one.test.ts": { kind: "D" },
        "./up/b/three.test.ts": { excluded: "Dev-tool test, not part of the product" },
        "own/x.spec.ts": { excluded: "" },
        "other/four.test.ts": { kind: "C" },
      },
    },
  );
  try {
    const c = countLedger(r.dir);
    assert.deepEqual(c.indexUnsorted, ["up/a/two.test.ts", "up/b/notes.md", "up/single.test.ts", "own/y.spec.ts"].sort());
    assert.equal(c.indexExcluded, 1, "an empty excluded is no reason");
    assert.deepEqual(c.indexBadKind, ["own/x.spec.ts: undefined"]);
    assert.deepEqual(c.indexBadRequirement, ["own/x.spec.ts: (none)"], "B to D need no requirement; the excluded file is not checked");
    assert.match(report(c), /^upstream test files unsorted: 4 \(own\/y.spec.ts, up\/a\/two.test.ts, up\/b\/notes.md, up\/single.test.ts\)$/m);
    assert.match(report(c), /^test-index excluded: 1$/m);
  } finally {
    r.done();
  }
  for (const bad of ["up", ["../up"], ["/abs"], [""], [3]]) {
    const b = repo([], { "promises.json": {}, "test-index.json": { _upstream: bad } });
    try {
      assert.throws(() => countLedger(b.dir), /_upstream/);
    } finally {
      b.done();
    }
  }
});

test("countLedger counts A entries with no live requirement and no no_requirement reason", () => {
  const r = repo(["t/1.test.ts", "t/2.test.ts", "t/3.test.ts", "t/4.test.ts", "t/5.test.ts"], {
    "promises.json": {},
    "requirements.json": { "REQ-1": { state: "active" }, "REQ-2": { state: "retired" } },
    "test-index.json": {
      "t/1.test.ts": { kind: "A", requirements: ["REQ-1"] },
      "t/2.test.ts": { kind: "A", requirements: ["REQ-2"] },
      "t/3.test.ts": { kind: "A", no_requirement: "Requirement not yet decided" },
      "t/4.test.ts": { kind: "A", requirements: [], no_requirement: "" },
      "t/5.test.ts": { kind: "B" },
    },
  });
  try {
    const c = countLedger(r.dir);
    assert.deepEqual(c.indexAWithoutRequirement, ["t/2.test.ts", "t/4.test.ts"]);
    assert.deepEqual(c.indexBadRequirement, ["t/2.test.ts: REQ-2"]);
    assert.match(report(c), /^test-index A without a live requirement or no_requirement: 2 \(t\/2.test.ts, t\/4.test.ts\)$/m);
  } finally {
    r.done();
  }
});

test("countLedger counts active promises tied only to B-D tests that give no no_entry, and no_entry values of a bad shape", () => {
  const ok = { en: "Internal mechanism: the cache is not reachable from a route", ja: "内部の仕組み" };
  const r = repo(["t/a.test.ts", "t/b.test.ts", "t/c.test.ts", "t/d.test.ts"], {
    "promises.json": {
      "PRM-1": { state: "active", en: "has an A test", ja: "あ" },
      "PRM-2": { state: "active", en: "only B and D", ja: "い" },
      "PRM-3": { state: "active", en: "only C, with a reason", ja: "う", no_entry: ok },
      "PRM-4": { state: "current", en: "only C via check", ja: "え", check: ["TST-3"] },
      "PRM-5": { state: "retired", en: "retired is not counted", ja: "お" },
      "PRM-6": { state: "active", en: "unindexed test only", ja: "か" },
      "PRM-7": { state: "active", en: "reason with a wrong start", ja: "き", no_entry: { en: "Hard to reach", ja: "難しい" } },
      "PRM-8": { state: "retired", en: "a string is a bad shape", ja: "く", no_entry: "Could not trace" },
      "PRM-9": { state: "active", en: "no tests at all", ja: "け" },
      "PRM-10": { state: "active", en: "every start works", ja: "こ", no_entry: { en: "Beyond an async boundary: a queue", ja: "非同期の先" } },
      "PRM-11": { state: "active", en: "no ja", ja: "さ", no_entry: { en: "Could not trace the call" } },
    },
    "tests.json": {
      "TST-1": { file: "t/a.test.ts", promises: ["PRM-1"] },
      "TST-2": { file: "t/b.test.ts", promises: ["PRM-1", "PRM-2", "PRM-5", "PRM-7", "PRM-10", "PRM-11"] },
      "TST-3": { file: "t/c.test.ts", promises: "PRM-3" },
      "TST-4": { file: "t/d.test.ts", promises: ["PRM-2"] },
      "TST-5": { file: "t/unindexed.test.ts", promises: ["PRM-6"] },
      "TST-6": { name: "a named test", promises: ["PRM-9"] },
    },
    "test-index.json": {
      "t/a.test.ts": { kind: "A", no_requirement: "Requirement not yet decided" },
      "t/b.test.ts": { kind: "B" },
      "t/c.test.ts": { kind: "C" },
      "t/d.test.ts": { kind: "D" },
    },
  });
  try {
    const c = countLedger(r.dir);
    assert.deepEqual(c.promisesWithoutEntry, ["PRM-2", "PRM-4", "PRM-7", "PRM-11"]);
    assert.deepEqual(c.noEntryBadShape, ["PRM-7", "PRM-8", "PRM-11"]);
    assert.equal(c.unknownFields["no_entry"], undefined, "no_entry is a known extension");
    assert.match(report(c), /^active promises tied only to B-D tests without no_entry: 4 \(PRM-2, PRM-4, PRM-7, PRM-11\)$/m);
    assert.match(report(c), /^no_entry not \{en, ja\} with a known start: 3 \(PRM-7, PRM-8, PRM-11\)$/m);
    assert.doesNotMatch(report(c), /^# code files/m);
  } finally {
    r.done();
  }
});

test("an Upstream behavior unchanged no_entry holds only while every file it names keeps its sha256, and --max upstream_changed caps the changed ones", () => {
  const sha = (t: string) => createHash("sha256").update(t).digest("hex");
  const why = (files: Record<string, string>, commit = "fb3086369") => ({ en: "Upstream behavior unchanged: the upstream file is not modified", ja: "上流の動きのまま", upstream: { commit, files } });
  const r = repo(["t/b.test.ts", "t/c.test.ts"], {
    "promises.json": {
      "PRM-1": { state: "active", en: "unchanged", ja: "あ", no_entry: why({ "up/x.ts": sha("x1"), "up/y.ts": sha("y1") }) },
      "PRM-2": { state: "active", en: "one of two files changed", ja: "い", no_entry: why({ "up/y.ts": sha("y1"), "up/x.ts": sha("x0") }) },
      "PRM-3": { state: "active", en: "file gone", ja: "う", no_entry: why({ "up/gone.ts": sha("") }) },
      "PRM-4": { state: "active", en: "no upstream", ja: "え", no_entry: { en: "Upstream behavior unchanged", ja: "上流" } },
      "PRM-5": { state: "active", en: "short hash", ja: "お", no_entry: why({ "up/x.ts": "abc" }) },
      "PRM-6": { state: "active", en: "reason in the index entry", ja: "か" },
      "PRM-7": { state: "active", en: "path out of the repository", ja: "き", no_entry: why({ "../x.ts": sha("x1") }) },
      "PRM-8": { state: "active", en: "commit not hex", ja: "く", no_entry: why({ "up/x.ts": sha("x1") }, "main") },
      "PRM-9": { state: "active", en: "no files", ja: "け", no_entry: why({}) },
    },
    "tests.json": {
      "TST-1": { file: "t/b.test.ts", promises: ["PRM-1", "PRM-2", "PRM-3", "PRM-4", "PRM-5", "PRM-7", "PRM-8", "PRM-9"] },
      "TST-2": { file: "t/c.test.ts", promises: ["PRM-6"] },
    },
    "test-index.json": {
      "t/b.test.ts": { kind: "B" },
      "t/c.test.ts": { kind: "C", no_entry: why({ "up/y.ts": sha("y0") }) },
    },
  });
  mkdirSync(join(r.base, "up"));
  writeFileSync(join(r.base, "up/x.ts"), "x1");
  writeFileSync(join(r.base, "up/y.ts"), "y1");
  const log = console.log;
  const err = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    const c = countLedger(r.dir);
    assert.deepEqual(c.noEntryUpstreamChanged, ["PRM-2: up/x.ts: changed", "PRM-3: up/gone.ts: missing", "t/c.test.ts: up/y.ts: changed"]);
    assert.deepEqual(c.noEntryBadShape, ["PRM-4", "PRM-5", "PRM-7", "PRM-8", "PRM-9"]);
    assert.deepEqual(c.promisesWithoutEntry, ["PRM-2", "PRM-3", "PRM-4", "PRM-5", "PRM-6", "PRM-7", "PRM-8", "PRM-9"]);
    assert.match(report(c), /^no_entry "Upstream behavior unchanged" whose upstream file changed: 3 \(PRM-2: up\/x.ts: changed, PRM-3: up\/gone.ts: missing, t\/c.test.ts: up\/y.ts: changed\)$/m);
    assert.equal(main(["--ledger", r.dir, "--max", "upstream_changed=3"]), 0);
    assert.equal(main(["--ledger", r.dir, "--max", "upstream_changed=2"]), 1);
    writeFileSync(join(r.base, "up/x.ts"), "x0");
    writeFileSync(join(r.base, "up/y.ts"), "y0");
    const d = countLedger(r.dir);
    assert.deepEqual(d.noEntryUpstreamChanged, ["PRM-1: up/x.ts: changed", "PRM-1: up/y.ts: changed", "PRM-2: up/y.ts: changed", "PRM-3: up/gone.ts: missing"]);
    assert.ok(!d.promisesWithoutEntry.includes("PRM-6"), "the index entry's reason holds again");
  } finally {
    console.log = log;
    console.error = err;
    r.done();
  }
});

test("an Upstream behavior unchanged no_entry may pin one named function or test with {block, sha256}: only that block's text is hashed, from its line start to its closing brace or parenthesis", () => {
  const sha = (t: string) => createHash("sha256").update(t).digest("hex");
  const why = (files: Record<string, unknown>) => ({ en: "Upstream behavior unchanged: the upstream file is not modified", ja: "上流の動きのまま", upstream: { commit: "fb3086369", files } });
  const fnText = "export async function login(a) {\n  return a; // keep\n}";
  const testText = '  test("posts a message", () => {\n    run("}");\n  })';
  const src = (other: string, fn = fnText) => ["// header", fn, other, testText + ";", "tail();"].join("\n") + "\n";
  const r = repo(["t/b.test.ts"], {
    "promises.json": {
      "PRM-1": { state: "active", en: "function block, other code changes", ja: "あ", no_entry: why({ "up/s.ts": { block: "login", sha256: sha(fnText) } }) },
      "PRM-2": { state: "active", en: "test block", ja: "い", no_entry: why({ "up/s.ts": { block: "posts a message", sha256: sha(testText) } }) },
      "PRM-3": { state: "active", en: "function block changed", ja: "う", no_entry: why({ "up/s.ts": { block: "login", sha256: sha(fnText.replace("keep", "kept")) } }) },
      "PRM-4": { state: "active", en: "name not found", ja: "え", no_entry: why({ "up/s.ts": { block: "nope", sha256: sha(fnText) } }) },
      "PRM-5": { state: "active", en: "block with an extra key", ja: "お", no_entry: why({ "up/s.ts": { block: "login", sha256: sha(fnText), extra: 1 } }) },
      "PRM-6": { state: "active", en: "block with a short hash", ja: "か", no_entry: why({ "up/s.ts": { block: "login", sha256: "abc" } }) },
      "PRM-7": { state: "active", en: "block with an empty name", ja: "き", no_entry: why({ "up/s.ts": { block: " ", sha256: sha(fnText) } }) },
      "PRM-8": { state: "active", en: "whole-file string form still works", ja: "く", no_entry: why({ "up/s.ts": sha(src("one();")) }) },
      "PRM-9": { state: "active", en: "file gone", ja: "け", no_entry: why({ "up/gone.ts": { block: "login", sha256: sha(fnText) } }) },
    },
    "tests.json": { "TST-1": { file: "t/b.test.ts", promises: Array.from({ length: 9 }, (_, i) => `PRM-${i + 1}`) } },
    "test-index.json": { "t/b.test.ts": { kind: "B" } },
  });
  mkdirSync(join(r.base, "up"));
  writeFileSync(join(r.base, "up/s.ts"), src("one();"));
  try {
    const c = countLedger(r.dir);
    assert.deepEqual(c.noEntryUpstreamChanged, ["PRM-3: up/s.ts: changed", "PRM-4: up/s.ts: missing", "PRM-9: up/gone.ts: missing"]);
    assert.deepEqual(c.noEntryBadShape, ["PRM-5", "PRM-6", "PRM-7"]);
    // A change outside the blocks leaves the block pins holding and breaks the whole-file pin.
    writeFileSync(join(r.base, "up/s.ts"), src("two();"));
    assert.deepEqual(countLedger(r.dir).noEntryUpstreamChanged, ["PRM-3: up/s.ts: changed", "PRM-4: up/s.ts: missing", "PRM-8: up/s.ts: changed", "PRM-9: up/gone.ts: missing"]);
    // A change inside a block, a CRLF copy of the same text, and a second block of the same name.
    writeFileSync(join(r.base, "up/s.ts"), src("one();", fnText.replace("a; // keep", "a + 1; // keep")));
    assert.deepEqual(countLedger(r.dir).noEntryUpstreamChanged, ["PRM-1: up/s.ts: changed", "PRM-3: up/s.ts: changed", "PRM-4: up/s.ts: missing", "PRM-8: up/s.ts: changed", "PRM-9: up/gone.ts: missing"]);
    writeFileSync(join(r.base, "up/s.ts"), src("one();").replace(/\n/g, "\r\n"));
    assert.ok(!countLedger(r.dir).noEntryUpstreamChanged.some((s: string) => s.startsWith("PRM-1:") || s.startsWith("PRM-2:")), "CRLF does not change a block's hash");
    // An arrow without braces is not a block, whatever its second line says.
    for (const body of ["const f = (x) => x\n  .map((y) => y + 1);", "const f = (x) => x ? 1\n  : 2;", "const f = (x) => x &&\n  y();"]) {
      writeFileSync(join(r.base, "up/s.ts"), `${body}\n`);
      const arrow = repo(["t/b.test.ts"], {
        "promises.json": { "PRM-1": { state: "active", en: "arrow block", ja: "あ", no_entry: why({ "up/s.ts": { block: "f", sha256: sha(body.split("\n")[0]) } }) } },
        "tests.json": { "TST-1": { file: "t/b.test.ts", promises: ["PRM-1"] } },
        "test-index.json": { "t/b.test.ts": { kind: "B" } },
      });
      mkdirSync(join(arrow.base, "up"));
      writeFileSync(join(arrow.base, "up/s.ts"), `${body}\n`);
      assert.deepEqual(countLedger(arrow.dir).noEntryUpstreamChanged, ["PRM-1: up/s.ts: missing"], body);
      arrow.done();
    }
    // A braced arrow or function expression that an expression goes on from is not a block either; one indented in a describe callback is.
    for (const [body, block] of [
      ["const f = function () { return 1 }\n  || function () { return 2 };", undefined],
      ["const f = (x) => { return x }\n  .call();", undefined],
      ["const f = (x) => { return x } as F;", undefined],
      ["const f = (x) => { return x }\nf();", "const f = (x) => { return x }"],
      ['describe("d", () => {\n  const f = () => {\n    return 1;\n  };\n});', "  const f = () => {\n    return 1;\n  }"],
      // A local of the same name inside another function does not hide a top-level definition.
      ["function f() { return 1 }\nfunction g() {\n  const f = () => { return 2 };\n}", "function f() { return 1 }"],
    ] as [string, string | undefined][]) {
      const brace = repo(["t/b.test.ts"], {
        "promises.json": { "PRM-1": { state: "active", en: "braced block", ja: "あ", no_entry: why({ "up/s.ts": { block: "f", sha256: sha(block ?? body) } }) } },
        "tests.json": { "TST-1": { file: "t/b.test.ts", promises: ["PRM-1"] } },
        "test-index.json": { "t/b.test.ts": { kind: "B" } },
      });
      mkdirSync(join(brace.base, "up"));
      writeFileSync(join(brace.base, "up/s.ts"), `${body}\n`);
      assert.deepEqual(countLedger(brace.dir).noEntryUpstreamChanged, block === undefined ? ["PRM-1: up/s.ts: missing"] : [], body);
      brace.done();
    }
    writeFileSync(join(r.base, "up/s.ts"), src("function login() {}"));
    assert.ok(countLedger(r.dir).noEntryUpstreamChanged.includes("PRM-1: up/s.ts: missing"), "a name found twice is missing");
  } finally {
    r.done();
  }
});

test("an Upstream behavior unchanged no_entry may name its files from upstream-files.json as a path or a path#block, and a promise whose mutation targets all sit in the table's upstream files needs no reason of its own", () => {
  const sha = (t: string) => createHash("sha256").update(t).digest("hex");
  const fnText = "function login(a) {\n  return a;\n}";
  const src = `${fnText}\nother();\n`;
  const ref = (...files: string[]) => ({ en: "Upstream behavior unchanged: the upstream file is not modified", ja: "上流の動きのまま", upstream: { files } });
  const table = { _note: "pins", commit: "fb3086369", files: { "up/s.ts": { login: sha(fnText) }, "up/w.ts": sha("w1"), "up/v.ts": sha("v1") }, upstream: ["up/w.ts", "up/v.ts"] };
  const r = repo(["t/b.test.ts", "t/c.test.ts"], {
    "promises.json": {
      "PRM-1": { state: "active", en: "whole file from the table", ja: "あ", no_entry: ref("up/w.ts") },
      "PRM-2": { state: "active", en: "block from the table", ja: "い", no_entry: ref("up/s.ts#login") },
      "PRM-3": { state: "active", en: "path the table lacks", ja: "う", no_entry: ref("up/none.ts") },
      "PRM-4": { state: "active", en: "whole file where the table pins blocks", ja: "え", no_entry: ref("up/s.ts") },
      "PRM-5": { state: "active", en: "block the table lacks", ja: "お", no_entry: ref("up/s.ts#logout") },
      "PRM-6": { state: "active", en: "block where the table pins the whole file", ja: "か", no_entry: ref("up/w.ts#login") },
      "PRM-7": { state: "active", en: "bad items", ja: "き", no_entry: ref("../x.ts") },
      "PRM-8": { state: "active", en: "empty block name", ja: "く", no_entry: ref("up/s.ts#") },
      "PRM-9": { state: "active", en: "no items", ja: "け", no_entry: ref() },
      "PRM-10": { state: "active", en: "targets all in upstream files", ja: "こ" },
      "PRM-11": { state: "active", en: "a target outside upstream files", ja: "さ" },
      "PRM-12": { state: "active", en: "no targets", ja: "し" },
      "PRM-13": { state: "active", en: "a target without a file", ja: "す" },
      "PRM-14": { state: "active", en: "commit beside the list", ja: "せ", no_entry: { ...ref("up/w.ts"), upstream: { commit: "fb3086369", files: ["up/w.ts"] } } },
    },
    "tests.json": { "TST-1": { file: "t/b.test.ts", promises: Array.from({ length: 14 }, (_, i) => `PRM-${i + 1}`) } },
    "test-index.json": { "t/b.test.ts": { kind: "B" }, "t/c.test.ts": { kind: "C", no_entry: ref("up/v.ts", "up/s.ts#login") } },
    "mutations.json": [
      { promise: "PRM-10", file: "up/w.ts", find: "a", replace: "b", expect_red: ["TST-1"] },
      { promise: "PRM-10", file: "./up/v.ts", find: "a", replace: "b", expect_red: ["TST-1"] },
      { promise: "PRM-11", file: "up/w.ts", find: "a", replace: "b", expect_red: ["TST-1"] },
      { promise: "PRM-11", file: "up/s.ts", find: "a", replace: "b", expect_red: ["TST-1"] },
      { promise: "PRM-13", file: "up/w.ts", find: "a", replace: "b", expect_red: ["TST-1"] },
      { promise: "PRM-13", find: "a", replace: "b", expect_red: ["TST-1"] },
    ],
    "upstream-files.json": table,
  });
  mkdirSync(join(r.base, "up"));
  writeFileSync(join(r.base, "up/s.ts"), src);
  writeFileSync(join(r.base, "up/w.ts"), "w1");
  writeFileSync(join(r.base, "up/v.ts"), "v1");
  const write = (data: unknown) => writeFileSync(join(r.dir, "upstream-files.json"), JSON.stringify(data));
  try {
    const c = countLedger(r.dir);
    const lacks = "not in upstream-files.json";
    assert.deepEqual(c.noEntryUpstreamChanged, [`PRM-3: up/none.ts: ${lacks}`, `PRM-4: up/s.ts: ${lacks}`, `PRM-5: up/s.ts#logout: ${lacks}`, `PRM-6: up/w.ts#login: ${lacks}`]);
    assert.deepEqual(c.noEntryBadShape, ["PRM-7", "PRM-8", "PRM-9", "PRM-14"]);
    assert.deepEqual(c.promisesWithoutEntry, ["PRM-3", "PRM-4", "PRM-5", "PRM-6", "PRM-7", "PRM-8", "PRM-9", "PRM-11", "PRM-12", "PRM-13", "PRM-14"]);
    // A change in a pinned file breaks the reasons that look it up, and an upstream file that changed takes back the reason of the promises whose targets sit in it.
    writeFileSync(join(r.base, "up/v.ts"), "v2");
    writeFileSync(join(r.base, "up/s.ts"), src.replace("return a", "return b"));
    const d = countLedger(r.dir);
    assert.deepEqual([...d.noEntryUpstreamChanged].sort(), ["PRM-2: up/s.ts#login: changed", `PRM-3: up/none.ts: ${lacks}`, `PRM-4: up/s.ts: ${lacks}`, `PRM-5: up/s.ts#logout: ${lacks}`, `PRM-6: up/w.ts#login: ${lacks}`, "t/c.test.ts: up/s.ts#login: changed", "t/c.test.ts: up/v.ts: changed", "upstream-files.json: up/v.ts: changed"]);
    assert.ok(d.promisesWithoutEntry.includes("PRM-2") && d.promisesWithoutEntry.includes("PRM-10") && !d.promisesWithoutEntry.includes("PRM-1"));
    rmSync(join(r.base, "up/w.ts"));
    assert.ok(countLedger(r.dir).noEntryUpstreamChanged.includes("upstream-files.json: up/w.ts: missing"));
    // A table of a wrong shape is a read error. The tables that change files have no upstream list, so only the files check can refuse them.
    const pins = (files: unknown) => ({ commit: table.commit, files });
    assert.doesNotThrow(() => (write(pins({ "up/a.ts": sha("x") })), countLedger(r.dir)));
    for (const bad of [
      [],
      { ...table, commit: "main" },
      pins({ "up/a#b.ts": sha("x") }),
      pins({ "../a.ts": sha("x") }),
      pins({ "up/a.ts": "abc" }),
      pins({ "up/a.ts": {} }),
      pins({ "up/a.ts": { login: "abc" } }),
      { ...table, upstream: ["up/s.ts"] },
      { ...table, upstream: ["up/none.ts"] },
      { ...table, upstream: "up/w.ts" },
      { ...table, extra: 1 },
    ]) {
      write(bad);
      assert.throws(() => countLedger(r.dir), /upstream-files\.json/, JSON.stringify(bad));
    }
  } finally {
    r.done();
  }
});

test("countLedger counts active promises tied only to unsorted upstream tests apart, as not yet judged", () => {
  const ok = { en: "Could not trace the call", ja: "追えない" };
  const r = repo(["up/u1.test.ts", "up/u2.test.ts", "up/u3.test.ts", "up/b.test.ts", "up/a.test.ts", "up/x.test.ts", "t/own.test.ts"], {
    "promises.json": {
      "PRM-1": { state: "active", en: "only unsorted", ja: "あ" },
      "PRM-2": { state: "active", en: "unsorted and B", ja: "い" },
      "PRM-3": { state: "active", en: "unsorted and A", ja: "う" },
      "PRM-4": { state: "active", en: "unsorted, with a reason", ja: "え", no_entry: ok },
      "PRM-5": { state: "retired", en: "retired", ja: "お" },
      "PRM-6": { state: "active", en: "unindexed outside upstream", ja: "か" },
      "PRM-7": { state: "current", en: "unsorted via check", ja: "き", check: ["TST-6"] },
      "PRM-8": { state: "active", en: "unsorted and unindexed outside upstream", ja: "く" },
      "PRM-9": { state: "active", en: "unsorted and excluded", ja: "け" },
    },
    "tests.json": {
      "TST-1": { file: "up/u1.test.ts", promises: ["PRM-1", "PRM-2", "PRM-3", "PRM-4", "PRM-5"] },
      "TST-2": { file: "up/b.test.ts", promises: ["PRM-2"] },
      "TST-3": { file: "up/a.test.ts", promises: ["PRM-3"] },
      "TST-4": { file: "t/own.test.ts", promises: ["PRM-6"] },
      "TST-6": { file: "up/u2.test.ts" },
      "TST-7": { file: "up/u3.test.ts", promises: ["PRM-8", "PRM-9"] },
      "TST-8": { file: "t/own.test.ts", promises: ["PRM-8"] },
      "TST-9": { file: "up/x.test.ts", promises: ["PRM-9"] },
    },
    "test-index.json": {
      _upstream: ["up"],
      "up/b.test.ts": { kind: "B" },
      "up/a.test.ts": { kind: "A", no_requirement: "Requirement not yet decided" },
      "up/x.test.ts": { excluded: "Dev-tool test, not part of the product" },
    },
  });
  try {
    const c = countLedger(r.dir);
    assert.deepEqual(c.promisesPendingSort, ["PRM-1", "PRM-7", "PRM-8", "PRM-9"], "an unindexed file outside _upstream or an excluded file gives no kind");
    assert.deepEqual(c.promisesWithoutEntry, ["PRM-2"], "a promise counted here is not also pending");
    assert.match(report(c), /^active promises not yet judged: no tied test has a kind, one is unsorted under _upstream: 4 \(PRM-1, PRM-7, PRM-8, PRM-9\)$/m);
    assert.doesNotMatch(report(c), /^# code files/m);
  } finally {
    r.done();
  }
});

test("main --max ends with 1 only when a capped count is over its max, and with 2 on a bad --max", () => {
  const r = repo(["up/1.test.ts", "up/2.test.ts", "t/a.test.ts"], {
    "promises.json": { "PRM-1": { state: "active", en: "a", ja: "あ" } },
    "tests.json": { "TST-1": { file: "t/a.test.ts", promises: ["PRM-1"] } },
    "test-index.json": { _upstream: ["up"], "t/a.test.ts": { kind: "A" } },
  });
  const err = console.error;
  const log = console.log;
  const said: string[] = [];
  console.error = (x: string) => said.push(x);
  console.log = () => {};
  try {
    assert.equal(main(["--ledger", r.dir]), 0, "without --max a gap never fails");
    assert.equal(main(["--ledger", r.dir, "--json"]), 0);
    assert.equal(main(["--ledger", r.dir, "--max", "unsorted=2,a_without_requirement=1,promise_without_entry=0"]), 0, "equal to the max passes");
    assert.equal(main(["--ledger", r.dir, "--max", "unsorted=1"]), 1);
    assert.match(said.at(-1) ?? "", /^unsorted: 2 is over its max 1$/);
    assert.equal(main(["--ledger", r.dir, "--max", "unsorted=5,a_without_requirement=0"]), 1);
    assert.match(said.at(-1) ?? "", /^a_without_requirement: 1 is over its max 0$/);
    for (const bad of ["unsorted", "unsorted=-1", "colour=1", "unsorted=1,", "toString=1"]) assert.equal(main(["--ledger", r.dir, "--max", bad]), 2, bad);
    writeFileSync(join(r.dir, "promises.json"), "{");
    assert.equal(main(["--ledger", r.dir, "--max", "unsorted=0"]), 2, "a broken file still ends with 2");
  } finally {
    console.error = err;
    console.log = log;
    r.done();
  }
});

test("countLedger counts a promise as entered only through an a_tests title the machine confirms, and takes no_entry from every tied file", () => {
  const ok = { en: "Internal mechanism: no route reaches it", ja: "内部の仕組み" };
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ledger-")));
  const dir = join(base, ".vicara", "ledger");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(base, "t"));
  const server = [
    'test("posts a message", async () => {',
    '  const r = await fetch("/login", { headers: { cookie: "s=1" } }); // { not a block',
    '  expect(r.status).toBe(200);',
    "});",
    'test("parses a header", () => {',
    '  expect(parse("a")).toEqual({ a: "}" });',
    "});",
    'test("bare fetch", async () => { await fetch("/x"); });',
    'test("twice", () => {});',
    'test("twice", () => {}); // twice',
  ].join("\n");
  writeFileSync(join(base, "t", "server.test.ts"), server);
  const helper = [
    'test("calls a plain helper", () => { h(); });',
    'const h = () => g();',
    'const g = () => fetch("/y", { headers: { cookie: "s=1" } });',
    'describe("later", () => { fetch("/y", { headers: { cookie: "s=1" } }); });',
    'test("names an entrance in comments", () => {',
    '  // fetch("/z", { headers: { cookie: "s=1" } })',
    '  /* fetch(u, { cookie }) */ expect(1).toBe(1);',
    "});",
  ].join("\n");
  writeFileSync(join(base, "t", "helper.test.ts"), helper);
  writeFileSync(join(base, "t", "unit.test.ts"), "");
  writeFileSync(join(base, "t", "page.test.ts"), "");
  const files: Record<string, unknown> = {
    "promises.json": {
      "PRM-1": { state: "active", en: "named A test", ja: "あ" },
      "PRM-2": { state: "active", en: "named B test", ja: "い" },
      "PRM-3": { state: "active", en: "whole file only", ja: "う" },
      "PRM-4": { state: "active", en: "unproven title", ja: "え" },
      "PRM-5": { state: "active", en: "every file has a reason", ja: "お" },
      "PRM-6": { state: "active", en: "one file has no reason", ja: "か" },
      "PRM-7": { state: "active", en: "own reason wins", ja: "き", no_entry: ok },
      "PRM-8": { state: "active", en: "helper without its own block", ja: "く" },
      "PRM-9": { state: "active", en: "entrance only in comments", ja: "け" },
    },
    "tests.json": {
      "TST-1": { name: "posts a message", file: "t/server.test.ts", promises: ["PRM-1"] },
      "TST-2": { name: "parses a header", file: "t/server.test.ts", promises: ["PRM-2"] },
      "TST-3": { file: "t/server.test.ts", promises: ["PRM-3"] },
      "TST-4": { name: "bare fetch", file: "t/server.test.ts", promises: ["PRM-4"] },
      "TST-5": { name: "u", file: "t/unit.test.ts", promises: ["PRM-5", "PRM-6", "PRM-7"] },
      "TST-6": { name: "p", file: "t/page.test.ts", promises: ["PRM-5"] },
      "TST-7": { name: "s", file: "t/server.test.ts", promises: ["PRM-6"] },
      "TST-8": { name: "calls a plain helper", file: "t/helper.test.ts", promises: ["PRM-8"] },
      "TST-9": { name: "names an entrance in comments", file: "t/helper.test.ts", promises: ["PRM-9"] },
    },
    "test-index.json": {
      _entrances: [{ call: "\\bfetch\\(", with: ["cookie", "authorization"] }],
      "t/server.test.ts": { kind: "C", a_tests: ["posts a message", "bare fetch", "twice", "absent"] },
      "t/unit.test.ts": { kind: "D", no_entry: ok },
      "t/page.test.ts": { kind: "B", no_entry: ok },
      "t/helper.test.ts": { kind: "C", a_tests: ["calls a plain helper", "names an entrance in comments"] },
    },
  };
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(data));
  try {
    const c = countLedger(dir);
    assert.deepEqual(c.aTestsUnproven, [
      "t/server.test.ts: bare fetch: calls an entrance without what _entrances requires with it",
      "t/server.test.ts: twice: title found 2 times",
      "t/server.test.ts: absent: title found 0 times",
      "t/helper.test.ts: calls a plain helper: calls no entrance listed in _entrances",
      "t/helper.test.ts: names an entrance in comments: calls no entrance listed in _entrances",
    ]);
    assert.deepEqual(c.promisesWithoutEntry, ["PRM-2", "PRM-3", "PRM-4", "PRM-6", "PRM-8", "PRM-9"], "PRM-1 is entered; PRM-5 and PRM-7 give reasons");
    assert.match(report(c), /^a_tests the machine could not confirm as entrance tests: 5 /m);
    const idx = files["test-index.json"] as Record<string, Record<string, unknown>>;
    idx["t/page.test.ts"] = { kind: "A", requirements: [], no_requirement: "Not decided", a_tests: ["x"], no_entry: { en: "Because", ja: "x" } };
    delete idx._entrances;
    writeFileSync(join(dir, "test-index.json"), JSON.stringify(idx));
    const d = countLedger(dir);
    assert.ok(d.aTestsUnproven.includes("t/page.test.ts: (a_tests): only a B, C or D file names A tests"));
    assert.ok(d.aTestsUnproven.includes("t/server.test.ts: posts a message: no _entrances in test-index.json"));
    assert.ok(d.noEntryBadShape.includes("t/page.test.ts"));
    assert.ok(!d.promisesWithoutEntry.includes("PRM-5"), "a tied A file needs no reason");
    assert.equal(main(["--ledger", dir, "--max", "a_test_unproven=0"]), 1);
    for (const bad of ["fetch", [{ call: "(" }], [{ call: "x", with: [] }]]) {
      writeFileSync(join(dir, "test-index.json"), JSON.stringify({ ...idx, _entrances: bad }));
      assert.throws(() => countLedger(dir), /_entrances/);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("an a_tests title is confirmed only through the test's own live code: comments are blanked, the call must be outside strings and the title, a helper counts for one hop only, and a form the masks cannot read leaves the title unproven", () => {
  const F = 'fetch("/z", { headers: { cookie: "s=1" } });';
  const T = 'test("zq probe", ';
  const ts: [string, boolean, string[]][] = [
    ["direct", true, [`${T}() => { ${F} });`]],
    ["test-commented", false, [`// ${T}() => { ${F} });`]],
    ["comment-brace", false, ['describe("d", () => {', `  ${T}/* { */ () => { expect(1).toBe(1); });`, `  test("o", () => { ${F} });`, "});"]],
    ["arrow-comment", false, [`${T}() => /* { fetch(u, { cookie }) } */ expect(1).toBe(1));`]],
    ["braceless-test", false, [`${T}() => expect(1).toBe(1));`, `test("u", () => { ${F} });`]],
    ["title-prefix", false, [`test("zq probe extra", () => { ${F} });`]],
    // A helper of the same file counts for one hop, wherever it is defined; anything further does not.
    ["plain-function", true, [`${T}() => { h(); });`, `function h() { ${F} }`]],
    ["def-before", true, [`const go = async (url = "/") => { await ${F} };`, `${T}async () => { await go(); });`]],
    ["spread-call", true, [`${T}() => { f(...h()); });`, `function h() { ${F} }`]],
    ["hop-expression-arrow", true, [`${T}() => { h(); });`, `const h = () => fetch("/z", { headers: { cookie: "s=1" } });`]],
    ["hop-export-async", true, [`${T}() => { h(); });`, `export async function h() { ${F} }`]],
    ["hop-no-entrance", false, [`${T}() => { h(); });`, "function h() { return 1; }"]],
    ["hop-two-levels", false, [`${T}() => { h(); });`, "function h() { g(); }", `function g() { ${F} }`]],
    ["hop-method", false, [`${T}() => { o.h(); });`, `function h() { ${F} }`]],
    ["hop-defined-twice", false, [`${T}() => { h(); });`, `function h() { ${F} }`, "function h() { return 1; }"]],
    ["hop-comment-only", false, [`${T}() => { h(); });`, `function h() { // ${F}`, "}"]],
    ["hop-string-only", false, [`${T}() => { h(); });`, 'function h() { const s = "fetch(u, cookie"; }']],
    ["hop-with-missing", false, [`${T}() => { h(); });`, 'function h() { fetch("/z"); }']],
    // A helper indented at the start of its line counts too (one in a describe callback); one after other code on its line does not.
    ["hop-indented", true, [`${T}() => { h(); });`, `  function h() { ${F} }`]],
    ["hop-in-describe", true, ['describe("d", () => {', `  const h = async () => { ${F} };`, `  ${T}async () => { await h(); });`, "});"]],
    ["hop-name-in-const", true, [`${T}() => { on(); });`, `  const on = () => { ${F} };`]],
    ["hop-top-over-local", true, [`${T}() => { h(); });`, `function h() { ${F} }`, "function g() {", "  const h = () => { return 1; };", "}"]],
    ["hop-after-code", false, [`${T}() => { h(); });`, `x(); function h() { ${F} }`]],
    ["no-helper-no-entrance", false, [`${T}() => { expect(1).toBe(1); });`]],
    // A "/api/x" inside a template literal or beside one is plain text for `with`; a quote or a nested template literal inside a ${...} is read, a "/" there is not.
    ["template-quote", true, [`${T}() => {`, '  const u = `/z${q ? "?a" : ""}`;', `  ${F}`, "});"]],
    ["template-quote-brace", true, [`${T}() => {`, "  const u = `/z${q ? '}' : \"{\"}`;", `  ${F}`, "});"]],
    ["template-quote-open", false, [`${T}() => {`, '  const u = `/z${q ? "?a}`;', `  ${F}`, "});"]],
    ["template-backtick", true, [`${T}() => {`, '  const u = `/z${q ? `a` : ""}`;', `  ${F}`, "});"]],
    ["template-nested-deep", true, [`${T}() => {`, '  const u = `!x ${JSON.stringify({ c: `t "$${k}" = a}`, d: [1] })}`;', `  ${F}`, "});"]],
    ["template-nested-open", false, [`${T}() => {`, "  const u = `/z${`${\"a}`}`;", `  ${F}`, "});"]],
    ["template-nested-slash", false, [`${T}() => {`, "  const u = `/z${q ? `${s.split(/a/)}` : 1}`;", `  ${F}`, "});"]],
    ["template-nested-too-deep", false, [`${T}() => {`, `  const u = ${"`${".repeat(40)}x${"}`".repeat(40)};`, `  ${F}`, "});"]],
    ["template-nested-hides-call", false, [`${T}() => {`, '  const u = `${`fetch(u, { headers: { cookie: "s=1" } })`}`;', "});"]],
    ["with-template-base", true, [`${T}() => { fetch(\`\${base}/api/x\`, { headers: { cookie: "s=1" } }); });`]],
    ["with-concat-base", true, [`${T}() => { fetch(\`\${base}\` + "/api/x", { headers: { cookie: "s=1" } }); });`]],
    ["with-quote-in-template", true, [`${T}() => { fetch(\`\${q ? "a" : "b"}/api/x\`, { headers: { cookie: "s=1" } }); });`]],
    // Forms the masks cannot read leave every title of the file unproven; the plain forms beside them still read.
    ["template-plain", true, [`${T}() => {`, "  const u = `/z${q}`;", `  ${F}`, "});"]],
    ["template-slash", false, [`${T}() => {`, "  const u = `/z${s.split(/a/)}`;", `  ${F}`, "});"]],
    ["slash-in-string", true, [`${T}() => { const u = "https://x/y"; ${F} });`]],
    // In TypeScript and JavaScript a "/" reads as division or a regular expression from what comes before it; a regular expression is blanked like a string.
    ["regex-slashes", false, ['describe("d", () => {', `  ${T}() => { expect(s).toMatch(/^https:\\/\\//); });`, `  test("u", () => { ${F} });`, "});"]],
    ["regex-brace", true, [`${T}() => { expect(s).toMatch(/[}]/); ${F} });`]],
    ["plusplus-slash", true, [`${T}() => { const r = i++ / 2; const s = "/"; ${F} });`]],
    ["paren-divide", true, [`${T}() => { const r = (a + b) / 2 / c; const s = "/"; ${F} });`]],
    ["name-divide", true, [`${T}() => { const r = n / 2; const s = "/"; ${F} });`]],
    ["number-divide", true, [`${T}() => { const r = 1.5 / 2; const s = "/"; ${F} });`]],
    ["dot-keyword-divide", true, [`${T}() => { const r = o.return / 2; const s = "/"; ${F} });`]],
    ["typeof-regex", true, [`${T}() => { const k = typeof /}/; ${F} });`]],
    ["typeof-quote", true, [`${T}() => { const k = typeof /"/; ${F} const q = "x"; });`]],
    ["default-regex", false, ['export default /test("zq probe", () => { fetch("z", { headers: { cookie: "s=1" } }); })/;']],
    ["regex-class-slash", true, [`${T}() => { const r = /[/"]/; ${F} });`]],
    ["regex-escaped-slash", true, [`${T}() => { const r = /a\\/"/; ${F} });`]],
    ["regex-call", false, [`${T}() => { const r = /fetch\\(u, cookie/; });`]],
    ["if-regex", false, [`${T}() => { if (x) /a/.test(s); ${F} });`]],
    ["brace-slash", false, [`${T}() => { {} /a/.test(s); ${F} });`]],
    ["regex-open", false, [`${T}() => {`, "  const r = /a;", `  ${F}`, "});"]],
    // The call must be live code: a string that spells it, or a parenthesized expression that calls nothing, does not count.
    ["string-call", false, [`${T}() => { const s = "fetch(u, cookie"; });`]],
    ["paren-group", false, [`const x = ("zq probe", ${F.slice(0, -1)});`]],
    ["return-paren", false, [`function f() { return ("zq probe", ${F.slice(0, -1)}); }`]],
    ["if-paren", false, [`if (x) ("zq probe", ${F.slice(0, -1)});`]],
    ["while-paren", false, [`while (c) ("zq probe", ${F.slice(0, -1)});`]],
    ["default-paren", false, [`export default ("zq probe", ${F.slice(0, -1)});`]],
    ["extends-paren", false, [`class A extends ("zq probe", ${F.slice(0, -1)}, B) {}`]],
    ["each-call", true, [`test.each([1])("zq probe", () => { ${F} });`]],
    ["each-space-call", true, [`test.each ([1])("zq probe", () => { ${F} });`]],
    // A blank between a name and the title's "(" means no call, whatever the word: the list of keywords cannot be whole.
    ["space-call", false, [`test ("zq probe", () => { ${F} });`]],
    ["with-paren", false, [`with ("zq probe", ${F.slice(0, -1)}) {}`]],
    ["with-nospace", false, [`with("zq probe", ${F.slice(0, -1)}) {}`]],
  ];
  const other: [string, string, boolean, string][] = [
    ["tsx-plain", "zq probe", false, `test("zq probe", () => { ${F} });\n`],
    ["rs-lifetime", "zq_probe", true, `#[test]\nfn zq_probe<'a>() -> Result<(), E> where E: Debug {\n    c.post("/token").header("cookie", "s");\n}\n`],
    ["rs-static", "zq_probe", false, `#[test]\nfn zq_probe() {\n    let x: &'static str = "a";\n}\n#[test]\nfn other() { c.post("/token").header("cookie", "s"); }\n`],
    ["rs-divide", "zq_probe", true, `#[test]\nfn zq_probe() {\n    let r = a / 2;\n    c.post("/token").header("cookie", "s");\n}\n`],
    ["rs-char-hex", "zq_probe", true, `#[test]\nfn zq_probe() {\n    let q = '\\x22';\n    c.post("/token").header("cookie", "s");\n}\n`],
    ["rs-char-odd", "zq_probe", false, `#[test]\nfn zq_probe() {\n    let q = '\\u{1234567}';\n    c.post("/token").header("cookie", "s");\n}\n`],
    ["rs-helper", "zq_probe", true, `#[test]\nfn zq_probe() {\n    signin(&client);\n}\nfn signin(c: &Client) {\n    c.post("/token").header("cookie", "s");\n}\n`],
    ["rs-self-call", "zq_probe", false, `#[test]\nfn zq_probe() { Self::signin(&c); }\nfn signin(c: &C) { c.post("/token").header("cookie", "s"); }\n`],
    ["go-results", "TestZqProbe", true, "func TestZqProbe(t *testing.T) (int, error) {\n\thttp.Post(\"/token\", `cookie`)\n\treturn 0, nil\n}\n"],
    ["go-divide", "TestZqProbe", true, "func TestZqProbe(t *testing.T) {\n\tr := a / 2\n\thttp.Post(\"/token\", `cookie`)\n}\n"],
    ["swift-dict", "testZqProbe", true, `func testZqProbe() -> [String: Int] {\n    post("/token", cookie: c)\n}\n`],
    ["ts-return-object", "zqProbe", true, `function zqProbe(): { ok: boolean } {\n    fetch("/z", { headers: { cookie: "s=1" } });\n    return { ok: true };\n}\n`],
    ["swift-interp-quote", "testZqProbe", false, `func testZqProbe() {\n    let s = "a\\(b ? "x" : "y")"\n    post("/token", cookie: c)\n}\n`],
    ["swift-interp-plain", "testZqProbe", true, `func testZqProbe() {\n    let s = "a\\(b)"\n    post("/token", cookie: c)\n}\n`],
    ["swift-multiline", "testZqProbe", false, `func testZqProbe() {\n    let s = """\n    x\n    """\n    post("/token", cookie: c)\n}\n`],
    ["swift-raw", "testZqProbe", false, `func testZqProbe() {\n    let s = #"a"#\n    post("/token", cookie: c)\n}\n`],
    ["swift-regex", "testZqProbe", false, `func testZqProbe() {\n    let r = #/a/#\n    post("/token", cookie: c)\n}\n`],
    ["swift-divide", "testZqProbe", false, `func testZqProbe() {\n    let r = a / 2\n    post("/token", cookie: c)\n}\n`],
    ["swift-nested-comment", "testZqProbe", false, `func testZqProbe() {\n    /* a /* b */ c */\n    post("/token", cookie: c)\n}\n`],
    ["swift-protocol", "testZqProbe", false, `protocol P {\n    func testZqProbe()\n}\nextension Q {\n    var x: Int { post("/token", cookie: c) }\n}\n`],
    ["swift-bodiless", "testZqProbe", false, `protocol P {\n    func testZqProbe()\n    func other() { post("/token", cookie: c) }\n}\n`],
    ["rs-raw", "zq_probe", false, `#[test]\nfn zq_probe() {\n    let s = r"a\\d";\n    c.post("/token").header("cookie", "s");\n}\n`],
    ["rs-raw-hash", "zq_probe", false, `#[test]\nfn zq_probe() {\n    let s = r##########"a"##########;\n    c.post("/token").header("cookie", "s");\n}\n`],
    ["rs-raw-byte", "zq_probe", false, `#[test]\nfn zq_probe() {\n    let s = br"a";\n    c.post("/token").header("cookie", "s");\n}\n`],
    ["rs-raw-c", "zq_probe", false, `#[test]\nfn zq_probe() {\n    let s = cr"a";\n    c.post("/token").header("cookie", "s");\n}\n`],
    ["rs-plain-string", "zq_probe", true, `#[test]\nfn zq_probe() {\n    let s = "for /* r";\n    c.post("/token").header("cookie", "s");\n}\n`],
    ["rs-nested-comment", "zq_probe", false, `#[test]\nfn zq_probe() {\n    /* a /* b */ c */\n    c.post("/token").header("cookie", "s");\n}\n`],
    ["rs-if-call", "zq_probe", false, `#[test]\nfn other() {\n    if zq_probe(c) { c.post("/token").header("cookie", "s"); }\n}\n`],
    ["rs-suffix", "probe", false, `#[test]\nfn zq_probe() { c.post("/token").header("cookie", "s"); }\n`],
    ["ts-title-word", "fetch(u) with cookie", false, 'test("fetch(u) with cookie", () => { fetch(u); });\n'],
    ["ts-generic-return", "zqProbe", false, `function zqProbe(): Promise<{ fetch(cookie: string): void }> {\n    expect(1).toBe(1);\n}\n`],
    ["ts-union-return", "zqProbe", false, `function zqProbe(): { a: 1 } | { fetch(cookie: string): void } {\n    expect(1).toBe(1);\n}\n`],
    ["ts-declare", "zqProbe", false, `declare function zqProbe(): void\nconst h = () => { ${F} }\n`],
    ["ts-declare-if", "zqProbe", false, `declare function zqProbe(): void\nif (x) { ${F} }\n`],
    ["ts-declare-bare", "zqProbe", false, `declare function zqProbe()\nif (x) { ${F} }\n`],
    ["rs-bodiless-next", "zq_probe", false, `trait P {\n    fn zq_probe()\n    fn other() { c.post("/token").header("cookie", "s"); }\n}\n`],
    ["rs-trait-bodiless", "zq_probe", false, `trait P { fn zq_probe() }\nconst X: C = C { a: c.post("/token").header("cookie", "s") };\n`],
    ["go-interface-return", "TestZqProbe", false, "func TestZqProbe(t *testing.T) interface{ post(cookie int) } {\n\treturn nil\n}\n"],
    ["ts-arrow-return", "zqProbe", false, `function zqProbe(): () => { fetch(cookie: string): void } {\n    expect(1).toBe(1);\n}\n`],
    ["ts-predicate-return", "zqProbe", false, `function zqProbe(x: unknown): x is { fetch(cookie: string): void } {\n    expect(1).toBe(1);\n}\n`],
    ["ts-keyof-return", "zqProbe", false, `function zqProbe(): keyof { fetch(cookie: string): void } {\n    expect(1).toBe(1);\n}\n`],
    ["ts-plain-return", "zqProbe", true, `function zqProbe(): Promise<Array<string>> {\n    ${F}\n}\n`],
    ["ts-fn-arg-return", "zqProbe", false, `function zqProbe(): Promise<(x: string) => void> {\n    ${F}\n}\n`],
    ["ts-crlf-continue", "zq probe", false, `test("zq probe", () => {\r\n    const s = "fetch(u) \\\r\ncookie";\r\n});\r\n`],
    ["ts-crlf-plain", "zq probe", true, `test("zq probe", () => {\r\n    ${F}\r\n});\r\n`],
    ["rs-break-paren", "zq probe", false, `fn f() {\n    loop { break ("zq probe", c.post("/token").header("cookie", "s")); }\n}\n`],
    ["rs-const-generic-return", "zq_probe", false, `#[test]\nfn zq_probe() -> Arr<{ c.post("/token").header("cookie", "s"); 3 }> {\n}\n`],
    ["rs-mut-paren", "zq probe", false, `fn f() {\n    let r = &mut ("zq probe", c.post("/token").header("cookie", "s"));\n}\n`],
    ["rs-label-break", "zq probe", false, `fn f() {\n    'outer: loop { break 'outer ("zq probe", c.post("/token").header("cookie", "s")); }\n}\n`],
    ["rs-label-nospace", "zq probe", false, `fn f() {\n    'outer: loop { break 'outer("zq probe", c.post("/token").header("cookie", "s")); }\n}\n`],
    ["rs-long-label", "zq probe", false, `fn f() {\n    'a_label_that_is_longer_than_thirty_two_chars: loop { break 'a_label_that_is_longer_than_thirty_two_chars("zq probe", c.post("/token").header("cookie", "s")); }\n}\n`],
    ["rs-long-call", "zq probe", true, `fn f() {\n    check_a_helper_whose_name_is_longer_than_thirty_two("zq probe", c.post("/token").header("cookie", "s"));\n}\n`],
    ["rs-call-plain", "zq probe", true, `fn f() {\n    check("zq probe", c.post("/token").header("cookie", "s"));\n}\n`],
    ["swift-try-paren", "zq probe", false, `func f() {\n    try ("zq probe", post("/token", cookie: c))\n}\n`],
    ["rs-where-newline", "zq_probe", true, `#[test]\nfn zq_probe<T>() -> R<T>\nwhere\n    T: Debug,\n{\n    c.post("/token").header("cookie", "s");\n}\n`],
    ["go-raw-backslash", "TestZqProbe", false, "func TestZqProbe(t *testing.T) {\n\tre := `a\\d`\n\thttp.Post(\"/token\", `cookie`)\n}\n"],
  ];
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ledger-")));
  const dir = join(base, ".vicara", "ledger");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(base, "t"));
  const promises: Record<string, unknown> = {};
  const tests: Record<string, unknown> = {};
  const index: Record<string, unknown> = { _entrances: [{ call: "\\bfetch\\(|\\.post\\(|http\\.Post\\(|\\bpost\\(", with: ["cookie"] }] };
  const all: [string, string, boolean, string][] = [
    ...ts.map(([n, want, lines]): [string, string, boolean, string] => [`t/${n}.test.ts`, "zq probe", want, lines.join("\n") + "\n"]),
    ...other.map(([n, title, want, src]): [string, string, boolean, string] => [`t/${n}.${n.split("-")[0]}`, title, want, src]),
  ];
  all.forEach(([f, title, , src], i) => {
    writeFileSync(join(base, f), src);
    promises[`PRM-${i + 1}`] = { state: "active", en: f, ja: f };
    tests[`TST-${i + 1}`] = { name: title, file: f, promises: [`PRM-${i + 1}`] };
    index[f] = { kind: "C", a_tests: [title] };
  });
  for (const [name, data] of Object.entries({ "promises.json": promises, "tests.json": tests, "test-index.json": index })) writeFileSync(join(dir, name), JSON.stringify(data));
  try {
    const reasons = countLedger(dir).aTestsUnproven;
    const unproven = reasons.map((s: string) => s.slice(0, s.indexOf(":")));
    for (const [f, , want] of all) assert.equal(!unproven.includes(f), want, f);
    const odd = ["template-quote-open.test.ts", "template-nested-open.test.ts", "template-nested-slash.test.ts", "template-nested-too-deep.test.ts", "template-slash.test.ts", "if-regex.test.ts", "brace-slash.test.ts", "regex-open.test.ts", "tsx-plain.tsx", "rs-char-odd.rs", "swift-interp-quote.swift", "swift-multiline.swift", "swift-raw.swift", "swift-regex.swift", "swift-divide.swift", "swift-nested-comment.swift", "rs-raw.rs", "rs-raw-hash.rs", "rs-raw-byte.rs", "rs-raw-c.rs", "rs-nested-comment.rs", "go-raw-backslash.go"];
    for (const f of odd) assert.match(reasons.find((s: string) => s.startsWith(`t/${f}:`)) ?? "", /: the file has .*, which the machine cannot read$/, f);
    for (const s of reasons) if (/cannot read$/.test(s)) assert.ok(odd.some((f) => s.startsWith(`t/${f}:`)), `only the odd forms are unreadable: ${s}`);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("an a_tests title built at run time is confirmed through the one template literal whose ${...} it fills, and not when two templates or a bare ${...} could build it", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ledger-")));
  const dir = join(base, ".vicara", "ledger");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(base, "t"));
  writeFileSync(join(base, "t", "built.test.ts"), [
    "for (const on of [true, false]) {",
    '  test(`continues only when enabled (${on})`, async () => { await fetch("/x", { headers: { cookie: "s=1" } }); });',
    "}",
    'test(`twin ${1} a`, async () => { await fetch("/x", { headers: { cookie: "s=1" } }); });',
    'test(`twin 1 ${"a"}`, async () => { await fetch("/x", { headers: { cookie: "s=1" } }); });',
    'test(`${name}`, async () => { await fetch("/x", { headers: { cookie: "s=1" } }); });',
    'test(`plain (${on})`, () => {});',
  ].join("\n"));
  const titles = ["continues only when enabled (true)", "continues only when enabled (false)", "twin 1 a", "anything", "plain (true)"];
  writeFileSync(join(dir, "promises.json"), JSON.stringify({ "PRM-1": { state: "active", en: "a", ja: "あ" } }));
  writeFileSync(join(dir, "tests.json"), JSON.stringify({ "TST-1": { name: titles[0], file: "t/built.test.ts", promises: ["PRM-1"] } }));
  writeFileSync(join(dir, "test-index.json"), JSON.stringify({
    _entrances: [{ call: "\\bfetch\\(", with: ["cookie"] }],
    "t/built.test.ts": { kind: "C", a_tests: titles },
  }));
  try {
    const c = countLedger(dir);
    assert.deepEqual(c.aTestsUnproven, [
      "t/built.test.ts: twin 1 a: title found 2 times",
      "t/built.test.ts: anything: title found 0 times",
      "t/built.test.ts: plain (true): calls no entrance listed in _entrances",
    ]);
    assert.deepEqual(c.promisesWithoutEntry, [], "the title the test prints enters PRM-1");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a file with a form the masks cannot read leaves every one of its a_tests titles unproven, with the reason", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ledger-")));
  const dir = join(base, ".vicara", "ledger");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(base, "t"));
  const F = 'fetch("/z", { headers: { cookie: "s=1" } });';
  writeFileSync(join(base, "t", "odd.test.ts"), [`test("one", () => { ${F} });`, `test("two", () => { ${F} });`, "if (x) /a/.test(s);", ""].join("\n"));
  const files = {
    "promises.json": { "PRM-1": { state: "active", en: "a", ja: "あ" } },
    "tests.json": { "TST-1": { name: "one", file: "t/odd.test.ts", promises: ["PRM-1"] } },
    "test-index.json": { _entrances: [{ call: "\\bfetch\\(", with: ["cookie"] }], "t/odd.test.ts": { kind: "C", a_tests: ["one", "two"] } },
  };
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(data));
  try {
    const why = 'the file has a "/" outside a comment, which may divide or open a regular expression, which the machine cannot read';
    assert.deepEqual(countLedger(dir).aTestsUnproven, [`t/odd.test.ts: one: ${why}`, `t/odd.test.ts: two: ${why}`]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("an _entrances row with files counts only in those files, a row needs with or files, and a file it names must exist", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ledger-")));
  const dir = join(base, ".vicara", "ledger");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(base, "t"));
  const open = 'test("opens the sign-in page", async () => { await page.goto("/signin"); });';
  writeFileSync(join(base, "t", "public.test.ts"), open + "\n");
  writeFileSync(join(base, "t", "other.test.ts"), open + "\n");
  const files: Record<string, unknown> = {
    "promises.json": { "PRM-1": { state: "active", en: "a", ja: "あ" }, "PRM-2": { state: "active", en: "b", ja: "い" } },
    "tests.json": {
      "TST-1": { name: "opens the sign-in page", file: "t/public.test.ts", promises: ["PRM-1"] },
      "TST-2": { name: "opens the sign-in page", file: "t/other.test.ts", promises: ["PRM-2"] },
    },
    "test-index.json": {
      _entrances: [{ call: "\\bpage\\.goto\\(", files: ["./t/public.test.ts"] }, { call: "\\bfetch\\(", with: ["cookie"] }],
      "t/public.test.ts": { kind: "C", a_tests: ["opens the sign-in page"] },
      "t/other.test.ts": { kind: "C", a_tests: ["opens the sign-in page"] },
    },
  };
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(data));
  try {
    const c = countLedger(dir);
    assert.deepEqual(c.aTestsUnproven, ["t/other.test.ts: opens the sign-in page: calls no entrance listed in _entrances"]);
    assert.deepEqual(c.promisesWithoutEntry, ["PRM-2"], "the row without with enters only the file it names");
    const idx = files["test-index.json"] as Record<string, unknown>;
    for (const bad of [[{ call: "\\bpage\\.goto\\(" }], [{ call: "x", files: [] }], [{ call: "x", files: ["t/missing.test.ts"] }], [{ call: "x", with: ["y"], files: ["../outside.ts"] }]]) {
      writeFileSync(join(dir, "test-index.json"), JSON.stringify({ ...idx, _entrances: bad }));
      assert.throws(() => countLedger(dir), /_entrances/);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
