// The part for the mutation test run record (`run-record/1`) (stage 3).
// 変異試験の走行の記録（`run-record/1`）の部品（段3）。
//
// It was written to give the same answers as problems, prune and the naming of the Python harness's part
// (`plugins/vicara/tests/mutation_record.py`, 2026-09-29). That part was removed in P4 bundle 9 (2026-11-16, no caller left since
// stage 3-2); **the description of the shape moved here from its opening docstring and this file is now the authoritative one**.
// The answers it gave are kept as fixed expected values in `test/test_record.ts`.
// Python の器の部品（`plugins/vicara/tests/mutation_record.py`、2026-09-29）の problems・prune・名前の付け方と同じ答えを出すように書いた。
// その部品は P4 束 9（2026-11-16。段3-2 から呼び手が無かった）で消し、**形の説明を部品の冒頭の docstring からここへ移した。正本はこの file**。
// 部品が出した答えは `test/test_record.ts` に固定の期待値として残した。
//
// ## Why / なぜ
//
// To compare whether a moved harness gives **the same verdicts** (stage 4), a "before" record is needed: per target and per run, in a
// form machines read. Screen text cannot be compared (the wording changes, it is cut, and parallel runs shuffle the order).
// 器を移したとき**同じ判定を出すか**を比べる（段4）には、**判定を的ごとに・走行ごとに残した「前」の記録**が要る。画面の文字は比べる材料にならない
// （文言は変わる。切られる。並列で順が揺れる）。
//
// ## Shape (`run-record/1`) / 形（`run-record/1`）
//
// One run = one file (`<state>/runs/<mode>/<UTC time>-<first 12 chars of the version>-<pid>.json`; the TS harness writes under
// `runs/generic/<selection>/`). **The folder and the cap are held per mode** (ratchetreview's review): the idle check makes hundreds of
// records a day, and deleting oldest-first in one folder would wash away the full-run records within a day.
// 1 走行 = 1 file（`<状態の置き場>/runs/<mode>/<UTC の時刻>-<版の頭 12 字>-<pid>.json`。TS の器は `runs/generic/<選び方>/` の下に書く）。
// **置き場を mode ごとに分け、上限も mode ごとに持つ**（ratchetreview の査読）—— 空いている時の点検は 1 日に数百本の記録を作るので、
// 1 つの置き場の古い順で消すと、比べたい全件の記録が 1 日で押し流される。
//
//     schema        "run-record/1"
//     started_at    when the run started (UTC, ISO 8601) / 走行を始めた時刻（UTC、ISO 8601）
//     finished_at   when it finished / 終えた時刻
//     seconds       seconds taken / かかった秒
//     status        "done" (all applied) / "base_untrusted" (the baseline was not trusted, nothing applied) / "nothing" (0 targets)
//                   "done"（当て終えた）／ "base_untrusted"（土台が信用できず 1 件も当てなかった）／ "nothing"（当てる的が 0 件）
//     head          the tree's version (git HEAD, null if unreadable) / 木の版（git の HEAD。読めなければ null）
//     dirty         whether the working tree was dirty (untracked files included) / 作業木に汚れ（追跡外の file を含む）があったか
//     mode          "full" / "narrowed" (by the diff) / "only_keys" (by keys) / "k" (by spelling); the TS harness writes "generic"
//                   "full" ／ "narrowed"（差分で絞った）／ "only_keys"（鍵で選んだ）／ "k"（綴りで選んだ）。TS の器は "generic"
//     since         the version narrowed against (`--changed`, else null) / 絞った相手の版（`--changed`。無ければ null）
//     jobs          parallel count / 並列の数
//     slice         whether the short script was used / 短い台本を使ったか
//     python        the runtime's version (the TS harness writes node's) / 処理系の版（TS の器は node の版）
//     manifest      targets in the ledger (before out-of-scope ones are dropped) / 台帳の的の数（担当外を除く前）
//     selected      targets applied / 当てた的の数
//     base          per test file {checks, rc}, cached: whether reused / 試験 file ごとの {checks: 検査の数, rc: 終了コード}、cached: 使い回したか
//     failures      the harness's failure count (`ng`), including targets that did not turn red / 赤にならなかった数などを含む、器の失敗の数（`ng`）
//     failed        names of every harness check that failed / 器の検査のうち落ちたものの名前（全部）
//     targets       one row per target (below) / 的ごとの行（下）
//
// Per target / 的ごとの行:
//
//     key           the target's key (`mut_key`: first 16 hex of the sha256 of the ledger entry) / 的の鍵（台帳の項目の中身の sha256 の頭 16 桁）
//     file          the target's file / 的の file
//     test          the test file run / 当てた試験 file
//     expect_red    the check aimed at / 狙った検査
//     result        "red" / "not_red" / "died" / "unlanded" / "unjudged" / "not_exact" (an exact target that turned others red too)
//                   "red" ／ "not_red" ／ "died" ／ "unlanded" ／ "unjudged" ／ "not_exact"（1 対 1 を求める的で、ほかも赤くなった）
//     sliced        whether the short script settled it / 短い台本で確定したか
//     seconds       seconds for this target (from making the copy to removing it) / その的にかかった秒（写しを作ってから消すまで）
//     checks        checks that ran (up to the cut-off when stopped early) / 走った検査の数（打ち切ればそこまで）
//     rc            the child's exit code (null if not measured) / 子の終了コード（測っていなければ null）
//     broke         whether it was stopped once the aimed check appeared / 狙いの検査が出たところで打ち切ったか
//     landed        whether the target's `find` reached the implementation (stage 4) / 的の `find` が実装に届いたか（段4）
//     hit           whether the aimed check turned red (null for a target that did not land; stage 4) / 狙った検査が赤くなったか（届かなかった的は null。段4）
//     exact         whether the target asks for a one-to-one match (stage 4) / 1 対 1 の対応を求める的か（段4）
//     collateral    names of the other checks that turned red (**all of them**; a lower bound up to the cut-off), and their count
//                   collateral_n (null for a target that did not land)
//                   狙い以外に赤くなった検査の名前（**全件**。打ち切るまでに見えた下限）と、その数 collateral_n（届かなかった的は null）
//
// ## Rules / 決まり
//
//   - **Every run is kept** (`--no-record` on the TS harness stops it; the Python part read `MAYNAE_MUT_RECORD=0`): the local CI, the idle
//     check and hand runs alike / **全部の走行を残す**（TS の器は `--no-record` で止める。Python の部品は `MAYNAE_MUT_RECORD=0` を読んだ）。手元の CI・空いている時の点検・手で走らせた回のどれも
//   - The Python part did not stop the harness when a record could not be written (it only showed the failure). **The TS harness
//     (`bin/run-mutation.ts` writeRecord) does stop**: a malformed record exits 3 without writing it, and a write error is not caught
//     (2026-11-16, read when this description moved here) / Python の部品は、書けなくても器を止めなかった（書けなかったことを画面に出すだけ）。
//     **TS の器（`bin/run-mutation.ts` の writeRecord）は止まる**: 形の崩れた記録は書かずに終了値 3、書き込みの失敗は捕まえていない
//     （2026-11-16、説明をここへ移したときに読んで確かめた）
//   - Old records are deleted oldest-first beyond KEEP (so the folder does not grow) / 古い記録は KEEP 本を超えたら古い順に消す（置き場が膨らまないように）

import { lang, msg, type Lang } from "./messages.ts";

export const SCHEMA = "run-record/1";

/** How many to keep per mode (the idle-time check makes hundreds a day, so the location and cap are held per mode)
 *  mode ごとの残す本数（空いている時の点検は 1 日に数百本を作るので、置き場と上限を mode ごとに持つ） */
export const KEEP: Record<string, number> = { only_keys: 500, k: 100, narrowed: 300, full: 1000 };
export const KEEP_DEFAULT = 300;

export const REQUIRED_RUN = ["schema", "started_at", "finished_at", "seconds", "status", "head", "dirty", "mode", "since", "jobs",
  "slice", "python", "manifest", "selected", "base", "failures", "failed", "targets"] as const;
export const REQUIRED_TARGET = ["key", "file", "test", "expect_red", "result", "sliced", "seconds", "checks", "rc", "broke",
  "collateral", "collateral_n"] as const;
export const RESULTS = ["red", "not_red", "died", "unlanded", "unjudged", "not_exact"] as const;
export const STATUSES = ["done", "base_untrusted", "nothing"] as const;

type Rec = Record<string, unknown>;

// A copy of Python's repr(), only for the values that appear here (to match the harness's wording)
// Python の repr() の、ここで出てくる値の分だけの写し（文言を器と揃えるため）
function pyRepr(v: unknown): string {
  if (v === undefined || v === null) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") {
    // Python wraps in " only strings that contain ' and do not contain "
    // Python は ' を含み " を含まない文字列だけ " で囲む
    if (v.includes("'") && !v.includes('"')) return '"' + v.replace(/\\/g, "\\\\") + '"';
    return "'" + v.replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
  }
  return JSON.stringify(v);
}

// A copy of Python's str() (same as above)
// Python の str() の写し（同上）
function pyStr(v: unknown): string {
  return typeof v === "string" ? v : pyRepr(v);
}

// Python's truthiness (an empty list, 0, and "" are false)
// Python の真偽の読み（空の list・0・"" は偽）
const truthyList = (v: unknown): unknown[] => (Array.isArray(v) && v.length ? v : []);
const has = (o: Rec, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isPyInt = (v: unknown) => typeof v === "number" && Number.isInteger(v);

/** The list of places that break the shape promise (**empty means it conforms**). Wording and order are the same as the harness's `problems`
 *  形の約束に合わない所の一覧（**空なら合っている**）。文言と並びは器の `problems` と同じ */
export function problems(rec: Rec, l: Lang = lang()): string[] {
  const out: string[] = REQUIRED_RUN.filter((k) => !has(rec, k)).map((k) => msg("record.run_field_missing", { field: k }, l));
  if (rec.schema !== SCHEMA) out.push(msg("record.schema", { schema: SCHEMA, value: pyRepr(rec.schema) }, l));
  if (!(STATUSES as readonly unknown[]).includes(rec.status)) out.push(msg("record.status", { value: pyRepr(rec.status) }, l));
  // Even a broken record does not crash; it is written with the same wording as the harness (2026-10-01, review of the record part)
  // 崩れた記録でも落ちず、器と同じ文言で書く（2026-10-01、記録の部品の査読）
  let targets: unknown[] = [];
  if (rec.targets !== undefined && rec.targets !== null && !Array.isArray(rec.targets)) {
    out.push(msg("record.targets_not_list", { value: pyRepr(rec.targets) }, l));
  } else {
    targets = truthyList(rec.targets);
  }
  targets.forEach((t0, i) => {
    if (t0 === null || typeof t0 !== "object" || Array.isArray(t0)) {
      out.push(msg("record.target_not_dict", { i, value: pyRepr(t0) }, l));
      return;
    }
    const t = t0 as Rec;
    for (const k of REQUIRED_TARGET) if (!has(t, k)) out.push(msg("record.target_field_missing", { i, field: k }, l));
    if (!(RESULTS as readonly unknown[]).includes(t.result)) out.push(msg("record.target_result", { i, value: pyRepr(t.result) }, l));
    // If it is red and the child ended by a signal, it was a stopped-early run (a child killed other than by stopping early is not read as red)
    // 赤で子がシグナルで終わったなら、打ち切った回である（打ち切り以外で殺された子を赤と読まない）
    if (t.result === "red" && isPyInt(t.rc) && (t.rc as number) < 0 && t.broke !== true) {
      out.push(msg("record.target_red_no_cut", { i, rc: String(t.rc) }, l));
    }
  });
  const n = targets.length;
  if (rec.status === "done") {
    if (!isPyInt(rec.selected) || typeof rec.selected === "boolean") {
      out.push(msg("record.selected_not_int", { value: pyRepr(rec.selected) }, l));
    } else if (n !== rec.selected) {
      // The harness writes it with an f-string {…} (str), not repr
      // 器は f-string の {…}（str）で書く。repr ではない
      out.push(msg("record.selected_mismatch", { selected: pyStr(rec.selected), n }, l));
    }
  }
  return out;
}

/** The record file's name (`<UTC time>-<first 12 chars of the version>-<pid>.json`. dirty if there is no version)
 *  記録の file の名前（`<UTC の時刻>-<版の頭 12 字>-<pid>.json`。版が無ければ dirty） */
export function recordName(t0Sec: number, head: string | null | undefined, pid: number): string {
  const d = new Date(Math.floor(t0Sec) * 1000);
  const p = (x: number) => String(x).padStart(2, "0");
  const ts = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return `${ts}-${(head || "dirty").slice(0, 12)}-${pid}.json`;
}

/** The names to delete when deleting oldest first to trim down to keep (names start with the time, so name order is oldest-first)
 *  古い順に消して keep 本に揃えるとき、消す名前（名前が時刻で始まるので、名前の順が古い順） */
export function pruneList(names: string[], keep = KEEP_DEFAULT): string[] {
  const fs = names.filter((f) => f.endsWith(".json")).sort();
  return fs.slice(0, Math.max(0, fs.length - keep));
}

/** How many to keep for a mode / mode の残す本数 */
export function keepFor(mode: string | null | undefined): number {
  // Do not pick up inherited names (toString etc.) (ratchetreview's review)
  // 継いだ名前（toString など）を拾わない（ratchetreview の査読）
  return mode && Object.hasOwn(KEEP, mode) ? KEEP[mode] : KEEP_DEFAULT;
}
