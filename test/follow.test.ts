import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkFollowConfig, follow, followLines } from "../follow.ts";
import { main } from "../drift.ts";
import { DataError } from "../links.ts";
import type { FollowConfig, FollowNeeds } from "../types.ts";

const P = ".vicara/ledger/promises.json";
const M = ".vicara/ledger/mutations.json";
const card = (text: string, over: object = {}) => ({ state: "active", text, ...over });
const BASE: Record<string, unknown> = {
  [P]: { _note: "x", "PRM-1": card("one", { module: "a" }), "PRM-2": card("two", { module: "a" }), "PRM-3": card("three", { module: "b" }) },
  [M]: [{ file: "src/a.ts", promise: "PRM-1" }, { file: "src/b.ts", promise: "PRM-3" }],
  "data/rules.json": { rules: [{ id: 1, gate: "a" }, { id: 2, gate: "b" }] },
  "data/details.json": { RD: [{ id: 1, from: ["gate:a", "x"] }, { id: 2, from: ["gate:b"] }] },
  "docs/a.md": "a",
};
const promises = (over: object) => ({ [P]: { ...(BASE[P] as object), ...over } });
const config = (needs: FollowNeeds, over: object = {}): FollowConfig => ({ mode: "fail", units: [{ code: "^src/(.+)\\.ts$", name: "$1", needs, ...over }] });
const result = (c: FollowConfig, changed: string[], head: Record<string, unknown> = {}, messages = "", base: Record<string, unknown> = {}) =>
  follow(c, changed, (side, path) => {
    const v = (side === "head" ? { ...BASE, ...head } : { ...BASE, ...base })[path];
    // a code file is its text; the rest is JSON / コードの file は文のまま、ほかは JSON
    return v === undefined || v === null ? null : typeof v === "string" ? v : JSON.stringify(v);
  }, messages);
const run = (c: FollowConfig, changed: string[], head: Record<string, unknown> = {}, messages = "", base: Record<string, unknown> = {}) => {
  const r = result(c, changed, head, messages, base);
  return [...r.missing.map((m) => `${m.name}: ${m.needs.join(" ")}`), ...r.excused.map((e) => `- ${e}`)];
};

test("follow: a file tied to a promise by a target needs that promise to change; another promise is not enough", () => {
  const c = config({ promise: { by: "targets" } });
  assert.deepEqual(run(c, ["src/a.ts"]), ["a: promise"]);
  assert.deepEqual(run(c, ["src/a.ts"], promises({ "PRM-1": card("one, and more", { module: "a" }) })), []);
  assert.deepEqual(run(c, ["src/a.ts"], promises({ "PRM-3": card("other", { module: "b" }) })), ["a: promise"]);
  // a new promise counts once a target ties it to the file / 新しい約束は、的でその file と結んで初めて数える
  const added = promises({ "PRM-4": card("four", { module: "a" }) });
  assert.deepEqual(run(c, ["src/a.ts"], added), ["a: promise"]);
  assert.deepEqual(run(c, ["src/a.ts"], { ...added, [M]: [...(BASE[M] as object[]), { file: "src/a.ts", promise: "PRM-4" }] }), []);
});

test("follow: a file that is the same on both sides once its test items are taken out is not looked at", () => {
  const c = config({ promise: { by: "targets" } }, { testFrom: "^#\\[cfg\\(test\\)\\]" });
  const rs = (code: string, tests: string, after = "") =>
    `#[cfg(test)]\nuse helper::T;\n\nfn a() {\n    ${code}\n}\n\n#[cfg(test)]\nmod tests {\n    fn t() {\n        ${tests}\n    }\n}\n${after}`;
  const before = { "src/a.ts": rs("1", "t1", "fn b() {}\n") };
  assert.deepEqual(run(c, ["src/a.ts"], { "src/a.ts": rs("1", "t2", "fn b() {}\n") }, "", before), []);
  assert.equal(result(c, ["src/a.ts"], { "src/a.ts": rs("1", "t2", "fn b() {}\n") }, "", before).looked, 0);
  // code after a one-line test item, and code after the test module, are still code / 1 行の試験の項目の後ろ・試験の部の後ろもコード
  assert.deepEqual(run(c, ["src/a.ts"], { "src/a.ts": rs("2", "t1", "fn b() {}\n") }, "", before), ["a: promise"]);
  assert.deepEqual(run(c, ["src/a.ts"], { "src/a.ts": rs("1", "t1", "fn b() { 2 }\n") }, "", before), ["a: promise"]);
  // a one-line test item that opens and closes its braces ends on that line / 括弧を開いて閉じる 1 行の試験の項目は、その行で終わる
  const one = (n: string) => ({ "src/a.ts": `#[cfg(test)]\nfn noop() {}\n\nfn real() {\n    ${n}\n}\n#[cfg(test)]\nmod t { // c {\n    fn t() { let s = \"{\\\" {\"; let c = '}'; }\n}\nfn z() {}\n` });
  assert.equal(result(c, ["src/a.ts"], one("2"), "", one("1")).looked, 1);
  assert.equal(result(c, ["src/a.ts"], one("1"), "", one("1")).looked, 0);
  // a test item with no end: the whole file is code / 終わりの無い試験の項目は、全部をコードとみる
  assert.deepEqual(run(c, ["src/a.ts"], { "src/a.ts": "#[cfg(test)]\nmod tests {\n" }, "", { "src/a.ts": "#[cfg(test)]\nmod tests {\n    t\n" }), ["a: promise"]);
  // no test part on one side, or a new file: the whole file is code / 片側に試験の部分が無い・新しい file は、全部をコードとみる
  assert.deepEqual(run(c, ["src/a.ts"], { "src/a.ts": "fn a() { 1 }\n" }, "", before), ["a: promise"]);
  assert.deepEqual(run(c, ["src/a.ts"], { "src/a.ts": rs("1", "t2") }), ["a: promise"]);
  assert.throws(() => checkFollowConfig({ mode: "fail", units: [{ code: "^src/", name: "s", testFrom: "(", needs: { promise: { by: "any" } } }] }, "f.json"), /testFrom/u);
});

test("follow: a promise the branch added or changed with no target is named, so the fix is plain", () => {
  const c = config({ promise: { by: "targets" } });
  const added = promises({ "PRM-4": card("four", { module: "a" }), "PRM-3": card("three, more", { module: "b" }) });
  const r = result(c, ["src/a.ts"], added);
  // PRM-3 has a target (src/b.ts), so only PRM-4 is named / PRM-3 は src/b.ts と結ばれているので、挙げるのは PRM-4 だけ
  assert.deepEqual(r.untied, ["PRM-4"]);
  assert.match(followLines(r), /PRM-4: added or changed here, but no target ties it to a file/u);
  assert.deepEqual(result(c, ["src/a.ts"], { ...added, [M]: [...(BASE[M] as object[]), { file: "src/a.ts", promise: "PRM-4" }] }).untied, []);
  // nothing missing, nothing to name / 抜けが無ければ挙げない
  assert.deepEqual(result(c, ["src/b.ts"], added).untied, []);
});

test("follow: with part, any promise of the file's part counts, and one of another part does not", () => {
  const c = config({ promise: { by: "targets", part: "module" } });
  assert.deepEqual(run(c, ["src/a.ts"], promises({ "PRM-2": card("new", { module: "a" }) })), []);
  assert.deepEqual(run(c, ["src/a.ts"], promises({ "PRM-3": card("new", { module: "b" }) })), ["a: promise"]);
});

test("follow: by named, only a promise whose number is written in the named file counts", () => {
  const c = config({ promise: { by: "named", in: "tests/$1.ts" } });
  const by = { "tests/a.ts": "// PRM-1 and PRM-20" };
  const one = promises({ "PRM-1": card("one, and more", { module: "a" }) });
  assert.deepEqual(run(c, ["src/a.ts"], by, "", by), ["a: promise"]);
  assert.deepEqual(run(c, ["src/a.ts"], { ...by, ...one }, "", by), []);
  // PRM-2 is not PRM-20, and the same part does not make it count / PRM-2 は PRM-20 ではなく、部品が同じでも数えない
  assert.deepEqual(run(c, ["src/a.ts"], { ...by, ...promises({ "PRM-2": card("new", { module: "a" }) }) }, "", by), ["a: promise"]);
  // a promise the branch retired and took out of the file still counts / 枝で引退させて file から消した約束も数える
  const gone = promises({ "PRM-1": { ...card("one", { module: "a" }), state: "retired" } });
  assert.deepEqual(run(c, ["src/a.ts"], { ...gone, "tests/a.ts": "// PRM-20" }, "", by), []);
  // a new promise whose number the branch wrote there counts / 枝で足して番号も書いた約束は数える
  const four = promises({ "PRM-4": card("four", { module: "a" }) });
  assert.deepEqual(run(c, ["src/a.ts"], { ...four, "tests/a.ts": "// PRM-1, PRM-4" }, "", by), []);
  // DataError is what drift.ts ends with 2 for / drift.ts は DataError のとき 2 で終わる
  const error = (head: Record<string, unknown>, word: RegExp) =>
    assert.throws(() => run(c, ["src/a.ts"], head), (e: unknown) => e instanceof DataError && word.test(e.message));
  error(one, /枝の先に無い/u);
  error({ ...one, "tests/a.ts": "none" }, /番号が 1 つも無い/u);
  const check = (promise: object) => () => checkFollowConfig({ mode: "fail", units: [{ code: "^src/", name: "s", needs: { promise } }] }, "f.json");
  assert.doesNotThrow(check({ by: "named", in: "x" }));
  assert.throws(check({ by: "named" }), /needs\.promise/u);
  assert.throws(check({ by: "named", in: "x", part: "module" }), /part（知らない欄）/u);
  assert.throws(check({ by: "any", in: "x" }), /in（知らない欄）/u);
});

test("follow: by named, a promise that changed but is not written in the named file is told to be written there, not to get a target", () => {
  const c = config({ promise: { by: "named", in: "tests/$1.ts" } });
  const by = { "tests/a.ts": "// PRM-1" };
  const r = result(c, ["src/a.ts"], { ...by, ...promises({ "PRM-4": card("four"), "PRM-2": card("two", { state: "retired" }) }) }, "", by);
  assert.deepEqual([r.untied, r.unwritten], [[], [{ name: "a", in: "tests/a.ts", ids: ["PRM-4"] }]]);
  assert.match(followLines(r), /a: only the promises whose numbers are written in tests\/a\.ts count; PRM-4 changed here but is not written there/u);
  assert.doesNotMatch(followLines(r), /a target to the file/u);
  // nothing changed: the file is still named; a unit seen by target does not name one / 何も変わっていなくても file は示す。的で見る組は示さない
  assert.match(followLines(result(c, ["src/a.ts"], by, "", by)), /written in tests\/a\.ts count \//u);
  assert.deepEqual(result(config({ promise: { by: "targets" } }), ["src/a.ts"]).unwritten, []);
});

test("follow: a file with no target, and by any, take any promise that changed", () => {
  const other = promises({ "PRM-3": card("new", { module: "b" }) });
  assert.deepEqual(run(config({ promise: { by: "targets" } }), ["src/c.ts"]), ["c: promise"]);
  assert.deepEqual(run(config({ promise: { by: "targets" } }), ["src/c.ts"], other), []);
  assert.deepEqual(run(config({ promise: { by: "any" } }), ["src/a.ts"], other), []);
});

test("follow: only what a promise says and whether it holds count; a date or a check name does not", () => {
  const c = config({ promise: { by: "targets" } });
  assert.deepEqual(run(c, ["src/a.ts"], promises({ "PRM-1": card("one", { module: "a", date: "2026-12-24", check: "t" }) })), ["a: promise"]);
  for (const over of [{ state: "retired" }, { text_sha256: "0" }, { name: "n" }, { requirement: "REQ-1" }])
    assert.deepEqual(run(c, ["src/a.ts"], promises({ "PRM-1": card("one", { module: "a", ...over }) })), [], JSON.stringify(over));
});

test("follow: a requirement row counts only when it fits where, in any one of the files", () => {
  const c = config({ requirement: [{ file: "data/rules.json", at: "rules", where: { gate: "$1" } }, { file: "data/details.json", at: "RD", where: { from: "gate:$1" } }] });
  const rules = (gate: string) => ({ "data/rules.json": { rules: [...(BASE["data/rules.json"] as any).rules, { id: 3, gate }] } });
  assert.deepEqual(run(c, ["src/a.ts"]), ["a: requirement"]);
  assert.deepEqual(run(c, ["src/a.ts"], rules("a")), []);
  assert.deepEqual(run(c, ["src/a.ts"], rules("b")), ["a: requirement"]);
  assert.deepEqual(run(c, ["src/a.ts"], { "data/details.json": { RD: [{ id: 1, from: ["gate:a"] }, { id: 2, from: ["gate:b"] }] } }), []);
  assert.throws(() => run(config({ requirement: [{ file: "data/rules.json", at: "nothing" }] }), ["src/a.ts"]), /nothing/u);
  assert.throws(() => run(config({ requirement: [{ file: "data/gone.json", at: "rules" }] }), ["src/a.ts"]), /gone\.json が枝の先に無い/u);
});

test("follow: every page pattern must fit a changed file, and a name in it is taken as plain text", () => {
  const c = config({ page: ["^docs/$1\\.md$", "^docs/$1_ja\\.md$"] });
  assert.deepEqual(run(c, ["src/a.ts", "docs/a.md"]), ["a: page"]);
  assert.deepEqual(run(c, ["src/a.ts", "docs/a.md", "docs/a_ja.md"]), []);
  assert.deepEqual(run(c, ["src/a.b.ts", "docs/axb.md", "docs/axb_ja.md"]), ["a.b: page"]);
});

test("follow: the first unit that fits is the only one used, ifFile must be there, and files of one name are reported once", () => {
  const c: FollowConfig = { mode: "fail", units: [
    { code: "^src/([a-z]+)\\.ts$", name: "$1", ifFile: "docs/$1.md", needs: { page: ["^docs/$1\\.md$"] } },
    { code: "^src/", name: "shared", needs: { promise: { by: "any" } } },
  ] };
  assert.deepEqual(run(c, ["src/a.ts"]), ["a: page"]);
  assert.deepEqual(run(c, ["src/a.ts", "src/c.ts", "src/lib/d.ts", "README.md"]), ["a: page", "shared: promise"]);
});

test("follow: a No-Change line excuses only its name and its need, and is printed; a reason that is short or on the next line does not count", () => {
  const c = config({ promise: { by: "any" }, page: ["^docs/$1\\.md$"] });
  const why = "renamed a local variable";
  assert.deepEqual(run(c, ["src/a.ts"], {}, `x\n\nNo-Change: a: ${why}\n`), [`- a promise: ${why}`, `- a page: ${why}`]);
  assert.deepEqual(run(c, ["src/a.ts"], {}, `No-Change: a all: ${why}`), [`- a promise: ${why}`, `- a page: ${why}`]);
  assert.deepEqual(run(c, ["src/a.ts"], {}, `No-Change: a page: ${why}`), ["a: promise", `- a page: ${why}`]);
  for (const bad of [`No-Change: b: ${why}`, "No-Change: a: same", "No-Change: a:", "No-Change: a:\n\nCo-Authored-By: Someone <someone@example.invalid>"])
    assert.deepEqual(run(c, ["src/a.ts"], {}, bad), ["a: promise page"], bad);
});

test("follow: a wrong setting is refused by name", () => {
  const unit = { code: "^src/", name: "s", needs: { promise: { by: "any" } } };
  const bad = (x: unknown, word: RegExp) => assert.throws(() => checkFollowConfig(x, "f.json"), word);
  assert.doesNotThrow(() => checkFollowConfig({ _why: "note", mode: "list", units: [unit] }, "f.json"));
  bad({ units: [unit] }, /mode/u);
  bad({ mode: "warn", units: [unit] }, /mode/u);
  bad({ mode: "fail", units: [] }, /units/u);
  bad({ mode: "fail", units: [unit], extra: 1 }, /extra/u);
  bad({ mode: "fail", units: [{ ...unit, code: "(" }] }, /units\[0\]\.code/u);
  bad({ mode: "fail", units: [{ ...unit, needs: {} }] }, /needs/u);
  bad({ mode: "fail", units: [{ ...unit, needs: { promises: { by: "any" }, page: ["a"] } }] }, /promises/u);
  bad({ mode: "fail", units: [{ ...unit, needs: { promise: { by: "all" } } }] }, /promise/u);
  bad({ mode: "fail", units: [{ ...unit, needs: { page: ["("] } }] }, /page/u);
  bad({ mode: "fail", units: [{ ...unit, needs: { requirement: [{ file: "a" }] } }] }, /requirement/u);
  bad({ mode: "fail", units: [{ ...unit, needs: { requirement: [{ file: "a", at: "rows", wher: { gate: "$1" } }] } }] }, /requirement\[0\]\.wher/u);
});

test("follow: with textNeedsCode, a promise whose words changed needs a file a target ties to it to change too", () => {
  const c: FollowConfig = { ...config({ promise: { by: "targets" } }), textNeedsCode: true };
  const moved = promises({ "PRM-1": card("one, now longer", { module: "a" }) });
  assert.deepEqual(run(c, [P], moved), ["PRM-1: code"]);
  assert.match(followLines(result(c, [P], moved)), /^✗ PRM-1: the promise changed, but no file a target ties to it did .*src\/a\.ts/mu);
  assert.match(followLines(result(c, [P], moved)), /\[promise\|requirement\|page\|code\|lang\|target\|all\]/u);
  // the tied file changed with it / 結ばれた file も変わった
  assert.deepEqual(run(c, [P, "src/a.ts"], moved), []);
  // off unless asked / 頼まなければ見ない
  assert.deepEqual(run(config({ promise: { by: "targets" } }), [P], moved), []);
  // a target only on one side still ties the file / 片側にだけある的でも結ぶ
  const away = { ...moved, [M]: [{ file: "src/c.ts", promise: "PRM-1" }, { file: "src/b.ts", promise: "PRM-3" }] };
  assert.deepEqual(run(c, [P, M, "src/a.ts"], away), []);
  assert.deepEqual(run(c, [P, M], away), ["PRM-1: code"]);
  assert.deepEqual(result(c, [P, M], away).missing[0]!.files, ["src/a.ts", "src/c.ts"]);
  // untied, added, retired, or only a check name changed: not this check / 的の無い・足した・引退した・試験の名だけ: ここでは見ない
  assert.deepEqual(run(c, [P], promises({ "PRM-2": card("two, more") })), []);
  assert.deepEqual(run(c, [P, M], { ...promises({ "PRM-4": card("four") }), [M]: [...(BASE[M] as object[]), { file: "src/d.ts", promise: "PRM-4" }] }), []);
  assert.deepEqual(run(c, [P], promises({ "PRM-1": card("one", { module: "a", state: "retired" }) })), []);
  assert.deepEqual(run(c, [P], promises({ "PRM-1": card("one", { module: "a", check: "t2" }) })), []);
  // a promise that keeps its words inline in en counts them / 文を en に直に持つ約束も、その文を見る
  assert.deepEqual(run(c, [P], promises({ "PRM-1": card("one", { module: "a", en: "one, in English" }) })), ["PRM-1: code"]);
  // only the order of keys inside a value moved: the words did not change / 値の中の鍵の順だけが変わった: 文は変わっていない
  const before = promises({ "PRM-1": card("one", { module: "a", en: { a: "one", b: "1" } }) });
  const after = promises({ "PRM-1": card("one", { module: "a", en: { b: "1", a: "one" } }) });
  assert.deepEqual(run(c, [P], after, "", before), []);
  assert.deepEqual(run(config({ promise: { by: "targets" } }), ["src/a.ts"], after, "", before), ["a: promise"]);
  // the same for keys that look like integers, and a value that is null is no words, as a missing one is /
  // 整数に見える鍵でも同じ。null の値は、無い値と同じく文が無い
  const ints = promises({ "PRM-1": card("one", { module: "a", en: { 10: "ten", 2: "two", a: "one" } }) });
  const intsMoved = { [P]: JSON.stringify(ints[P]).replace('{"2":"two","10":"ten","a":"one"}', '{"a":"one","10":"ten","2":"two"}') };
  assert.notEqual(intsMoved[P], JSON.stringify(ints[P]));
  assert.deepEqual(run(c, [P], intsMoved, "", ints), []);
  assert.deepEqual(run(c, [P], promises({ "PRM-1": card("one", { module: "a", en: null }) })), []);
  // words nested deep do not overflow the stack on any Node: the ledger is given as text, since a nested JSON.stringify
  // in this test would overflow first on some versions / 深く入れ子になった文でも、どの Node でも stack があふれない。
  // 入れ子の JSON.stringify は版によって先にあふれるので、台帳は文で渡す
  const n = 100_000;
  const deep = `${'{"b":'.repeat(n)}{"a":"one"}${"}".repeat(n)}`;
  const text = JSON.stringify(promises({ "PRM-1": card("one", { module: "a", en: "DEEP" }) })[P]).replace('"DEEP"', deep);
  assert.deepEqual(run(c, [P], { [P]: text }), ["PRM-1: code"]);
  // a No-Change line with code or all excuses it; another need does not / code か all の No-Change で通る。ほかの種類では通らない
  const why = "fixed a typo in the words only";
  assert.deepEqual(run(c, [P], moved, `No-Change: PRM-1 code: ${why}`), [`- PRM-1 code: ${why}`]);
  assert.deepEqual(run(c, [P], moved, `No-Change: PRM-1: ${why}`), [`- PRM-1 code: ${why}`]);
  assert.deepEqual(run(c, [P], moved, `No-Change: PRM-1 page: ${why}`), ["PRM-1: code"]);
  assert.throws(() => checkFollowConfig({ mode: "fail", textNeedsCode: "yes", units: [{ code: "^src/", name: "s", needs: { promise: { by: "any" } } }] }, "f.json"), /textNeedsCode/u);
  assert.doesNotThrow(() => checkFollowConfig({ mode: "fail", textNeedsCode: false, units: [{ code: "^src/", name: "s", needs: { promise: { by: "any" } } }] }, "f.json"));
});

test("follow: with textNeedsTarget, a promise whose words changed needs its targets to change too", () => {
  const c: FollowConfig = { ...config({ promise: { by: "targets" } }), textNeedsTarget: true };
  const moved = promises({ "PRM-1": card("one, now longer", { module: "a" }) });
  // the code followed, but the targets that check the promise stayed the same / コードは変わったが、約束を確かめる的は同じまま
  assert.deepEqual(run(c, [P, "src/a.ts"], moved), ["PRM-1: target"]);
  assert.deepEqual(result(c, [P, "src/a.ts"], moved).missing[0]!.files, [M]);
  assert.match(followLines(result(c, [P, "src/a.ts"], moved)), /^✗ PRM-1: the promise changed, but its targets in .*mutations\.json did not/mu);
  assert.match(followLines(result(c, [P, "src/a.ts"], moved)), /\[promise\|requirement\|page\|code\|lang\|target\|all\]/u);
  // a target for the promise changed with it / 約束の的も変わった
  const more = { ...moved, [M]: [...(BASE[M] as object[]), { file: "src/a.ts", promise: "PRM-1", note: "the longer case" }] };
  assert.deepEqual(run(c, [P, M, "src/a.ts"], more), []);
  // another promise's target changing is not enough / ほかの約束の的が変わっても足りない
  const other = { ...moved, [M]: [...(BASE[M] as object[]), { file: "src/b.ts", promise: "PRM-3", note: "x" }] };
  assert.deepEqual(run(c, [P, M, "src/a.ts"], other), ["PRM-1: target"]);
  // only the order of the targets moved: they are the same / 的の順だけが変わった: 同じ
  const two = [{ file: "src/a.ts", promise: "PRM-1", note: "1" }, { file: "src/a.ts", promise: "PRM-1", note: "2" }];
  const twoBase = { [M]: two };
  const turned = { ...moved, [M]: [...two].reverse() };
  assert.deepEqual(run(c, [P, M, "src/a.ts"], turned, "", twoBase), ["PRM-1: target"]);
  // off unless asked / 頼まなければ見ない
  assert.deepEqual(run(config({ promise: { by: "targets" } }), [P, "src/a.ts"], moved), []);
  // untied, added or retired: not this check / 的の無い・足した・引退した: ここでは見ない
  assert.deepEqual(run(c, [P], promises({ "PRM-2": card("two, more") })), []);
  assert.deepEqual(run(c, [P, M], { ...promises({ "PRM-4": card("four") }), [M]: [...(BASE[M] as object[]), { file: "src/d.ts", promise: "PRM-4" }] }), []);
  assert.deepEqual(run(c, [P], promises({ "PRM-1": card("one", { module: "a", state: "retired" }) })), []);
  // with both checks on, both are asked for / 両方を入れれば、両方を求める
  assert.deepEqual(run({ ...c, textNeedsCode: true }, [P], moved), ["PRM-1: code", "PRM-1: target"]);
  // the words in a detail row count too / detail の行の文も数える
  const D = "data/details.json";
  const detailed = promises({ "PRM-1": card("one", { module: "a", detail: "RD-1" }) });
  const rowsBase = { ...detailed, [D]: { RD: [{ id: "RD-1", en: "one", ja: "いち" }] } };
  const rowsHead = { ...detailed, [D]: { RD: [{ id: "RD-1", en: "one", ja: "いち、長く" }] } };
  assert.deepEqual(run(c, [D], rowsHead, "", rowsBase), ["PRM-1: target"]);
  assert.deepEqual(result(c, [D], rowsHead, "", rowsBase).missing[0]!.rows, [D]);
  // a No-Change line with target or all excuses it; code does not / target か all の No-Change で通る。code では通らない
  const why = "fixed a typo in the words only";
  assert.deepEqual(run(c, [P, "src/a.ts"], moved, `No-Change: PRM-1 target: ${why}`), [`- PRM-1 target: ${why}`]);
  assert.deepEqual(run(c, [P, "src/a.ts"], moved, `No-Change: PRM-1 all: ${why}`), [`- PRM-1 target: ${why}`]);
  assert.deepEqual(run(c, [P, "src/a.ts"], moved, `No-Change: PRM-1 code: ${why}`), ["PRM-1: target"]);
  assert.throws(() => checkFollowConfig({ mode: "fail", textNeedsTarget: "yes", units: [{ code: "^src/", name: "s", needs: { promise: { by: "any" } } }] }, "f.json"), /textNeedsTarget/u);
  assert.doesNotThrow(() => checkFollowConfig({ mode: "fail", textNeedsTarget: false, units: [{ code: "^src/", name: "s", needs: { promise: { by: "any" } } }] }, "f.json"));
});

test("follow: with targetsFindOnce, a target whose file is missing or whose find is not there exactly once is reported", () => {
  const c: FollowConfig = { ...config({ promise: { by: "targets" } }), targetsFindOnce: true };
  const T = (file: string, find: string, promise = "PRM-1") => ({ file, find, promise });
  const withTargets = (...t: object[]) => ({ [M]: t });
  const lib = "lib/x.ts";
  const text = { [lib]: "alpha\nbeta\nbeta\n" };
  // find there once: nothing / 1 回ある: 何も無い
  assert.deepEqual(run(c, [lib], { ...text, ...withTargets(T(lib, "alpha")) }), []);
  // twice, never, or the file is missing: reported under the promise / 2 回・0 回・file が無い: 約束の番号で挙げる
  assert.deepEqual(run(c, [lib], { ...text, ...withTargets(T(lib, "beta")) }), ["PRM-1: find"]);
  assert.deepEqual(run(c, [lib], { ...text, ...withTargets(T(lib, "gamma", "PRM-3")) }), ["PRM-3: find"]);
  assert.deepEqual(run(c, [lib], withTargets(T(lib, "alpha"))), ["PRM-1: find"]);
  assert.deepEqual(result(c, [lib], { ...text, ...withTargets(T(lib, "beta")) }).missing[0]!.files, [lib]);
  assert.match(followLines(result(c, [lib], { ...text, ...withTargets(T(lib, "beta")) })), /^✗ PRM-1: .*exactly once.*lib\/x\.ts/mu);
  // non-overlapping count, as drift.ts counts / 重ならない数え方（drift.ts と同じ）
  assert.deepEqual(run(c, [lib], { [lib]: "aaa", ...withTargets(T(lib, "aa")) }), []);
  // only targets whose file changed are read; all of them when mutations.json changed / 変わった file の的だけ読む。mutations.json が変われば全部
  assert.deepEqual(run(c, ["docs/a.md"], { ...text, ...withTargets(T(lib, "beta")) }), []);
  assert.deepEqual(run(c, [M], { ...text, ...withTargets(T(lib, "beta")) }), ["PRM-1: find"]);
  // no No-Change line excuses it / No-Change では通らない
  assert.deepEqual(run(c, [lib], { ...text, ...withTargets(T(lib, "beta")) }, "No-Change: PRM-1 all: the target is fine as it is"), ["PRM-1: find"]);
  // off unless asked / 頼まなければ見ない
  assert.deepEqual(run(config({ promise: { by: "targets" } }), [lib], { ...text, ...withTargets(T(lib, "beta")) }), []);
  assert.throws(() => checkFollowConfig({ mode: "fail", targetsFindOnce: "yes", units: [{ code: "^src/", name: "s", needs: { promise: { by: "any" } } }] }, "f.json"), /targetsFindOnce/u);
  assert.doesNotThrow(() => checkFollowConfig({ mode: "fail", targetsFindOnce: true, units: [{ code: "^src/", name: "s", needs: { promise: { by: "any" } } }] }, "f.json"));
});

test("follow: with testsStillRun, a test of tests.json that is no longer declared in its changed file, or is skipped there, is reported", () => {
  const T = ".vicara/ledger/tests.json";
  const node = { name: "^([^ /]+) > (?<title>.+)$", file: "test/$1", declared: "^test(?:\\.\\w+)?\\(\"{{title}}\"", skip: "\\.(skip|todo)\\(|\\b(skip|todo): *true|#\\[ignore\\]" };
  const mutation = { name: "^mutation/([^ ]+) > (?<title>.+)$", file: "mutation/test/$1", declared: node.declared, skip: node.skip };
  const c: FollowConfig = { ...config({ promise: { by: "targets" } }), testsStillRun: { node, mutation } };
  const tests = { [T]: { _why: ["x"], "TST-1": { name: "a.test.ts > one", runner: "node", promises: ["PRM-1"] }, "TST-2": { name: "mutation/b.test.ts > two \"q\"", runner: "mutation", promises: ["PRM-1"] }, "TST-3": { name: "c.test.ts > other", runner: "rust", promises: ["PRM-1"] } } };
  const a = "test/a.test.ts", b = "mutation/test/b.test.ts";
  const live = { [a]: 'import x;\ntest("one", () => {\n});\n', [b]: 'test("two \\"q\\"", () => {});\n' };
  // declared and not skipped: nothing / 宣言があり、飛ばしていない: 何も無い
  assert.deepEqual(run(c, [a, b], { ...tests, ...live }), []);
  // renamed, or the file is gone: reported under the test number / 名が変わった・file が無い: 試験の番号で挙げる
  assert.deepEqual(run(c, [a], { ...tests, [a]: 'test("uno", () => {});\n' }), ["TST-1: test"]);
  assert.deepEqual(run(c, [a], { ...tests, [a]: null }), ["TST-1: test"]);
  assert.deepEqual(run(c, [b], { ...tests, [b]: 'test("deux", () => {});\n' }), ["TST-2: test"]);
  // a comment is not a declaration / 注釈は宣言ではない
  assert.deepEqual(run(c, [a], { ...tests, [a]: '// test("one", () => {});\n' }), ["TST-1: test"]);
  // a skip marker on the declaration, or on the line above / 宣言か、その 1 行上の飛ばす印
  assert.deepEqual(run(c, [a], { ...tests, [a]: 'test.skip("one", () => {});\n' }), ["TST-1: test"]);
  assert.deepEqual(run(c, [a], { ...tests, [a]: 'test("one", { skip: true }, () => {});\n' }), ["TST-1: test"]);
  assert.deepEqual(run(c, [a], { ...tests, [a]: 'test.todo("one");\n' }), ["TST-1: test"]);
  assert.deepEqual(run(c, [a], { ...tests, [a]: '#[ignore]\ntest("one", () => {});\n' }), ["TST-1: test"]);
  // a skip marker two lines up, or on a later line, is not read / 2 行上や後ろの行の印は読まない
  assert.deepEqual(run(c, [a], { ...tests, [a]: '#[ignore]\n\ntest("one", () => {\n  // skip: true\n});\n' }), []);
  // the same name declared twice: one live declaration is enough / 同じ名が 2 つ: 生きた宣言が 1 つあればよい
  assert.deepEqual(run(c, [a], { ...tests, [a]: 'test.skip("one", () => {});\ntest("one", () => {});\n' }), []);
  // only tests whose file the branch changed are read; a runner not set is left alone / 枝が変えた file の試験だけ。設定に無い runner は見ない
  assert.deepEqual(run(c, ["docs/a.md"], { ...tests, [a]: 'test("uno", () => {});\n' }), []);
  assert.deepEqual(run(c, ["c.test.ts", "test/c.test.ts"], { ...tests, "test/c.test.ts": "" }), []);
  // the head side's tests.json counts: a test removed from it with its file is not reported / 先の tests.json で見る。台帳から外した試験は挙げない
  assert.deepEqual(run(c, [a, T], { [T]: { "TST-3": tests[T]["TST-3"] }, [a]: "" }), []);
  // the line says the test and the file, and no No-Change line excuses it / 行は試験と file を言い、No-Change では通らない
  const r = result(c, [a], { ...tests, [a]: "" });
  assert.deepEqual(r.missing[0]!.files, [a]);
  assert.match(followLines(r), /^✗ TST-1: .*no longer declared.*test\/a\.test\.ts/mu);
  assert.deepEqual(run(c, [a], { ...tests, [a]: "" }, "No-Change: TST-1 all: the test is fine as it is"), ["TST-1: test"]);
  // off unless asked / 頼まなければ見ない
  assert.deepEqual(run(config({ promise: { by: "targets" } }), [a], { ...tests, [a]: "" }), []);
  // the settings are checked / 設定は確かめる
  const bad = (t: unknown) => assert.throws(() => checkFollowConfig({ mode: "fail", testsStillRun: t, units: [{ code: "^src/", name: "s", needs: { promise: { by: "any" } } }] }, "f.json"), /testsStillRun/u);
  bad(true);
  bad({});
  bad({ node: { ...node, declared: "^test\\(" } });
  bad({ node: { ...node, name: "^(.+) > (.+)$" } });
  bad({ node: { ...node, skip: "(" } });
  bad({ node: { ...node, file: "" } });
  bad({ node: { ...node, more: 1 } });
  assert.doesNotThrow(() => checkFollowConfig({ mode: "fail", testsStillRun: { node, mutation }, units: [{ code: "^src/", name: "s", needs: { promise: { by: "any" } } }] }, "f.json"));
});

test("follow: with textNeedsPage, a promise whose words changed needs a page that writes its number to change too", () => {
  const c: FollowConfig = { ...config({ promise: { by: "targets" } }), textNeedsPage: ["^docs/.+\\.md$"] };
  const pages = { "docs/a.md": "see PRM-2 and PRM-12", "docs/a_ja.md": "PRM-2 を見る", "docs/b.md": "PRM-1 only", "notes.md": "PRM-2", "docs/c.md": "rust-idp:PRM-2" };
  const files = Object.keys({ ...BASE, ...pages });
  const look = (changed: string[], head: Record<string, unknown>, messages = "", base: Record<string, unknown> = {}) =>
    follow(c, changed, (side, path) => {
      const v = (side === "head" ? { ...BASE, ...pages, ...head } : { ...BASE, ...pages, ...base })[path];
      return v === undefined || v === null ? null : typeof v === "string" ? v : JSON.stringify(v);
    }, messages, files);
  const names = (r: ReturnType<typeof follow>) => [...r.missing.map((m) => `${m.name}: ${m.needs.join(" ")}`), ...r.excused.map((e) => `- ${e}`)];
  const moved = promises({ "PRM-2": card("two, now longer") });
  // only the pages that fit the pattern and write the number, PRM-12 not counted as PRM-2's / 型に当たり番号を書いた頁だけ。PRM-12 は PRM-2 と数えない
  assert.deepEqual(names(look([P], moved)), ["PRM-2: page"]);
  assert.deepEqual(look([P], moved).missing[0]!.files, ["docs/a.md", "docs/a_ja.md"]);
  assert.match(followLines(look([P], moved)), /^✗ PRM-2: the promise changed, but no page that writes its number did \(docs\/a\.md, docs\/a_ja\.md\)/mu);
  // one of them changed is enough / 1 つ変われば足りる
  assert.deepEqual(names(look([P, "docs/a_ja.md"], { ...moved, "docs/a_ja.md": "PRM-2 を見る、長く" })), []);
  // a page outside the pattern does not count / 型の外の頁は数えない
  assert.deepEqual(names(look([P, "notes.md"], moved)), ["PRM-2: page"]);
  // a promise no page writes is not looked at; nor one only added or retired / 頁に番号の無い約束は見ない。足した・引退しただけの約束も
  assert.deepEqual(names(look([P], promises({ "PRM-3": card("three, more", { module: "b" }) }))), []);
  assert.deepEqual(names(look([P], promises({ "PRM-2": card("two", { state: "retired" }) }))), []);
  // the words in a detail row count too / detail の行の文も数える
  const D = "data/details.json";
  const detailed = promises({ "PRM-2": card("two", { detail: "RD-2" }) });
  const rowsBase = { ...detailed, [D]: { RD: [{ id: "RD-2", en: "two", ja: "に" }] } };
  const rowsHead = { ...detailed, [D]: { RD: [{ id: "RD-2", en: "two", ja: "に、長く" }] } };
  assert.deepEqual(names(look([D], rowsHead, "", rowsBase)), ["PRM-2: page"]);
  // a No-Change line with page or all excuses it; code does not / page か all の No-Change で通る。code では通らない
  const why = "the pages say nothing the change touched";
  assert.deepEqual(names(look([P], moved, `No-Change: PRM-2 page: ${why}`)), [`- PRM-2 page: ${why}`]);
  assert.deepEqual(names(look([P], moved, `No-Change: PRM-2 all: ${why}`)), [`- PRM-2 page: ${why}`]);
  assert.deepEqual(names(look([P], moved, `No-Change: PRM-2 code: ${why}`)), ["PRM-2: page"]);
  // it counts the active promises some page names: PRM-1 and PRM-2, not another repo's / 頁が番号を書く有効な約束を数える。PRM-1 と PRM-2、ほかの repo の物は数えない
  assert.equal(look([P], moved).pageIds, 2);
  assert.doesNotMatch(followLines(look([P], moved)), /looked at nothing/u);
  // no page writes the number of an active promise (PRM-3 is retired here): a green run that looked at nothing says so / 有効な約束の番号を書く頁が無い（PRM-3 はここで引退）：何も見ずに緑なら、そう言う
  const retiring = promises({ "PRM-2": card("two, now longer"), "PRM-3": card("three", { module: "b", state: "retired" }) });
  const bare = follow(c, [P], (side, path) => {
    const v = { ...BASE, "docs/a.md": "PRM-3 is gone", ...(side === "head" ? retiring : {}) }[path];
    return v === undefined ? null : typeof v === "string" ? v : JSON.stringify(v);
  }, "", Object.keys(BASE));
  assert.equal(bare.pageIds, 0);
  assert.deepEqual(names(bare), []);
  assert.match(followLines(bare), /^ {2}No page that fits textNeedsPage writes the number of an active promise, so the page check looked at nothing/mu);
  // off unless asked, and with the other checks it adds its own line / 頼まなければ見ない。ほかの確かめと一緒なら、自分の行を足す
  assert.deepEqual(run(config({ promise: { by: "targets" } }), [P], moved), []);
  assert.equal(follow(config({ promise: { by: "targets" } }), [P], (side, path) => {
    const v = { ...BASE, ...pages, ...(side === "head" ? moved : {}) }[path];
    return v === undefined ? null : typeof v === "string" ? v : JSON.stringify(v);
  }, "", files).pageIds, undefined);
  const both = follow({ ...c, textNeedsCode: true }, [P], (side, path) => {
    const v = { ...BASE, ...pages, ...(side === "head" ? promises({ "PRM-1": card("one, now longer", { module: "a" }) }) : {}) }[path];
    return v === undefined ? null : typeof v === "string" ? v : JSON.stringify(v);
  }, "", files);
  assert.deepEqual(names(both), ["PRM-1: code", "PRM-1: page"]);
  // PRM-12 in docs/a.md is not PRM-1 / docs/a.md の PRM-12 は PRM-1 ではない
  assert.deepEqual(both.missing.find((m) => m.needs[0] === "page")!.files, ["docs/b.md"]);
  assert.throws(() => checkFollowConfig({ mode: "fail", textNeedsPage: [], units: [{ code: "^src/", name: "s", needs: { promise: { by: "any" } } }] }, "f.json"), /textNeedsPage/u);
  assert.throws(() => checkFollowConfig({ mode: "fail", textNeedsPage: ["("], units: [{ code: "^src/", name: "s", needs: { promise: { by: "any" } } }] }, "f.json"), /textNeedsPage/u);
  assert.doesNotThrow(() => checkFollowConfig({ mode: "fail", textNeedsPage: ["\\.md$"], units: [{ code: "^src/", name: "s", needs: { promise: { by: "any" } } }] }, "f.json"));
});

test("follow: with textNeedsCode, a row whose en changed while its ja stayed is a stale translation", () => {
  const c: FollowConfig = { ...config({ promise: { by: "targets" } }), textNeedsCode: true };
  const R = "requirements/details.json";
  const ledger = promises({ "PRM-1": { state: "active", detail: "RD-1", text_sha256: "h1", module: "a" } });
  const side = (rows: unknown) => ({ ...ledger, [R]: rows });
  const row = (en: string, ja: unknown = "一") => side({ RD: [{ id: "RD-1", en, ja }] });
  const base = row("one");
  // en changed with the tied code, ja stayed: red for the translation only / コードと en が変わり ja が同じ: 訳だけ赤
  assert.deepEqual(run(c, [R, "src/a.ts"], row("one, more"), "", base), ["a: promise", "PRM-1: lang"]);
  // en changed without the code: both / コードも変わらなければ両方
  assert.deepEqual(run(c, [R], row("one, more"), "", base), ["PRM-1: code", "PRM-1: lang"]);
  const lines = followLines(result(c, [R, "src/a.ts"], row("one, more"), "", base));
  assert.match(lines, /^✗ PRM-1: the en of the row with its detail number changed but its ja did not \(requirements\/details\.json\)/mu);
  assert.match(lines, /No-Change: PRM-1 lang: <reason>/u);
  assert.deepEqual(lines.split("\n").filter((l) => l.startsWith("# code files")), [lines.split("\n").at(-2)]);
  // en and ja both changed, or only ja: no stale translation / en・ja とも変わった、ja だけ変わった: 訳は古くない
  assert.deepEqual(run(c, [R, "src/a.ts"], row("one, more", "一つ以上"), "", base), ["a: promise"]);
  assert.deepEqual(run(c, [R, "src/a.ts"], row("one", "いち"), "", base), ["a: promise"]);
  // a No-Change line for lang passes / lang の No-Change の行で通る
  const why = "the ja already says one or more";
  assert.deepEqual(run(c, [R, "src/a.ts"], row("one, more"), `No-Change: PRM-1 lang: ${why}`, base), ["a: promise", `- PRM-1 lang: ${why}`]);
  // a row without ja text, or a number held twice on a side, is not looked at / ja が文字列でない行・片側に 2 行ある番号は見ない
  assert.deepEqual(run(c, [R, "src/a.ts"], row("one, more", null), "", row("one", null)), ["a: promise"]);
  const twice = (a: string) => side({ RD: [{ id: "RD-1", en: a, ja: "一" }, { id: "RD-1", en: "uno", ja: "一" }] });
  assert.deepEqual(run(c, [R, "src/a.ts"], twice("one, more"), "", twice("one")), ["a: promise"]);
  // one line for all passes both the code and the lang finding; another promise's lang line passes neither
  // all の 1 行で code と lang の両方が通る。ほかの約束の lang の行ではどちらも通らない
  assert.deepEqual(run(c, [R], row("one, more"), `No-Change: PRM-1: ${why}`, base), [`- PRM-1 code: ${why}`, `- PRM-1 lang: ${why}`]);
  assert.deepEqual(run(c, [R], row("one, more"), `No-Change: PRM-2 lang: ${why}`, base), ["PRM-1: code", "PRM-1: lang"]);
  // an en that is empty on a side is not text, so the row is not looked at / 片側で空の en は文字列でないので見ない
  assert.deepEqual(run(c, [R, "src/a.ts"], row(""), "", base), ["a: promise"]);
  assert.deepEqual(run(c, [R, "src/a.ts"], base, "", row("")), ["a: promise"]);
  // off unless asked / 頼まなければ見ない
  assert.deepEqual(run(config({ promise: { by: "targets" } }), [R, "src/a.ts"], row("one, more"), "", base), ["a: promise"]);
});

test("follow: with textNeedsCode, a change to only the ja words of a promise's requirement detail row needs a tied file to change too", () => {
  const c: FollowConfig = { ...config({ promise: { by: "targets" } }), textNeedsCode: true };
  // the words live in the requirement detail rows; the ledger keeps only the detail number and a hash of the English /
  // 文は要件詳細の行に在り、台帳は detail の番号と英語の hash だけを持つ
  const R = "requirements/details.json";
  const ledger = promises({ "PRM-1": { state: "active", detail: "RD-1", text_sha256: "h1", module: "a" }, "PRM-3": { state: "active", detail: "RD-3", module: "b" } });
  // one side of the branch: the same ledger and the given rows / 枝の片側: 同じ台帳と、渡した行
  const side = (rows: unknown) => ({ ...ledger, [R]: rows });
  const row = (ja: string, en = "one") => side({ RD: [{ id: "RD-1", en, ja }, { id: "RD-3", en: "three", ja: "三" }] });
  const base = row("一");
  const jaOnly = row("いち");
  // the ledger did not change, only the ja of the row: red / 台帳は変わらず、行の ja だけが変わった: 赤
  assert.deepEqual(run(c, [R], jaOnly, "", base), ["PRM-1: code"]);
  const lines = followLines(result(c, [R], jaOnly, "", base));
  assert.match(lines, /^✗ PRM-1: the promise changed \(the rows with its detail number in requirements\/details\.json; ja counts too\), but no file a target ties to it did .*src\/a\.ts/mu);
  assert.match(lines, /a translation was fixed .*No-Change: PRM-1 code: <reason>/u);
  // only the summary line starts with "# code files" / "# code files" で始まるのは数の行だけ
  assert.deepEqual(lines.split("\n").filter((l) => l.startsWith("# code files")), [lines.split("\n").at(-2)]);
  // a translation fix with its No-Change line passes; the tied file changing with it passes / No-Change の行があれば通る。結ばれた file も変われば通る
  const why = "fixed the Japanese translation only";
  assert.deepEqual(run(c, [R], jaOnly, `No-Change: PRM-1 code: ${why}`, base), [`- PRM-1 code: ${why}`]);
  // (the code changing asks the other way for a promise to change; that is the check above, not this one / コードが変われば逆に約束を求める。それは上の確かめ)
  assert.deepEqual(run(c, [R, "src/a.ts"], jaOnly, "", base), ["a: promise"]);
  // en or text of the row counts as well; an untouched row, another field, or a row of another number does not /
  // 行の en・text も数える。行が同じ・ほかの欄・ほかの番号の行は数えない
  assert.deepEqual(run(c, [R], row("一", "one, more"), "", base), ["PRM-1: code", "PRM-1: lang"]);
  assert.deepEqual(run(c, [R], row("一"), "", base), []);
  assert.deepEqual(run(c, [R], side({ RD: [{ id: "RD-1", en: "one", ja: "一", note: "x" }, { id: "RD-3", en: "three", ja: "三" }] }), "", base), []);
  assert.deepEqual(run(c, [R], side({ RD: [{ id: "RD-1", en: "one", ja: "一" }, { id: "RD-3", en: "three", ja: "さん" }] }), "", base), ["PRM-3: code"]);
  // a row deep in the file counts too / 深い行も数える
  const deep = (ja: string) => side({ a: { b: [{ rows: [{ id: "RD-1", en: "one", ja }] }] } });
  assert.deepEqual(run(c, [R], deep("いち"), "", deep("一")), ["PRM-1: code"]);
  // only rows held on both sides of one file are edits: a removed row, a row copied into another file, or a row moved
  // to another file is left to the other checks / 1 つの file の両側に在る行だけを直したとみる。消した行・別の file へ写した行・移した行は、ほかの確かめに任せる
  assert.deepEqual(run(c, [R], side({ RD: [] }), "", base), []);
  const X = "requirements/other.json";
  assert.deepEqual(run(c, [X], { ...base, [X]: { E: [{ id: "RD-1", en: "one", ja: "一" }] } }, "", base), []);
  const moved = { ...side({ RD: [{ id: "RD-3", en: "three", ja: "三" }] }), [X]: { RD: [{ id: "RD-1", en: "one", ja: "一" }] } };
  assert.deepEqual(run(c, [R, X], moved, "", base), []);
  // rows that repeat a number: their order is no change, their words are / 同じ番号の行が重なるとき、並びは変化でなく、文は変化
  const twice = (a: string, b: string) => side({ RD: [{ id: "RD-1", en: a, ja: "一" }, { id: "RD-1", en: b, ja: "一" }] });
  assert.deepEqual(run(c, [R], twice("uno", "one"), "", twice("one", "uno")), []);
  assert.deepEqual(run(c, [R], twice("one", "eins"), "", twice("one", "uno")), ["PRM-1: code"]);
  // a row added again with the same words in the same file is no change / 同じ file に同じ文の行をもう 1 つ足しても変化でない
  assert.deepEqual(run(c, [R], twice("one", "one"), "", row("一")), []);
  // the ledger itself and a file that was not changed are not read for rows / 台帳と、変わっていない file は行として読まない
  assert.deepEqual(run(c, [], jaOnly, "", base), []);
  // a promise retired, added, or whose detail moved is left to the other checks / 引退した・足した・detail の変わった約束は、ほかの確かめに任せる
  const retired = promises({ "PRM-1": { state: "retired", detail: "RD-1", module: "a" }, "PRM-3": { state: "active", detail: "RD-3", module: "b" } });
  assert.deepEqual(run(c, [R], { ...jaOnly, ...retired }, "", { ...base, ...retired }), []);
  // a promise with no target is not looked at / 的の無い約束は見ない
  assert.deepEqual(run(c, [R], { ...jaOnly, [M]: [{ file: "src/b.ts", promise: "PRM-3" }] }, "", { ...base, [M]: [{ file: "src/b.ts", promise: "PRM-3" }] }), []);
  // a promise whose ledger words changed too is reported once, as a ledger change / 台帳の文も変わった約束は、台帳の変化として 1 度だけ挙げる
  const both = { ...jaOnly, ...promises({ "PRM-1": { state: "active", detail: "RD-1", text_sha256: "h2", module: "a" }, "PRM-3": { state: "active", detail: "RD-3", module: "b" } }) };
  const r = result(c, [P, R], both, "", base);
  assert.deepEqual(r.missing.map((m) => [m.name, m.rows]), [["PRM-1", undefined]]);
  // a changed file that is not JSON on a side has no rows there, so it is not taken as an edit / 片側で JSON でない file はその側に行が無く、直したとはみない
  assert.deepEqual(run(c, [R], { ...ledger, [R]: "{ not json" }, "", base), []);
  // off unless asked: nothing changes / 頼まなければ何も変わらない
  const off = config({ promise: { by: "targets" } });
  assert.deepEqual(run(off, [R], jaOnly, "", base), []);
  assert.deepEqual(result(off, [R], jaOnly, "", base).missing, []);
});

test("follow: the words of a changed promise are shown before and after, in the ledger and in its detail row, without failing", () => {
  const c = config({ promise: { by: "any" } });
  const D = "requirements/data/details.json";
  const rd = (ja: string) => ({ [D]: { RD: [{ id: "RD-1", en: "one", ja }, { id: "RD-2", en: "two", ja: "二" }] } });
  const withDetail = (over: object = {}) => promises({ "PRM-1": card("one", { module: "a", detail: "RD-1", text_sha256: "a1", ...over }), "PRM-2": card("two", { state: "retired", detail: "RD-2" }) });
  const base = { ...withDetail(), ...rd("一") };
  // the detail row is rewritten and the hash with it: both are shown / 要件詳細の行と hash を一緒に書き換えた。両方を出す
  const r = result(c, ["src/a.ts", P, D], { ...withDetail({ text_sha256: "b2" }), ...rd("いち") }, "", base);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.changes, [
    { id: "PRM-1", field: "text_sha256", before: '"a1"', after: '"b2"' },
    { id: "RD-1", field: "ja", in: D, of: ["PRM-1"], before: '"一"', after: '"いち"' },
  ]);
  const lines = followLines(r);
  assert.match(lines, /^  PRM-1 text_sha256: "a1" → "b2"$/mu);
  assert.match(lines, /^  RD-1 ja \(requirements\/data\/details\.json; PRM-1\): "一" → "いち"$/mu);
  // the row rewritten with the ledger left alone is shown too; a retired promise's row is not / 台帳を変えずに行だけ書き換えても出す。引退した約束の行は出さない
  const rowOnly = result(c, ["src/a.ts", D], { ...withDetail(), [D]: { RD: [{ id: "RD-1", en: "one!", ja: "一" }, { id: "RD-2", en: "two!", ja: "二" }] } }, "", base);
  assert.deepEqual(rowOnly.changes.map((x) => `${x.id} ${x.field}`), ["RD-1 en"]);
  assert.deepEqual(rowOnly.missing, [{ name: "a", needs: ["promise"], files: ["src/a.ts"] }]);
  // a promise added, and one retired: the fields that say what it is, from none or to retired / 足した約束・引退した約束も、無し→・→retired で出す
  const added = result(c, ["src/a.ts", P], promises({ "PRM-4": card("four"), "PRM-3": card("three", { module: "b", state: "retired" }) }));
  assert.deepEqual(added.changes.map((x) => `${x.id} ${x.field}`), ["PRM-3 state", "PRM-4 state", "PRM-4 text"]);
  assert.match(followLines(added), /^  PRM-4 text: \(none \/ 無し\) → "four"$/mu);
  // a date or a check name is not shown, and nothing changed shows no heading / 日付・試験の名は出さない。変わっていなければ見出しも出さない
  const dated = result(c, ["src/a.ts", P], promises({ "PRM-1": card("one", { module: "a", check: "x > y" }) }));
  assert.deepEqual(dated.changes, []);
  assert.doesNotMatch(followLines(dated), /before → after/u);
  // no ledger, or one that is not JSON: nothing is shown and nothing stops here / 台帳が無い・JSON でないときは何も出さず、ここでは止めない
  for (const ledger of [null, "{"]) {
    const none = result(config({ page: ["^docs/"] }), ["src/a.ts"], { [P]: ledger });
    assert.deepEqual([none.changes, none.changesError], [[], undefined]);
  }
});

test("follow: every row with a promise's detail number is compared, nested or repeated, deep JSON does not throw, and Infinity and -0 are kept", () => {
  const c = config({ promise: { by: "any" } });
  const D = "requirements/data/details.json";
  const ledger = promises({ "PRM-1": card("one", { module: "a", detail: "RD-1" }), "PRM-2": card("two", { module: "a", detail: "RD-2" }) });
  const run = (base: unknown, head: unknown) => result(c, ["src/a.ts", D], { ...ledger, [D]: head }, "", { ...ledger, [D]: base });
  // a decoy with the same number before the real row: the real row's change is still shown, every row in file order
  // 同じ番号のおとりが本物の行の前にあっても、本物の行の変化を出す。行は file の順にすべて
  const decoy = run({ index: [{ id: "RD-1" }], RD: [{ id: "RD-1", ja: "一" }] }, { index: [{ id: "RD-1" }], RD: [{ id: "RD-1", ja: "いち" }] });
  assert.deepEqual(decoy.changes, [{ id: "RD-1", field: "ja", in: D, of: ["PRM-1"], many: true, before: '[(none / 無し), "一"]', after: '[(none / 無し), "いち"]' }]);
  assert.match(followLines(decoy), /^  RD-1 ja \(requirements\/data\/details\.json; PRM-1; every row with the number, in file order \/ 番号の行すべて、file の順\): \[\(none \/ 無し\), "一"\] → \[\(none \/ 無し\), "いち"\]$/mu);
  // two rows swapped: before and after are each side's own rows / 行を入れ替えても、前と後はそれぞれの側の行
  const swapped = run({ RD: [{ id: "RD-1", ja: "a" }, { id: "RD-1", ja: "b" }] }, { RD: [{ id: "RD-1", ja: "b" }, { id: "RD-1", ja: "a" }] });
  assert.deepEqual(swapped.changes.map((x) => [x.before, x.after]), [['["a", "b"]', '["b", "a"]']]);
  // a row inside a row is read too / 行の中の行も読む
  const nested = run({ RD: [{ id: "RD-1", ja: "一", sub: [{ id: "RD-2", ja: "二" }] }] }, { RD: [{ id: "RD-1", ja: "一", sub: [{ id: "RD-2", ja: "に" }] }] });
  assert.deepEqual(nested.changes.map((x) => `${x.id} ${x.field} ${x.after}`), ['RD-2 ja "に"']);
  // JSON nested 100000 deep does not overflow the stack / 10 万段の入れ子でも stack があふれない
  const deep = "[".repeat(100000) + "]".repeat(100000);
  assert.deepEqual(run(deep, `{"RD":[{"id":"RD-1","ja":"一"}],"x":${deep}}`).changes.map((x) => `${x.id} ${x.field}`), ["RD-1 ja"]);
  // Infinity and -0 are not taken for null and 0 / Infinity と -0 を null と 0 と取り違えない
  const odd = run('{"RD":[{"id":"RD-1","ja":null,"en":0}]}', '{"RD":[{"id":"RD-1","ja":1e999,"en":-0}]}');
  assert.deepEqual(odd.changes.map((x) => `${x.id} ${x.field}`), ["RD-1 ja", "RD-1 en"]);
  assert.match(followLines(odd), /^  RD-1 ja \(requirements\/data\/details\.json; PRM-1\): null → Infinity$/mu);
  assert.match(followLines(odd), /^  RD-1 en \(requirements\/data\/details\.json; PRM-1\): 0 → -0$/mu);
  // the rows are in the order written, even under keys JSON.parse puts first; two rows swapped under them are shown
  // JSON.parse が先にする鍵の下でも、行は書いた順。その下で 2 行を入れ替えても出す
  const keyed = run('{"b":{"id":"RD-1","ja":"x"},"2":{"id":"RD-1","ja":"y"}}', '{"2":{"id":"RD-1","ja":"y"},"b":{"id":"RD-1","ja":"x"}}');
  assert.deepEqual(keyed.changes.map((x) => [x.before, x.after]), [['["x", "y"]', '["y", "x"]']]);
  // -0 and Infinity inside a value are not taken for 0 and null, and are shown as JavaScript writes them
  // 値の中の -0 と Infinity も 0 と null と取り違えず、JavaScript の書き方で出す
  const inner = run('{"RD":[{"id":"RD-1","ja":[0,null]}]}', '{"RD":[{"id":"RD-1","ja":[-0,-1e999]}]}');
  assert.deepEqual(inner.changes.map((x) => [x.before, x.after]), [["[0,null]", "[-0,-Infinity]"]]);
  // the order of keys alone is not a change / 鍵の順だけの違いは変化にしない
  assert.deepEqual(run('{"RD":[{"id":"RD-1","ja":{"a":1,"b":2}}]}', '{"RD":[{"id":"RD-1","ja":{"b":2,"a":1}}]}').changes, []);
  // a repeated key counts as JSON.parse reads it, the last one / 同じ鍵は JSON.parse と同じく後の値
  assert.deepEqual(run('{"RD":[{"id":"RD-1","ja":"a","ja":"b"}]}', '{"RD":[{"id":"RD-1","ja":"b"}]}').changes, []);
  // rows inside rows with the same number, thousands deep: the output stays small and nothing throws
  // 同じ番号の行の中の行が数千段でも、出力は小さいままで、投げない
  const nest = (n: number, last: string) => '{"id":"RD-1","ja":'.repeat(n) + `"${last}"` + "}".repeat(n);
  const deepRows = run(`{"RD":[${nest(6000, "a")}]}`, `{"RD":[${nest(6000, "b")}]}`);
  assert.equal(deepRows.changesError, undefined);
  assert.equal(deepRows.changes.length, 1);
  assert.ok(followLines(deepRows).length < 40000, "the line is cut / 行は切る");
  assert.match(followLines(deepRows), /cut \/ 以下略/u);
});

test("follow: names from the branch cannot start a line of their own, and the promise numbers and the lines are cut", () => {
  const D = "requirements/data/details.json";
  const c = config({ promise: { by: "any" } });
  // a newline in a promise number is written as \n, so no line for PRM-2 appears / 約束の番号の改行は \n と書き、PRM-2 の行は出ない
  const fake = "PRM-9\n  PRM-2 text: \"old\"";
  const forged = followLines(result(c, ["src/a.ts", P], promises({ [fake]: card("b") }), "", promises({ [fake]: card("a") })));
  assert.doesNotMatch(forged, /^  PRM-2 text/mu);
  assert.match(forged, /^  PRM-9\\n  PRM-2 text: \\"old\\" text: "a" → "b"$/mu);
  // thousands of promises on one row: the numbers are cut / 1 行に数千の約束があっても、番号は切る
  const many: Record<string, unknown> = {};
  for (let i = 0; i < 3000; i++) many[`PRM-${String(i).padStart(5, "0")}`] = card("x", { detail: "RD-1" });
  const crowd = result(c, ["src/a.ts", D], { ...promises(many), [D]: { RD: [{ id: "RD-1", ja: "b" }] } }, "", { ...promises(many), [D]: { RD: [{ id: "RD-1", ja: "a" }] } });
  const line = followLines(crowd).split("\n").find((l) => l.startsWith("  RD-1 ja"))!;
  assert.ok(line.length < 3000, "the numbers are cut / 番号は切る");
  assert.match(line, /cut \/ 以下略\) \(3000 promises \/ 約束\)/u);
  // more than 500 lines: the rest is counted, not printed / 500 行を超えた分は数だけ出す
  const lots: Record<string, unknown> = {};
  for (let i = 0; i < 600; i++) lots[`PRM-${i}`] = card("x");
  const lotsB: Record<string, unknown> = {};
  for (let i = 0; i < 600; i++) lotsB[`PRM-${i}`] = card("y");
  const longer = followLines(result(c, ["src/a.ts", P], promises(lotsB), "", promises(lots)));
  assert.equal(longer.split("\n").filter((l) => / text: "x" → "y"$/u.test(l)).length, 500);
  assert.match(longer, /… 100 more lines not shown/u);
});

test("drift.ts --pr: 1 when the code changed alone, 0 in list mode or with a reason, 2 when it cannot look", () => {
  const d = mkdtempSync(join(tmpdir(), "follow-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", d, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=/dev/null", ...a], { stdio: "pipe" });
  const put = (f: string, t: string) => { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), t); };
  const settings = (mode: string, code = "^src/", more = {}) => JSON.stringify({ mode, units: [{ code, ...more, name: "$0", needs: { promise: { by: "targets" } } }] });
  const pr = (...more: string[]) => {
    let out = "";
    const so = process.stdout.write, se = process.stderr.write;
    process.stdout.write = process.stderr.write = ((s: string) => { out += s; return true; }) as typeof process.stdout.write;
    try { return { code: main(["--pr", "main", "--root", d, ...more]), out }; } finally { process.stdout.write = so; process.stderr.write = se; }
  };
  try {
    git("init", "-q", "-b", "main");
    put("src/a.ts", "1");
    for (const f of [P, M]) put(f, JSON.stringify(BASE[f]));
    put("pages/p.md", "PRM-2 says two");
    put("pages.json", JSON.stringify({ ...JSON.parse(settings("list")), textNeedsPage: ["^pages/"] }));
    put(".vicara/follow.json", settings("fail"));
    put("list.json", settings("list"));
    put("idle.json", settings("fail", "^source/"));
    put("idle-page.json", settings("fail", "^src/", { ifFile: "doc/a.md" }));
    put("idle-text.json", JSON.stringify({ ...JSON.parse(settings("fail")), textNeedsPage: ["^src/", "^docs/"] }));
    git("add", "."); git("commit", "-qm", "base"); git("checkout", "-qb", "work");
    assert.equal(pr().code, 0);
    put("src/a.ts", "2"); git("commit", "-qam", "change");
    const alone = pr();
    assert.equal(alone.code, 1);
    assert.match(alone.out, /^✗ src\/a\.ts: promise /mu);
    const listed = pr("--config", "list.json");
    assert.equal(listed.code, 0);
    assert.match(listed.out, /^✗ src\/a\.ts: promise /mu);
    const idle = pr("--config", "idle.json");
    assert.equal(idle.code, 2);
    assert.match(idle.out, /\^source\//u);
    const idlePage = pr("--config", "idle-page.json");
    assert.equal(idlePage.code, 2);
    assert.match(idlePage.out, /doc\/a\.md/u);
    // a page pattern that fits no file in the head / 先の木のどの file にも当たらない頁の型
    const idleText = pr("--config", "idle-text.json");
    assert.equal(idleText.code, 2);
    assert.match(idleText.out, /textNeedsPage.*\^docs\//u);
    assert.doesNotMatch(idleText.out, /\^src\//u);
    assert.equal(pr("--config", "gone.json").code, 2);
    assert.equal(pr("--root", join(d, "src")).code, 2);
    assert.equal(pr("--pr", "no-such-branch").code, 2);
    assert.equal(pr("--ledger", "x").code, 2);
    git("commit", "-q", "--allow-empty", "-m", "note", "-m", "No-Change: src/a.ts: renamed a local variable");
    const excused = pr();
    assert.equal(excused.code, 0);
    assert.match(excused.out, /^- No-Change src\/a\.ts promise: renamed a local variable$/mu);
    // the pages in the head of the branch are read / 枝の先の頁を読む
    put(P, JSON.stringify((promises({ "PRM-2": card("two, now longer", { module: "a" }) }) as Record<string, unknown>)[P])); git("commit", "-qam", "words");
    const paged = pr("--config", "pages.json");
    assert.equal(paged.code, 0);
    assert.match(paged.out, /^✗ PRM-2: the promise changed, but no page that writes its number did \(pages\/p\.md\)/mu);
    put(M, "{}"); git("commit", "-qam", "a ledger of another form");
    assert.equal(pr().code, 2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
