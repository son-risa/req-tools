// Tests for the generic runner's declarations and for reading output (stage 1, 2026-10-02)
// 汎用の走らせ役の宣言と出力の読み方の試験（段1、2026-10-02）
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LEDGER_DIR_DEFAULT, LEDGER_DIR_NEXT, WIDE_LINES, ledgerDirIn, changedLines, problems, readOutput, verdict } from "../src/target.ts";
import { msg } from "../src/messages.ts";

const good = {
  target: { name: "ratchet" },
  runners: { contract: { cmd: ["python3", "-B", "plugins/vicara/tests/test_contract.py"], timeout_s: 600, output: "ratchet-contract" } },
  promises: { "PRM-1": { name: "秘密の置き場を読ませない" } },
  tests: { "TST-1": { name: "secret-guard: 秘密を読む命令を止める", runner: "contract", promises: ["PRM-1"] } },
  mutations: [{ file: "hooks/secret-guard.py", find: "a", replace: "b", expect_red: ["TST-1"], promise: "PRM-1", why: "w", by: "skill" }],
};

test("正しい宣言は食い違い 0 / a valid declaration has no problems", () => {
  assert.deepEqual(problems(good), []);
});

test("台帳の既定の置き場は .ratchet-ledger（track-guard の個人の .ratchet と分ける）、宣言で差し替えられる", () => {
  assert.equal(LEDGER_DIR_DEFAULT, ".ratchet-ledger");
  assert.deepEqual(problems({ ...good, target: { name: "amate", ledger_dir: "ops/ledger" } }), []);
  assert.ok(problems({ ...good, target: { name: "x", ledger_dir: "/abs" } }).includes(msg("decl.ledger_dir_path")));
  assert.ok(problems({ ...good, target: { name: "x", ledger_dir: "../../etc" } }).includes(msg("decl.ledger_dir_path")));
});

test("変異が知らない検査・約束を指すと食い違い", () => {
  const bad = { ...good, mutations: [{ ...good.mutations[0], expect_red: ["TST-9"], promise: "PRM-9" }] };
  const p = problems(bad);
  assert.ok(p.includes(msg("decl.mutation_expect_unknown", { i: 0, test: "TST-9" })), p.join(" / "));
  assert.ok(p.includes(msg("decl.mutation_promise_unknown", { i: 0, promise: "PRM-9" })), p.join(" / "));
});

test("意味の同じ変異（G3-3）: equivalent には理由の文を書く。true だけ・空の文は食い違い", () => {
  const m = good.mutations[0];
  assert.deepEqual(problems({ ...good, mutations: [{ ...m, equivalent: "0 はどちらに足しても同じ" }] }), [], "理由の文があれば正しい宣言");
  for (const e of [true, "", " "]) assert.ok(problems({ ...good, mutations: [{ ...m, equivalent: e }] }).includes(msg("decl.mutation_equivalent", { i: 0 })), `equivalent: ${JSON.stringify(e)}`);
});

test("行を消す変異（replace が空）は正しい宣言", () => {
  assert.deepEqual(problems({ ...good, mutations: [{ ...good.mutations[0], replace: "" }] }), []);
});

test("1 か所の小さな変化（G2-5）: 変える連続した行が 2 行を超える変異は、wide に理由が要る", () => {
  assert.equal(changedLines("a\nb\nc\nd", "a\nX\nd"), 2, "頭と尻の共通の行は数えない");
  assert.equal(changedLines("a\nb\nc", "a\nb\nc\nd\ne"), 2, "足す行も数える");
  assert.equal(changedLines("x", ""), 1);
  //   決まりは _schema 2 の台帳だけ（amate の台帳には当てない。G2-5 の査読）
  const v2 = { ...good, promises: { _schema: 2, "PRM-1": { text: "秘密の置き場を読ませない", state: "active", kind: "own", source: "failure", origin: { repo: "r", commit: "4f7e540", date: "2026-10-09" } } } };
  const wide = { ...good.mutations[0], find: "a\nb\nc\nd", replace: "a\nd" };
  const three = { ...wide, find: "a\nb\nc\nd\ne", replace: "a\ne" };
  assert.ok(problems({ ...v2, mutations: [three] }).includes(msg("decl.mutation_wide", { i: 0, n: 3, max: WIDE_LINES })), "3 行で理由なし");
  assert.deepEqual(problems({ ...v2, mutations: [wide] }), [], "2 行までは理由なしでよい");
  assert.deepEqual(problems({ ...v2, mutations: [{ ...three, wide: "分岐 1 つを消す" }] }), [], "理由があれば広くてよい");
  assert.deepEqual(problems({ ...good, mutations: [three] }), [], "_schema 2 でない台帳には当てない");
});

test("何も壊さない変異（find と replace が同じ）は食い違い", () => {
  const bad = { ...good, mutations: [{ ...good.mutations[0], replace: "a" }] };
  assert.ok(problems(bad).includes(msg("decl.mutation_noop", { i: 0 })));
});

test("鍵が同じ的が 2 本あれば食い違い（走行の記録で 1 本に混ざる。_schema 2 の台帳だけ）", () => {
  const v2 = { ...good, promises: { _schema: 2, "PRM-1": { text: "秘密の置き場を読ませない", state: "active", kind: "own", source: "failure", origin: { repo: "r", commit: "4f7e540", date: "2026-10-09" } } } };
  const m = good.mutations[0];
  assert.ok(problems({ ...v2, mutations: [m, { ...m }] }).includes(msg("decl.mutation_key_dup", { i: 1, j: 0 })), "中身が同じ 2 本");
  assert.ok(problems({ ...v2, mutations: [{ ...m, key: "k1" }, { ...m, replace: "c", key: "k1" }] }).includes(msg("decl.mutation_key_dup", { i: 1, j: 0 })), "書いた鍵が同じ 2 本");
  assert.deepEqual(problems({ ...v2, mutations: [m, { ...m, promise: undefined, replace: "c" }] }), [], "中身が違えば鍵も違う");
  assert.deepEqual(problems({ ...good, mutations: [m, { ...m }] }), [], "_schema 2 でない台帳には当てない");
});

test("走らせ役の環境変数は 名前 → 文字列、unset_env は文字列の並び", () => {
  const ok = { ...good, runners: { contract: { ...good.runners.contract, env: { MAYNAE_LANG: "ja", T: "${TMP}" }, unset_env: ["LANG"] } } };
  assert.deepEqual(problems(ok), []);
  const bad = { ...good, runners: { contract: { ...good.runners.contract, env: { N: 1 }, unset_env: "LANG" } } };
  const p = problems(bad as never);
  assert.ok(p.includes(msg("decl.runner_env", { id: "contract" })) && p.includes(msg("decl.runner_unset_env", { id: "contract" })), p.join(" / "));
});

test("検査が知らない走らせ役を指すと食い違い", () => {
  const bad = { ...good, tests: { "TST-1": { ...good.tests["TST-1"], runner: "nope" } } };
  assert.ok(problems(bad).includes(msg("decl.test_runner_unknown", { id: "TST-1" })));
});

const line = (t: string, r: string) => JSON.stringify({ test: t, result: r });

test("走り切った出力を読む / read a finished run", () => {
  const o = readOutput([line("TST-1", "fail"), line("TST-2", "pass"), JSON.stringify({ done: true, count: 2 })].join("\n"));
  assert.equal(o.done, true);
  assert.deepEqual(o.results, { "TST-1": "fail", "TST-2": "pass" });
  assert.equal(verdict(o, ["TST-1"]), "red");
  assert.equal(verdict(o, ["TST-2"]), "not_red");
});

test("「走り切った」の行が無ければ died（赤と分ける）", () => {
  const o = readOutput(line("TST-1", "fail"));
  assert.equal(o.done, false);
  assert.equal(verdict(o, ["TST-1"]), "died");
});

test("数の合わない「走り切った」は、走り切ったと読まない", () => {
  const o = readOutput([line("TST-1", "fail"), JSON.stringify({ done: true, count: 5 })].join("\n"));
  assert.equal(o.done, false);
  assert.equal(verdict(o, ["TST-1"]), "died");
});

test("狙った検査が走り切らなかった（died）は赤と数えない", () => {
  const o = readOutput([line("TST-1", "died"), JSON.stringify({ done: true, count: 1 })].join("\n"));
  assert.equal(verdict(o, ["TST-1"]), "died");
});

test("count の無い「走り切った」は、走り切ったと読まない", () => {
  const o = readOutput([line("TST-1", "fail"), JSON.stringify({ done: true })].join("\n"));
  assert.equal(o.done, false);
});

test("count は検査の数（同じ検査の行が 2 つでも 1）", () => {
  const o = readOutput([line("TST-1", "fail"), line("TST-1", "fail"), JSON.stringify({ done: true, count: 1 })].join("\n"));
  assert.equal(o.done, true);
  assert.equal(verdict(o, ["TST-1"]), "red");
});

test("狙った検査が出力に無い・skip なら unjudged（not_red と読まない）", () => {
  const missing = readOutput([line("TST-2", "pass"), JSON.stringify({ done: true, count: 1 })].join("\n"));
  assert.equal(verdict(missing, ["TST-1"]), "unjudged");
  const skipped = readOutput([line("TST-1", "skip"), JSON.stringify({ done: true, count: 1 })].join("\n"));
  assert.equal(verdict(skipped, ["TST-1"]), "unjudged");
});

test("読めない行があれば died", () => {
  const o = readOutput(["not json", line("TST-1", "fail"), JSON.stringify({ done: true, count: 1 })].join("\n"));
  assert.equal(o.bad.length, 1);
  assert.equal(verdict(o, ["TST-1"]), "died");
});

test("exact: 狙い以外も落ちたら not_exact", () => {
  const o = readOutput([line("TST-1", "fail"), line("TST-2", "fail"), JSON.stringify({ done: true, count: 2 })].join("\n"));
  assert.equal(verdict(o, ["TST-1"], true), "not_exact");
  assert.equal(verdict(o, ["TST-1"], false), "red");
});

test("runner の無い検査は受け付け（変異の判定に使わない）、変異が赤を期待する検査に runner が無ければ食い違い", () => {
  const t = { ...good.tests, "TST-2": { script: "test/x.test.ts", promises: ["PRM-1"] } };
  assert.deepEqual(problems({ ...good, tests: t }), []);
  const m = [{ ...good.mutations[0], expect_red: ["TST-2"] }];
  const pr = problems({ ...good, tests: t, mutations: m });
  assert.equal(pr.length, 1);
  assert.equal(pr[0], msg("decl.mutation_expect_no_runner", { i: 0, test: "TST-2" }));
  assert.equal(problems({ ...good, tests: { ...t, "TST-3": { name: "y", runner: "nope" } } }).length, 1, "在る runner が知らない名前なら食い違い");
});

test("台帳の置き場の名前（12-10 から .vicara/ledger）: 新しい名前を先に、無ければ古い名前、両方あれば投げる", () => {
  const r = mkdtempSync(join(tmpdir(), "ledger-dir-"));
  assert.equal(LEDGER_DIR_NEXT, ".vicara/ledger");
  assert.equal(ledgerDirIn(r), LEDGER_DIR_DEFAULT, "どちらも無ければ古い名前（いまの既定）");
  mkdirSync(join(r, ".vicara"));
  assert.equal(ledgerDirIn(r), LEDGER_DIR_DEFAULT, ".vicara だけで中に ledger が無ければ古い名前");
  mkdirSync(join(r, LEDGER_DIR_NEXT), { recursive: true });
  assert.equal(ledgerDirIn(r), LEDGER_DIR_NEXT, "新しい名前だけなら新しい名前");
  mkdirSync(join(r, LEDGER_DIR_DEFAULT));
  assert.throws(() => ledgerDirIn(r), /both exist/, "両方あれば投げる");
  const o = mkdtempSync(join(tmpdir(), "ledger-dir-"));
  mkdirSync(join(o, LEDGER_DIR_DEFAULT));
  assert.equal(ledgerDirIn(o), LEDGER_DIR_DEFAULT, "古い名前だけなら古い名前");
});

const origin = { repo: "ratchet", commit: "4f7e540", date: "2026-10-08", subject: "x" };
const card = (extra: Record<string, unknown> = {}) => ({ text: "秘密の file を読む命令は止める", state: "active", kind: "own", source: "failure", origin, ...extra });
const ledger = (cards: Record<string, unknown>) => ({ _schema: 2, ...cards });

test("宣言の台帳: _schema 2 の約束はカードの決まりで見る（宣言の食い違いに出る）", () => {
  const decl = { target: { name: "t" }, runners: {}, tests: {}, mutations: [], promises: ledger({ "PRM-1": card({ state: "ok" }) }) };
  assert.ok(problems(decl as never).some((p) => p.includes("PRM-1")));
});
