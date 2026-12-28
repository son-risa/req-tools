// Tests for the part that turns the generic runner's results into a run record in the same shape as the current harness's (generic runner stage 4, 2026-10-02)
// 汎用の走らせ役の結果を、今の器と同じ形の走行の記録にする部品の試験（汎用の走らせ役 段4、2026-10-02）
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeRecord } from "../src/runner-record.ts";
import { problems } from "../src/record.ts";

const o = (result: string, extra: Record<string, unknown> = {}) =>
  ({ result, seconds: 1.234, rc: 1, checks: 3, hit: result === "red", collateral: [], ...extra }) as never;
const t = { started: new Date("2026-10-02T07:00:00Z"), finished: new Date("2026-10-02T07:01:00Z"), head: "abc", dirty: false, manifest: 490 };

test("新しい芯の結果は、今の器の記録の形の検めを通る（problems が 0）", () => {
  const rec = makeRecord({ ...t, done: [
    { m: { key: "k1", file: "a", expect_red: ["TST-1"] }, runner: "contract", names: ["検査 1"], o: o("red") },
    { m: { key: "k2", file: "b", expect_red: ["TST-2"] }, runner: "contract", names: ["検査 2"], o: o("unlanded", { rc: null, checks: 0 }) },
    { m: { key: "k3", file: "c", expect_red: ["TST-3"] }, runner: "contract", names: ["検査 3"], o: o("died", { rc: null, why: "時間切れ（1 秒）" }) },
  ] });
  assert.deepEqual(problems(rec), []);
  assert.equal(rec.mode, "generic");
  assert.equal(rec.selected, 3);
  assert.equal(rec.failures, 2);
  const ts = rec.targets as Record<string, unknown>[];
  assert.equal(ts[0].key, "k1");
  assert.equal(ts[0].expect_red, "検査 1");
  assert.equal(ts[2].why, "時間切れ（1 秒）");
});

test("当てる的が 0 本なら status は nothing", () => {
  const rec = makeRecord({ ...t, done: [] });
  assert.equal(rec.status, "nothing");
  assert.deepEqual(problems(rec), []);
});

test("巻き添えは名前で書き、id は collateral_ids に分ける（今の器と同じ欄の意味）", () => {
  const rec = makeRecord({ ...t, done: [{ m: { key: "k", file: "a", expect_red: ["TST-1"] }, runner: "contract", names: ["x"],
    o: o("not_exact", { collateral: ["TST-7", "TST-8"] }), nameOf: (id: string) => `名前 ${id}` }] });
  const t0 = (rec.targets as Record<string, unknown>[])[0];
  assert.equal(t0.collateral_n, 2);
  assert.deepEqual(t0.collateral, ["名前 TST-7", "名前 TST-8"]);
  assert.deepEqual(t0.collateral_ids, ["TST-7", "TST-8"]);
});

test("段4 の欄（landed・hit・exact）を書く", () => {
  const rec = makeRecord({ ...t, done: [
    { m: { key: "k1", file: "a", expect_red: ["TST-1"] }, runner: "contract", names: ["検査 1"], o: o("red") },
    { m: { key: "k2", file: "b", expect_red: ["TST-2"], exact: true }, runner: "contract", names: ["検査 2"], o: o("unlanded", { rc: null, checks: 0, hit: null }) },
  ] });
  const ts = rec.targets as Record<string, unknown>[];
  assert.equal(ts[0].landed, true);
  assert.equal(ts[0].hit, true);
  assert.equal(ts[1].landed, false);
  assert.equal(ts[1].exact, true);
});

test("当てていない的（--baseline の土台で止めた）は landed・hit を null にし、理由を unrunnable に残す", () => {
  const o = { result: "unjudged" as const, seconds: 0, rc: null, checks: 0, hit: null, collateral: [], unrunnable: "baseline: 元のままで pass でない検査 TST-1=fail", unrunnableCode: "baseline_not_pass" as const, notApplied: true };
  const rec = makeRecord({ started: new Date(0), finished: new Date(1000), head: null, dirty: false, manifest: 1,
    done: [{ m: { file: "a", expect_red: ["TST-1"] }, runner: "r", names: ["x"], o }] });
  const t = (rec.targets as Record<string, unknown>[])[0];
  assert.equal(t.landed, null);
  assert.equal(t.hit, null);
  assert.equal(t.unrunnable, "baseline: 元のままで pass でない検査 TST-1=fail");
  assert.equal(t.unrunnable_code, "baseline_not_pass");   // the English reason code machines read ／ 機械が読む英語の理由の鍵
  assert.deepEqual(problems(rec), [], "記録の形の検査を通る");
  //   Targets that were applied and run have landed as a boolean, as before
  //   当てて走らせた的は、これまでどおり landed が真偽
  const ran = makeRecord({ started: new Date(0), finished: new Date(1000), head: null, dirty: false, manifest: 1,
    done: [{ m: { file: "a", expect_red: ["TST-1"] }, runner: "r", names: ["x"], o: { ...o, notApplied: undefined, unrunnable: "requires: curl: curl が無い" } }] });
  assert.equal((ran.targets as Record<string, unknown>[])[0].landed, true);
  assert.equal((ran.targets as Record<string, unknown>[])[0].unrunnable, "requires: curl: curl が無い");
});

test("2 段めの広い台本で赤と判じた的だけ、記録に slice_wide: true と書く（1 段めの赤・丸ごとの赤には欄を作らない）", () => {
  const rec = makeRecord({ ...t, done: [
    { m: { key: "k1", file: "a", expect_red: ["TST-1"] }, runner: "contract", names: ["検査 1"], o: o("red", { sliced: true, slicedWide: true }) },
    { m: { key: "k2", file: "b", expect_red: ["TST-2"] }, runner: "contract", names: ["検査 2"], o: o("red", { sliced: true }) },
    { m: { key: "k3", file: "c", expect_red: ["TST-3"] }, runner: "contract", names: ["検査 3"], o: o("red") },
  ] });
  const ts = rec.targets as Record<string, unknown>[];
  assert.equal(ts[0].slice_wide, true);
  assert.equal(ts[0].sliced, true);
  assert.ok(!("slice_wide" in ts[1]) && !("slice_wide" in ts[2]), JSON.stringify(ts.map((x) => x.slice_wide)));
  assert.deepEqual(problems(rec), [], "記録の形の検査を通る");
});

test("早く止めた的（--early）は記録に broke: true と書く。止めていない的は false（切り替えの後の直し）", () => {
  //   Without it, a run stopped at the first red of the aim reads as "ran to the end", and its collateral (a lower bound) as the full set
  //   書かないと、狙いの最初の赤で止めた回が「最後まで走った」と読まれ、巻き添え（下限）が全部に見える
  const red = { result: "red" as const, seconds: 1, rc: null, checks: 3, hit: true, collateral: [] };
  const rec = makeRecord({ started: new Date(0), finished: new Date(1000), head: null, dirty: false, manifest: 2,
    done: [{ m: { file: "a", expect_red: ["TST-1"] }, runner: "r", names: ["x"], o: { ...red, early: true } },
           { m: { file: "b", expect_red: ["TST-1"] }, runner: "r", names: ["x"], o: red }] });
  const t = rec.targets as Record<string, unknown>[];
  assert.equal(t[0].broke, true);
  assert.equal(t[1].broke, false);
  assert.equal(rec.early_marked, true, "早止めを書く版だと記録に残す（約束の報告が重なりを確かと読む条件）");
  assert.deepEqual(problems(rec), [], "記録の形の検査を通る");
});

test("巻き添えが在る回は、出力の落ちた行と下の注の行を collateral_out に残す（2026-12-01）", async () => {
  const { failExcerpt } = await import("../src/runner.ts");
  const raw = ["  ✓ [機構] 通った", "  ✗ [機構] 傘", "      rc=1 ／ 理由: [\"b ／ why b\"]", "  ✓ [機構] 次", "  ✗ [機構] 1 本", "ℹ 終わり"].join("\n");
  assert.equal(failExcerpt(raw), "  ✗ [機構] 傘\n      rc=1 ／ 理由: [\"b ／ why b\"]\n  ✗ [機構] 1 本");
  assert.equal(failExcerpt("not ok 2 - x\n  ---\n  why\nok 3"), "not ok 2 - x\n  ---\n  why");
  assert.equal(failExcerpt("  ✗ " + "あ".repeat(50), 10), "  ✗ " + "あ".repeat(6) + "…");
  //   The collateral's blocks come first, so a long note of the aim does not push them past the cap (review, 2026-12-01)
  //   巻き添えの塊を先に置き、狙いの長い注で上限の外へ押し出さない（査読、2026-12-01）
  const two = "  ✗ [機構] 狙い\n      " + "長".repeat(30) + "\n  ✗ [機構] 巻き添え\n      訳";
  assert.equal(failExcerpt(two, 4000, ["巻き添え"]), "  ✗ [機構] 巻き添え\n      訳\n  ✗ [機構] 狙い\n      " + "長".repeat(30));
  assert.equal(failExcerpt(two, 25, ["巻き添え"]), "  ✗ [機構] 巻き添え\n      訳\n  ✗…");
  const rec = makeRecord({ ...t, done: [
    { m: { key: "k", file: "a", expect_red: ["TST-1"] }, runner: "contract", names: ["x"], o: o("not_exact", { collateral: ["TST-7"], collateralOut: "  ✗ [機構] 傘" }) },
    { m: { key: "k2", file: "b", expect_red: ["TST-2"] }, runner: "contract", names: ["y"], o: o("red") },
  ] });
  const ts = rec.targets as Record<string, unknown>[];
  assert.equal(ts[0].collateral_out, "  ✗ [機構] 傘");
  assert.equal("collateral_out" in ts[1], false, "巻き添えの無い行にも欄が付いた");
  assert.deepEqual(problems(rec), []);
});

test("judgeRun: 巻き添えが在る回だけ、生の出力の落ちた行を collateralOut に持つ（2026-12-01）", async () => {
  const { judgeRun } = await import("../src/runner.ts");
  const row = (id: string, r: string) => JSON.stringify({ test: id, result: r });
  const raw = "  ✗ [機構] 狙い\n  ✗ [機構] 巻き添え\n      rc=1 ／ 理由: [\"x ／ 落ちた訳\"]\n  ✓ [機構] 他";
  const m = { key: "k", file: "a", find: "1", replace: "2", expect_red: ["TST-1"], exact: true } as never;
  const run = (jsonl: string[]) => ({ jsonl: jsonl.concat(JSON.stringify({ done: true, count: jsonl.length })).join("\n") + "\n",
    status: 1, signal: null, timedOut: false, why: "", lines: jsonl.length, out: raw });
  const both = judgeRun(run([row("TST-1", "fail"), row("TST-2", "fail")]), m);
  assert.equal(both.result, "not_exact");
  assert.equal(both.collateralOut, raw.split("\n").slice(0, 3).join("\n"));
  //   With names, the collateral's block moves to the front ／ 名前を渡すと、巻き添えの塊が前に来る
  const named = judgeRun(run([row("TST-1", "fail"), row("TST-2", "fail")]), m, (id) => (id === "TST-2" ? "巻き添え" : "狙い"));
  assert.equal(named.collateralOut, raw.split("\n").slice(1, 3).concat(raw.split("\n")[0]).join("\n"));
  const aimOnly = judgeRun(run([row("TST-1", "fail"), row("TST-2", "pass")]), m);
  assert.equal(aimOnly.result, "red");
  assert.equal("collateralOut" in aimOnly, false, "巻き添えの無い回にも出力を持った");
});
