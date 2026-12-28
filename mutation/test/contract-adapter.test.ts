// Tests for the part that translates ratchet's test output into JSONL (generic runner stage 2, 2026-10-02)
// ratchet の試験の出力を JSONL に訳す部品の試験（汎用の走らせ役 段2、2026-10-02）
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, toJsonl } from "../src/contract-adapter.ts";
import { readOutput, verdict } from "../src/target.ts";

const tests = {
  "TST-1": { name: "秘密を読む命令を止める", runner: "contract" },
  "TST-2": { name: "英語の文に、日本語の文字が混ざっていない", runner: "contract" },
  "TST-3": { name: "便の尾を貼れば通る", runner: "letters" },
  "TST-4": { name: "どこにも出てこない検査", runner: "contract" },
};
const contractOut = [
  "  ✓ [機構] **secret-guard: 秘密を読む命令を止める**（読むだけでも）",
  "  ✗ [機構] **門の文の表: 英語の文に、日本語の文字が混ざっていない**\t（註はタブの後ろ）",
  "      英語の文 40 本 ／ 日本語の文字が入っている: [...]",
  "  ✓ [機構] ほかの検査",
  "",
  "  1705 件 (仕様 79 / 機構 1623 / 評価 3) / 失敗 1",
].join("\n");

test("検査の行と集計の行を読む（タブの後ろは名前に入れない）", () => {
  const p = parse(contractOut);
  assert.equal(p.checks.size, 3);
  assert.equal(p.checks.get("**門の文の表: 英語の文に、日本語の文字が混ざっていない**"), false);
  assert.deepEqual(p.summary, { count: 1705, failed: 1 });
});

test("ほかの試験の集計の行（括弧の内訳なし）も読む", () => {
  assert.deepEqual(parse("  ✓ [便] x\n\n  13 件 / 失敗 0\n").summary, { count: 13, failed: 0 });
});

test("事前登録の照合の試験の集計の行（照合の試験: N 通過 / M 失敗）も読む", () => {
  assert.deepEqual(parse("  ✓ [照合] x\n照合の試験: 18 通過 / 1 失敗\n").summary, { count: 19, failed: 1 });
});

test("宣言の検査ごとに訳す（部分一致、当たらない検査は出さない、ほかの走らせ役の検査は出さない）", () => {
  const o = readOutput(toJsonl(contractOut, tests, "contract"));
  assert.deepEqual(o.results, { "TST-1": "pass", "TST-2": "fail" });
  assert.equal(o.done, true);
  assert.equal(verdict(o, ["TST-2"]), "red");
  assert.equal(verdict(o, ["TST-1"]), "not_red");
  assert.equal(verdict(o, ["TST-4"]), "unjudged");
});

test("集計の行が無ければ（途中で死んだ）、走り切ったと読まない", () => {
  const cut = contractOut.split("\n").slice(0, 3).join("\n");
  const o = readOutput(toJsonl(cut, tests, "contract"));
  assert.equal(o.done, false);
  assert.equal(verdict(o, ["TST-2"]), "died");
});

test("同じ名前の検査が 2 回出たら、後の行を使う", () => {
  const p = parse("  ✗ [機構] a\n  ✓ [機構] a\n  1 件 / 失敗 0\n");
  assert.equal(p.checks.get("a"), true);
});
