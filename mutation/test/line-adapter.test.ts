// Tests for translating tests that report results per line (tap, ✓／✗ marks), and for reading amate's runner table (stage 4 part 3, 2026-10-03)
// 行で結果を出す試験（tap・✓／✗ の印）の訳し方と、amate の走らせ役の表の読み方の試験（段4 その3、2026-10-03）
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLines, translateLines } from "../src/line-adapter.ts";
import { fromAmate } from "../src/amate-runners.ts";
import { problems, readOutput, verdict } from "../src/target.ts";
import { msg } from "../src/messages.ts";

//   The shape of node --test --test-reporter=tap (nesting, skip, final summary)
//   node --test --test-reporter=tap の形（入れ子・skip・最後の集計）
const tapOut = [
  "TAP version 13",
  "# Subtest: loop fires once",
  "ok 1 - loop fires once",
  "  ---",
  "  duration_ms: 1.2",
  "  ...",
  "# Subtest: group",
  "    ok 1 - inner passes",
  "    not ok 2 - inner breaks",
  "not ok 2 - group",
  "ok 3 - skipped one # SKIP not on this machine",
  "1..3",
  "# tests 4",
  "# pass 2",
  "# fail 2",
].join("\n");

const tests = {
  "TST-1": { name: "loop fires once", runner: "core" },
  "TST-2": { name: "inner breaks", runner: "core" },
  "TST-3": { name: "skipped one", runner: "core" },
  "TST-4": { name: "loop fires", runner: "core" },
  "TST-5": { runner: "ops" },
  "TST-6": { name: "ほかの走らせ役", runner: "other" },
};

test("tap: 入れ子の行も読み、skip は出さず、名前を含む行で判じる（頭の部分だけの名前でも当たる）", () => {
  const p = parseLines(tapOut, "tap");
  assert.equal(p.done, true);
  assert.equal(p.checks.get("inner breaks"), false);
  assert.equal(p.checks.has("skipped one"), false);
  const o = readOutput(translateLines(tapOut, "tap", {}, tests, "core").jsonl);
  assert.deepEqual(o.results, { "TST-1": "pass", "TST-2": "fail", "TST-4": "pass" });
  assert.equal(o.done, true);
  assert.equal(verdict(o, ["TST-2"]), "red");
  assert.equal(verdict(o, ["TST-3"]), "unjudged", "skip は pass と数えない");
  assert.equal(verdict(o, ["TST-4"]), "not_red", "名前の頭の部分（loop fires）でも当てる（amate の台帳の name の形）");
  const twoHits = readOutput(translateLines(tapOut, "tap", {}, { "TST-7": { name: "inner", runner: "core" } }, "core").jsonl);
  assert.equal(verdict(twoHits, ["TST-7"]), "red", "名前を含む行が 2 つ（inner passes／inner breaks）なら、1 つでも fail で fail");
});

test("tap: 名前の中で逃がした逆斜線とシャープを元に戻して読み、逃がしたシャープを SKIP の印と読まない（2026-12-11、maynae の台帳の branch-guard 3 本）", () => {
  //   What node's tap reporter prints for the names  a `\` b  /  c # SKIP d  /  e $'\'' f  (the real output, 2026-12-11) /
  //   名前「a `\` b」「c # SKIP d」「e $'\'' f」に対して node の tap が出す行（2026-12-11 の実際の出力の形）
  const out = "ok 1 - a `\\\\` b\nnot ok 2 - c \\# SKIP d\nok 3 - e $'\\\\'' f\nok 4 - g # SKIP\n# tests 4\n# fail 1\n";
  const p = parseLines(out, "tap");
  assert.equal(p.checks.get("a `\\` b"), true);
  assert.equal(p.checks.get("c # SKIP d"), false, "逃がした # は名前の中の字で、SKIP の印ではない");
  assert.equal(p.checks.get("e $'\\'' f"), true);
  assert.equal(p.checks.has("g"), false, "逃がしていない # SKIP は今までどおり出さない");
  const o = readOutput(translateLines(out, "tap", {}, { "TST-9": { name: "a `\\` b", runner: "core" } }, "core").jsonl);
  assert.equal(o.results["TST-9"], "pass");
});

test("tap: 最後の「# tests」「# fail」の行が無ければ（途中で死んだ）、走り切ったと読まない", () => {
  const cut = tapOut.split("\n").slice(0, 9).join("\n");
  assert.equal(parseLines(cut, "tap").done, false);
  assert.equal(verdict(readOutput(translateLines(cut, "tap", {}, tests, "core").jsonl), ["TST-1"]), "died");
  const noTests = tapOut.split("\n").filter((l) => !l.startsWith("# tests")).join("\n");
  assert.equal(parseLines(noTests, "tap").done, false, "# fail だけでは走り切ったと読まない");
});

//   The shape of amate's own tests (myqm-ops)
//   amate の自作の試験（myqm-ops）の形
const marksPass = ["  ✓ 取り込みの台帳が在る", "  ✓ 消えた行の許し", "", "  判定: 2 本すべて期待どおり"].join("\n");
const marksFail = ["  ✓ 取り込みの台帳が在る", "  ✗ 消えた行の許し", "", "  判定: **許しが噛んでいない。** 上の ✗ を直すまで…"].join("\n");

test("marks: 合格の回は判定の行の本数が印の行の数と合えば走り切った、合わなければ走り切っていない", () => {
  assert.equal(parseLines(marksPass, "marks").done, true);
  assert.equal(parseLines(marksPass.replace("2 本", "3 本"), "marks").done, false);
});

test("marks: 不合格の回は数が出ないが、判定の行があれば走り切ったと読む。名前の無い検査は全部の行で判じる", () => {
  const o = readOutput(translateLines(marksFail, "marks", {}, tests, "ops").jsonl);
  assert.equal(o.done, true);
  assert.equal(verdict(o, ["TST-5"]), "red");
  assert.equal(verdict(readOutput(translateLines(marksPass, "marks", {}, tests, "ops").jsonl), ["TST-5"]), "not_red");
});

test("marks: 検査の中の「判定: 合格 …」（行頭の空白 2 個でない）は完走の印と読まない（amate の注意、test_preflight.sh）", () => {
  const cut = ["  ✓ sandbox で走れる", "    判定: 合格 (sandbox で走れる)", "判定: 合格 (sandbox で走れる)"].join("\n");
  assert.equal(parseLines(cut, "marks").done, false);
});

const amateRows = [
  { name: "core:loop-fire", command: ["node", "--experimental-test-module-mocks", "--test", "--test-reporter=tap", "test/loop-fire.test.ts"],
    cwd: ".", env: { NODE_ENV: "test" }, unset_env: ["NODE_TEST_CONTEXT", "FORCE_COLOR"],
    check_line: "^ *(ok|not ok) \\d+ - ", done_line: "^# fail \\d+$", select: null, timeout_s: 120 },
  { name: "portal:x", command: ["node", "--test", "--test-reporter=tap", "test/x.test.ts"], cwd: "plugins/portal", env: {}, unset_env: [],
    check_line: "^ *(ok|not ok) \\d+ - ", done_line: "^# fail \\d+$", select: null, timeout_s: 60 },
  { name: "ops:preflight", command: ["bash", "ops/test_preflight.sh"], cwd: ".", env: {}, unset_env: [],
    check_line: "^ {0,2}[✓✗] ", done_line: "^  判定: ", select: null, timeout_s: 60 },
];

test("amate の表を訳す: done_line で tap か marks か、cwd は . なら持たない、宣言の検査を通る", () => {
  const { runners, problems: pr } = fromAmate(amateRows);
  assert.deepEqual(pr, []);
  assert.equal(runners["core:loop-fire"].output, "tap");
  assert.equal(runners["core:loop-fire"].cwd, undefined);
  assert.equal(runners["portal:x"].cwd, "plugins/portal");
  assert.equal(runners["ops:preflight"].output, "marks");
  assert.deepEqual(problems({ target: { name: "amate" }, runners, tests: { "TST-1": { name: "loop fires once", runner: "core:loop-fire" } } }), []);
});

test("amate の表: timeout_s が無い・select が null でない・形が分からない・name が重なる行は訳さない", () => {
  const bad = [
    { ...amateRows[0], timeout_s: undefined },
    { ...amateRows[1], select: "x" },
    { ...amateRows[2], name: "ops:other", done_line: "^END$" },
    { ...amateRows[2] }, { ...amateRows[2] },
  ];
  const { runners, problems: pr } = fromAmate(bad);
  assert.deepEqual(Object.keys(runners), ["ops:preflight"]);
  assert.deepEqual(pr, [
    msg("amate.timeout_missing", { at: amateRows[0].name }),
    msg("amate.select_unreadable", { at: amateRows[1].name }),
    msg("amate.kind_unknown", { at: "ops:other" }),
    msg("amate.name_duplicate", { at: amateRows[2].name }),
  ]);
});

test("宣言の検査: cwd は repo の外を指せない、check_line・done_line は tap か marks だけ、正規表現として読めること", () => {
  const r = (x: Record<string, unknown>) => problems({ target: { name: "t" }, runners: { a: { cmd: ["x"], timeout_s: 1, output: "tap", ...x } } });
  assert.deepEqual(r({ cwd: "plugins/portal" }), []);
  for (const cwd of ["/etc", "../x", "a/../../x", ""]) assert.equal(r({ cwd }).length, 1, cwd);
  assert.equal(r({ check_line: "(" }).length, 1);
  assert.equal(problems({ target: { name: "t" }, runners: { a: { cmd: ["x"], timeout_s: 1, output: "jsonl", done_line: "x" } } }).length, 1);
});

test("absent: \"pass\": 走り切った回に名前の無い検査は pass、走り切らなければ出さない、名前を含む ✗ が出れば fail", () => {
  const t2 = { "TST-8": { name: "3 にすると永久に繰り返す", runner: "ops" }, "TST-9": { name: "消えた行の許し", runner: "ops" } };
  const pass = readOutput(translateLines(marksPass, "marks", { absent: "pass" }, t2, "ops").jsonl);
  assert.deepEqual(pass.results, { "TST-8": "pass", "TST-9": "pass" });
  assert.equal(verdict(pass, ["TST-8"]), "not_red");
  assert.equal(verdict(readOutput(translateLines(marksPass, "marks", {}, t2, "ops").jsonl), ["TST-8"]), "unjudged", "absent が無ければこれまでどおり判定しない");
  const red = marksFail.replace("✗ 消えた行の許し", "✗ 3 にすると永久に繰り返す");
  assert.equal(verdict(readOutput(translateLines(red, "marks", { absent: "pass" }, t2, "ops").jsonl), ["TST-8"]), "red");
  const cut = marksPass.split("\n").slice(0, 1).join("\n");
  assert.equal(verdict(readOutput(translateLines(cut, "marks", { absent: "pass" }, t2, "ops").jsonl), ["TST-8"]), "died", "走り切らなければ pass と読まない");
  assert.equal(fromAmate([amateRows[2]]).runners["ops:preflight"].absent, "pass", "amate の marks の行には付ける");
  assert.equal(fromAmate([amateRows[0]]).runners["core:loop-fire"].absent, undefined, "tap には付けない");
  assert.equal(problems({ target: { name: "t" }, runners: { a: { cmd: ["x"], timeout_s: 1, output: "jsonl", absent: "pass" } } }).length, 1);
});

//   10-04, noticed in an amate-dev real run: a row that failed because a file could not be loaded (a not ok matching no declared name) looked green in the baseline summary
//   10-04、amate-dev の実走の気づき: file を読み込めずに落ちた行（宣言のどの名前にも当たらない not ok）が、土台の要約で緑に見えた
test("宣言のどの名前にも当たらない落ちた行は、unknownFails に名前で返す（判定には使わない）", () => {
  const out = ["TAP version 13", "not ok 1 - test/rendered-ja.test.ts", "1..1", "# tests 1", "# pass 0", "# fail 1"].join("\n");
  const named = { "TST-116": { name: "renders the japanese page", runner: "w" } };
  const r = translateLines(out, "tap", {}, named, "w");
  assert.deepEqual(r.unknownFails, ["test/rendered-ja.test.ts"]);
  assert.equal(readOutput(r.jsonl).results["TST-116"], undefined);
  //   Failed rows with a matching name are not counted ／ if there is a check with no name (a whole file), it is not counted
  //   当たる名前の落ちた行は数えない／名前の無い検査（file 1 本が丸ごと）が在れば数えない
  const hit = translateLines(out, "tap", {}, { "TST-1": { name: "rendered-ja", runner: "w" } }, "w");
  assert.deepEqual(hit.unknownFails, []);
  const whole = translateLines(out, "tap", {}, { ...named, "TST-2": { runner: "w" } }, "w");
  assert.deepEqual(whole.unknownFails, []);
});
