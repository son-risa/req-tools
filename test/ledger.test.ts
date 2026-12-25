import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
