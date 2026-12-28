// The run record part (packages/core/src/record.ts): every branch of problems, the file name and the keep counts, checked against fixed
// expected values. Until P4 bundle 9 (2026-11-16) this file compared the answers with the Python harness's part
// (plugins/vicara/tests/mutation_record.py) run as a python3 child; that part had no caller left (stage 3-2), so it was removed and the
// answers it gave on the same inputs were written down here as the expected values (they were equal to record.ts's answers that day).
// 走行の記録の部品（packages/core/src/record.ts）の試験: problems の全部の枝・file の名前・残す本数を、固定の期待値と比べる。P4 束 9（2026-11-16）までは
// Python の器の部品（plugins/vicara/tests/mutation_record.py）を python3 の子で起こして答えを比べていた。その部品は呼び手が無くなった（段3-2）ので消し、
// 同じ入力に対する部品の答え（その日、record.ts の答えと全部同じだった）を、ここに期待値として書き写した。
//   ・Synthetic records: every branch of problems (missing field, schema, status, result, red without the cut-off mark, count mismatch,
//     broken records), each with the wording and order the Python part gave
//   ・Real records at hand: everything under runs/ in the state location is read without crashing (no longer compared: there is no
//     second answer to compare with)
//   ・合成した記録: problems の全部の枝（欄の欠け・schema・status・result・赤なのに打ち切りの印が無い・数の食い違い・崩れた記録）。文言と並びは Python の部品が出したもの
//   ・手元にある本物の記録: 状態の置き場の runs/ の下の全部を、落ちずに読めること（比べる相手が無くなったので、比べはしない）
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { problems, recordName, pruneList, keepFor, SCHEMA } from "../src/record.ts";

const row = (o: Record<string, unknown> = {}) => ({
  key: "0123456789abcdef", file: "hooks/x.py", test: "test_contract.py", expect_red: "狙い", result: "red",
  sliced: false, seconds: 1.5, checks: 10, rc: 1, broke: true, collateral: [], collateral_n: 0, ...o,
});
const run = (o: Record<string, unknown> = {}) => ({
  schema: SCHEMA, started_at: "2026-10-01T00:00:00Z", finished_at: "2026-10-01T00:01:00Z", seconds: 60, status: "done",
  head: "abc", dirty: false, mode: "k", since: null, jobs: 8, slice: true, python: "3.14.0", manifest: 3, selected: 1,
  base: {}, failures: 0, failed: [], targets: [row()], ...o,
});
function drop<T extends Record<string, unknown>>(o: T, k: string): T {
  const c = { ...o };
  delete c[k];
  return c;
}

//   [record, the answer the Python part gave (2026-11-16)] / [記録, Python の部品が出した答え（2026-11-16）]
const SYNTH: [unknown, string[]][] = [
  [run(), []],
  [drop(run(), "head"), ["走行の欄が無い: head"]],
  [drop(drop(run(), "schema"), "targets"),
    ["走行の欄が無い: schema", "走行の欄が無い: targets", "schema が run-record/1 でない: None", "当てた的の数と行の数が合わない: selected=1 行=0"]],
  [run({ schema: "run-record/0" }), ["schema が run-record/1 でない: 'run-record/0'"]],
  [run({ status: "half" }), ["status が決まった語でない: 'half'"]],
  [run({ status: null }), ["status が決まった語でない: None"]],
  [run({ targets: [drop(row(), "rc"), row({ result: "green" })], selected: 2 }), ["的 0 の欄が無い: rc", "的 1 の result が決まった語でない: 'green'"]],
  [run({ targets: [row({ rc: -15, broke: false })] }), ["的 0 は赤で rc=-15 なのに打ち切りの印が無い"]],
  [run({ targets: [row({ rc: -15, broke: true }), row({ rc: -9, broke: null, result: "died" })], selected: 2 }), []],
  [run({ selected: 5 }), ["当てた的の数と行の数が合わない: selected=5 行=1"]],
  [run({ selected: null }), ["selected が整数でない: None"]],
  [run({ selected: "1" }), ["selected が整数でない: '1'"]],
  [run({ status: "base_untrusted", targets: [], selected: 3 }), []],
  [run({ targets: [row({ result: "it's" })] }), ["的 0 の result が決まった語でない: \"it's\""]],
  [run({ schema: 'a"b' }), ["schema が run-record/1 でない: 'a\"b'"]],
  // Broken records (the part does not crash, and writes them in the same wording) / 崩れた記録（部品は落ちず、同じ文言で書く）
  [run({ selected: true }), ["selected が整数でない: True"]],
  [run({ targets: "x" }), ["targets が list でない: 'x'", "当てた的の数と行の数が合わない: selected=1 行=0"]],
  [run({ targets: [null], selected: 1 }), ["的 0 が辞書でない: None"]],
  [run({ targets: [row(), 3, "s"], selected: 3 }), ["的 1 が辞書でない: 3", "的 2 が辞書でない: 's'"]],
  [run({ selected: 1.5 }), ["selected が整数でない: 1.5"]],
];

test("合成した記録で、problems の全部の枝が決まった文言・並びになる（期待値は消した Python の部品が出した答え）", () => {
  assert.deepEqual(SYNTH.map(([r]) => problems(r as Record<string, unknown>, "ja")), SYNTH.map(([, want]) => want));
  assert.deepEqual(problems(run() as Record<string, unknown>), []);   // a correct record gives empty ／ 合っている記録は空
});

function realRecords(): unknown[] {
  const root = join(process.env.MAYNAE_STATE_DIR || join(homedir(), ".local", "state", "peer-review"), "runs");
  if (!existsSync(root)) return [];
  const out: unknown[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".json")) {
        try { out.push(JSON.parse(readFileSync(p, "utf8"))); } catch { /* half-written or broken files are not read ／ 書きかけ・壊れた file は読まない */ }
      }
    }
  };
  walk(root);
  return out;
}

//   Until 2026-11-16 this compared every real record with the Python part. With the part gone it only checks that problems reads them
//   all without crashing and answers a list of strings (lost: the second answer on real records) /
//   2026-11-16 までは本物の記録の全部で Python の部品と比べていた。部品を消したので、落ちずに読めて文字列の一覧を返すことだけを見る（失ったもの: 本物の記録での 2 つ目の答え）
test("手元にある本物の記録の全部を、problems が落ちずに読み、文字列の一覧を返す（記録が無い機械では見ない）", (t) => {
  const recs = realRecords();
  if (!recs.length) {
    t.skip("本物の記録が無い（CI など）");
    return;
  }
  for (const r of recs) {
    const got = problems(r as Record<string, unknown>, "ja");
    assert.ok(Array.isArray(got) && got.every((x) => typeof x === "string"), JSON.stringify(got).slice(0, 200));
  }
});

test("名前と消し方: 時刻・版の頭 12 字・pid、版が無ければ dirty、古い順に keep 本へ", () => {
  assert.equal(recordName(Date.UTC(2026, 9, 1, 0, 25, 59) / 1000 + 0.7, "50306b7d9a1e1234", 35747), "20261001T002559Z-50306b7d9a1e-35747.json");
  assert.equal(recordName(0, null, 1), "19700101T000000Z-dirty-1.json");
  assert.deepEqual(pruneList(["b.json", "a.json", "c.json", "x.tmp"], 1), ["a.json", "b.json"]);
  assert.deepEqual(pruneList(["a.json"], 5), []);
  assert.equal(keepFor("only_keys"), 500);
  assert.equal(keepFor("unknown"), 300);
  assert.equal(keepFor("toString"), 300);
  assert.equal(keepFor("__proto__"), 300);
});

//   The values the Python part gave for the same inputs (2026-11-16): the name for t0=1790782888.051355, head abcdef0123456789, pid 4242,
//   and its KEEP.get(mode, 300) / 同じ入力に対して Python の部品が出した値（2026-11-16）
test("名前の付け方と、mode ごとの残す本数が決まった値になる（期待値は消した Python の部品が出した値）", () => {
  assert.equal(recordName(1790782888.051355, "abcdef0123456789", 4242), "20260930T154128Z-abcdef012345-4242.json");
  const want: Record<string, number> = { only_keys: 500, k: 100, narrowed: 300, full: 1000, unknown: 300 };
  for (const [m, n] of Object.entries(want)) assert.equal(keepFor(m), n, m);
});
