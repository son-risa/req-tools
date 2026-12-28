// Turn the generic runner's results into a run record (run-record/1) of the same shape as the current harness's (generic runner stage 4, 2026-10-02).
// 汎用の走らせ役の結果を、今の器と同じ形の走行の記録（run-record/1）にする（汎用の走らせ役 段4、2026-10-02）。
//
// So that stage 4's "old-vs-new comparison" is done on the same record. The authoritative shape is the opening description of src/record.ts
// (moved there from plugins/vicara/tests/mutation_record.py when that part was removed, P4 bundle 9, 2026-11-16).
// 段4 の「新旧の比べ」を、同じ記録の上で行うため。形の正本は src/record.ts の冒頭の説明（P4 束 9、2026-11-16 に plugins/vicara/tests/mutation_record.py を
// 消したとき、その冒頭からここへ移した）。
// How the new core's values are mapped:
// 新しい芯の値の写し方:
//   mode is "generic" (keep count is the default 300), python is the version of the runtime that ran it (node), jobs 1, slice false, since null
//   mode は "generic"（残す本数は既定の 300）・python は走らせた処理系（node）の版・jobs 1・slice false・since null
//   base is {} (the new core does not yet have a step that runs the baseline before mutations), failed is [] (there are no tool checks), failures is the number that were not red
//   base は {}（新しい芯は、変異の前に土台を走らせる段をまだ持たない）・failed は []（器の検査は無い）・failures は赤でなかった数
//   a target's key is the declaration's key (made from the original target with the same expression as the current harness), sliced and broke are false (neither the short script nor stopping early is used)
//   的の key は宣言の key（元の的から今の器と同じ式で作った鍵）・sliced と broke は false（短い台本も打ち切りも使わない）
//   collateral is the **names** of checks other than the aim that came out fail (same as the current harness), and the ids go in collateral_ids. All of them among the declared tests (both tools give a lower bound)
//   collateral は狙い以外で fail になった検査の**名前**（今の器と同じ）、id は collateral_ids。宣言の検査のうちの全部（どちらの器も下限）
//   Also write the stage 4 fields landed (whether it landed), hit (whether the aim was fail; null if it did not run), and exact (the declaration's exact).
//   段4 の欄 landed（届いたか）・hit（狙いが fail だったか、走っていなければ null）・exact（宣言の exact）も書く。
//     Without them, the shadow verdict (shadow.ts) reads it as "a record from before stage 4" and cannot compare (found on real records in the stage 4 part 1 review)
//     書かないと、影の判定（shadow.ts）が「段4 より前の記録」と読んで比べられない（段4 その1 の査読で、本物の記録で見つかった）
//   **However, passing the new core's record through the shadow verdict gives unjudged**: the shadow verdict judges completion by the baseline's check count (base), but the new core does not
//   **ただし、新しい芯の記録を影の判定に通すと unjudged になる**: 影の判定は土台の検査の数（base）で完走を判じるが、新しい芯は土台を
//     run the baseline (base is {}). The baseline count is not filled with a made-up number (do not make the unmeasurable look measured, family I-23). Old and new are compared by lining up the current harness's record and
//     走らせない（base は {}）。土台の数を作り物で埋めない（測れないものを測れたように見せない、族 I-23）。新旧は、今の器の記録と
//     this record directly by key (the stage 4 part 2 tool)
//     この記録を鍵で直接並べて比べる（段4 その2 の道具）
import { SCHEMA } from "./record.ts";
import type { Outcome } from "./runner.ts";
import type { LoadSummary } from "./load.ts";

type Rec = Record<string, unknown>;

export interface Done { m: { key?: string; file: string; expect_red: string[]; exact?: boolean; equivalent?: unknown }; runner: string; names: string[]; o: Outcome;
  /** Check id → name (to turn collateral into names) / 検査の id → 名前（collateral を名前にするため） */
  nameOf?: (id: string) => string;
  /** The 1-minute load average when the target ended (2026-10-15) ／ 的が終わったときの 1 分平均（2026-10-15） */
  load1?: number }

/** How the run was made (switch PR, 2026-10-06). Left out, the stage 4 values stay (since null, jobs 1, slice false, no selection or anchors field)
 *  走行の作り方（切り替えの PR、2026-10-06）。渡さなければ段4 の値のまま（since null・jobs 1・slice false・selection と anchors の欄は無し）
 *  selection: how targets were chosen (full / narrowed / k / only_keys / indices). mode stays "generic" (the record's tool), so the old-vs-new comparison still finds it
 *  selection: 的の選び方（full・narrowed・k・only_keys・indices）。mode は "generic"（記録を書いた器）のまま。新旧の比べが今までどおり見つける
 *  anchors: "held" (all known answers matched before applying), "skipped" (--no-anchors, tests only), "not_needed" (0 targets, nothing applied)
 *  anchors: "held"（当てる前に答えの決まった的が全部合った）・"skipped"（--no-anchors。試験だけ）・"not_needed"（0 本で何も当てていない） */
export interface RunHow { since: string | null; jobs: number; slice: boolean; slice_wide_only?: true; selection: string; anchors: "held" | "skipped" | "not_needed" }

export function makeRecord(a: { started: Date; finished: Date; head: string | null; dirty: boolean; manifest: number; done: Done[]; how?: RunHow; load?: LoadSummary }): Rec {
  const targets = a.done.map(({ m, runner, names, o, nameOf, load1 }) => ({
    key: m.key ?? null, file: m.file, test: runner, expect_red: names.join(" | "), expect_red_ids: m.expect_red,
    result: o.result, sliced: Boolean(o.sliced), ...(o.slicedNew ? { sliced_new: true } : {}), seconds: Math.round(o.seconds * 10) / 10, checks: o.checks, rc: o.rc, broke: o.early === true,
    collateral: o.collateral.map((id) => (nameOf ? nameOf(id) : id)), collateral_ids: o.collateral, collateral_n: o.collateral.length,
    //   A landed target writes hit as a boolean (false on runs that did not run to completion or could not be judged). The shadow verdict reads a landed row whose hit is not a boolean as "from before stage 4".
    //   届いた的は hit を真偽で書く（走り切らなかった・判定できない回は偽）。影の判定は、届いて hit が真偽でない行を「段4 より前」と読む。
    //   A target that was not hit (stopped by the --baseline baseline) sets landed and hit to null (writes neither landed nor unlanded; the shadow verdict counts it as "cannot compare").
    //   当てていない的（--baseline の土台で止めた）は landed・hit を null にする（届いたとも届かないとも書かない。影の判定は「比べられない」に数える）。
    //   The reason it was not run (baseline, requires, setup) is left in unrunnable (without it, the row looks the same as one that ran but whose aim was not in the output. stage 4 part 5 review)
    //   走らせなかった理由（土台・requires・setup）は unrunnable に残す（無いと、走らせて狙いが出力に無かった行と同じに見える。段4 その5 の査読）
    landed: o.notApplied ? null : o.result !== "unlanded", hit: o.notApplied || o.result === "unlanded" ? null : o.hit === true,
    exact: Boolean(m.exact), ...(o.why ? { why: o.why } : {}), ...(o.unrunnable ? { unrunnable: o.unrunnable } : {}), ...(o.unrunnableCode ? { unrunnable_code: o.unrunnableCode } : {}),
    //   Why the short script was not used, when it failed its pre-check (P3; carried over from the Python harness's _SLICE_WHY)
    //   短い台本が事前確認で落ちて使えなかった理由（P3。Python の器の _SLICE_WHY から移した）
    ...(o.sliceWhy ? { slice_why: o.sliceWhy } : {}),
    //   The failure lines of the run's output when other checks fell too (runner.ts failExcerpt, 2026-12-01)
    //   ほかの検査も落ちた回の、出力の落ちた行（runner.ts の failExcerpt、2026-12-01）
    ...(o.collateralOut ? { collateral_out: o.collateralOut } : {}),
    //   Only when the red came from the second, wider short script (the test's whole file; runner.ts sliceOk, 2026-11-13). A sliced red
    //   without it came from the one targeted test alone, which can be weaker evidence than the file in order (review point 2)
    //   2 段めの広い台本（その試験の file 丸ごと。runner.ts の sliceOk、2026-11-13）で赤と判じた回だけ。この欄の無い sliced の赤は、狙う試験
    //   1 本だけの赤（file を順に走らせた赤より弱いことがある。査読の指摘 2）
    ...(o.slicedWide ? { slice_wide: true } : {}),
    //   The load when the target ended, to read its seconds against (2026-10-15) ／ 終わったときの負荷。1 本の秒と並べて読む（2026-10-15）
    ...(typeof load1 === "number" ? { load1 } : {}),
  }));
  return {
    schema: SCHEMA, started_at: a.started.toISOString(), finished_at: a.finished.toISOString(),
    seconds: Math.round((a.finished.getTime() - a.started.getTime()) / 100) / 10,
    status: targets.length ? "done" : "nothing", head: a.head, dirty: a.dirty, mode: "generic",
    since: a.how ? a.how.since : null, jobs: a.how ? a.how.jobs : 1, slice: a.how ? a.how.slice : false,
    ...(a.how?.slice_wide_only ? { slice_wide_only: true } : {}),
    ...(a.how ? { selection: a.how.selection, anchors: a.how.anchors } : {}),
    //   The machine's load around the run, only when it was watched (src/load.ts; 2026-10-15) ／ 走行のまわりの負荷。見たときだけ（src/load.ts、2026-10-15）
    ...(a.load ? { load: a.load } : {}),
    //   early_marked: this record writes broke: true for targets stopped early (switch follow-up, 10-06). Records without it wrote broke: false even then,
    //   so the promise report (src/report.ts) reads their collateral as a lower bound
    //   early_marked: この記録は早く止めた的に broke: true を書く（切り替えの後の直し、10-06）。この欄が無い記録は早止めでも broke: false だったので、
    //   約束の報告（src/report.ts）はその巻き添えを下限と読む
    early_marked: true,
    python: `node ${process.version}`, manifest: a.manifest, selected: targets.length, base: {},
    failures: targets.filter((t) => t.result !== "red").length, failed: [], targets,
  };
}
