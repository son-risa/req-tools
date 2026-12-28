// A part that translates ratchet test output (✓／✗ lines and the summary line) into the generic runner JSONL (generic runner stage 2, 2026-10-02).
// ratchet の試験の出力（✓／✗ の行と集計の行）を、汎用の走らせ役の JSONL に訳す部品（汎用の走らせ役 段2、2026-10-02）。
//
// The reading is the same as the current Python harness (`parse_check_line` and `red_for` in `plugins/vicara/tests/test_mutations.py`):
// 読み方は今の Python の器（`plugins/vicara/tests/test_mutations.py` の `parse_check_line`・`red_for`）と同じ:
//   A check line is "✓ [category] name" or "✗ [category] name". **What follows a tab is not part of the name** (`check(..., note=)` puts it there).
//   検査の行は「✓ [区分] 名前」か「✗ [区分] 名前」。**タブの後ろは名前に入れない**（`check(..., note=)` が置く）。
//   A declared test (TST) is judged by the check lines whose name contains "part of the target name" (substring match). If even one is ✗ it is fail; if all are ✓ it is pass.
//   宣言の検査（TST）は、名前に「狙う名前の一部」を含む検査の行で判じる（部分一致）。1 つでも ✗ なら fail、すべて ✓ なら pass。
//   If no line matches, nothing is emitted (→ the verdict is unjudged. The current harness reads it as not_red. In the stage 4 comparison the new side is taken as correct).
//   当たる行が無ければ出さない（→ 判定は unjudged。今の器は not_red と読む。段4 の比べでは新しい側を正とする）。
// The completion marker is the final summary line (contract tests "N 件 (breakdown) / 失敗 M", handoff and eval arms "N 件 / 失敗 M", preregistration matching "照合の試験: N 通過 / M 失敗").
// 完走の印は、最後の集計の行（契約試験「N 件 (内訳) / 失敗 M」、便・評価の腕「N 件 / 失敗 M」、事前登録の照合「照合の試験: N 通過 / M 失敗」）。
// If absent, the "ran to completion" line is not emitted. (The matching-test shape was found when it came out as died in the old-vs-new comparison on the night of 10-02)
// 無ければ「走り切った」の行を出さない。（照合の試験の形は 10-02 夜の新旧の比べで died になって見つかった）

export const CHECK_LINE = /^\s*([✓✗])\s*\[[^\]]*\]\s*(.*)$/;
export const SUMMARY_LINE = /^\s*(\d+) 件(?: \(.*\))? \/ 失敗 (\d+)\s*$/;
/** Summary line of the preregistration matching test (pass and fail counts; the total is their sum) / 事前登録の照合の試験の集計の行（通過と失敗の数。件数は足す） */
export const SUMMARY_PASSFAIL = /^\s*照合の試験: (\d+) 通過 \/ (\d+) 失敗\s*$/;

export interface Parsed {
  /** Check name → green or not (if the same name appears twice, the later line is used) / 検査の名前 → 緑か（同じ名前が 2 回出たら、後の行を使う） */
  checks: Map<string, boolean>;
  /** The summary line (if absent, the run did not complete) / 集計の行（無ければ走り切っていない） */
  summary?: { count: number; failed: number };
}

/** Parse check lines and the summary line. / 検査の行と集計の行を読む */
export function parse(text: string): Parsed {
  const checks = new Map<string, boolean>();
  let summary: Parsed["summary"];
  for (const line of text.split("\n")) {
    const m = CHECK_LINE.exec(line);
    if (m) {
      checks.set(m[2].split("\t")[0].trim(), m[1] === "✓");
      continue;
    }
    const s = SUMMARY_LINE.exec(line);
    if (s) summary = { count: Number(s[1]), failed: Number(s[2]) };
    const pf = SUMMARY_PASSFAIL.exec(line);
    if (pf) summary = { count: Number(pf[1]) + Number(pf[2]), failed: Number(pf[2]) };
  }
  return { checks, summary };
}

/** Translate into JSONL for the declared tests of one runner. / 宣言の検査ごとの JSONL に訳す
 *  `tests` is TST id → { name: part of the target name, runner }. Only this runner's tests are translated
 *  `tests` は TST の id → { name: 狙う名前の一部, runner }。この走らせ役の検査だけを訳す */
export function toJsonl(text: string, tests: Record<string, { name: string; runner: string }>, runner: string): string {
  return translate(text, tests, runner).jsonl;
}

/** Translate the same way as toJsonl, and also return the number of check lines in the output (including checks not in the declaration). The run record's checks is this number, as in the current harness
 *  toJsonl と同じに訳し、出力に出た検査の行の数（宣言に無い検査も含む）も返す。走行の記録の checks は今の器と同じくこの数 */
export function translate(text: string, tests: Record<string, { name: string; runner: string }>, runner: string): { jsonl: string; lines: number } {
  const { checks, summary } = parse(text);
  const out: string[] = [];
  let n = 0;
  for (const [id, t] of Object.entries(tests)) {
    if (id.startsWith("_") || t.runner !== runner) continue;
    const hits = [...checks.entries()].filter(([name]) => name.includes(t.name));
    if (hits.length === 0) continue;
    out.push(JSON.stringify({ test: id, result: hits.some(([, ok]) => !ok) ? "fail" : "pass" }));
    n++;
  }
  if (summary) out.push(JSON.stringify({ done: true, count: n }));
  return { jsonl: out.join("\n") + (out.length ? "\n" : ""), lines: checks.size };
}
