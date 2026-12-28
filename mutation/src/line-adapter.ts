// A part that translates tests reporting results by lines (node's tap, home-made tests with ✓／✗ marks) into the generic runner JSONL (stage 4 part 3, 2026-10-03).
// 行で結果を出す試験（node の tap、✓／✗ の印の自作の試験）を、汎用の走らせ役の JSONL に訳す部品（段4 その3、2026-10-03）。
//
// Built to read the 2 kinds in amate's runner table (runners.json, 47 rows). Instead of making amate rewrite its table, the harness side reads it.
// amate の走らせ役の表（runners.json、47 行）の 2 つの形を読むために作った。amate の表を書き換えさせず、器の側で読む。
//   tap   : check lines "ok N - name" / "not ok N - name" (indented = nested). The completion marker is the final "# tests N" and "# fail N" lines
//   tap   : 検査の行「ok N - 名前」「not ok N - 名前」（字下げあり＝入れ子）。完走の印は最後の「# tests N」と「# fail N」の行
//   marks : check lines "✓ name" / "✗ name" (0 to 2 leading spaces). The completion marker is the "  判定: " line (2 leading spaces).
//   marks : 検査の行「✓ 名前」「✗ 名前」（行頭の空白 0〜2 個）。完走の印は「  判定: 」の行（行頭の空白 2 個）。
//           On a passing run it prints a count, "判定: N 本すべて期待どおり", so if it does not match the number of mark lines, do not read it as run to completion.
//           合格の回は「判定: N 本すべて期待どおり」と数が出るので、印の行の数と合わなければ走り切ったと読まない。
//           On a failing run no count is printed (amate's answer, 10-03). If the verdict line is present, read it as run to completion (the same strength as the contract tests' summary line)
//           不合格の回は数が出ない（amate の答え、10-03）。判定の行が在れば走り切ったと読む（契約試験の集計の行と同じ強さ）
// A declared test (TST) is judged by the check lines that **contain** its name (if even one is fail, fail. The same substring match as the contract-test translation).
// 宣言の検査（TST）は、名前を**含む**検査の行で判じる（1 つでも fail なら fail。契約試験の訳し方と同じ部分一致）。
//   The name in amate's test ledger is a string "present verbatim in the test file", and some are only the head of the test's name
//   amate の検査の台帳の name は「試験 file に文字のまま在る」文字列で、試験の名前の頭の部分だけのものがある
//   (3 of mail-broker's 6. At first it judged by "exactly equal", and on a real run 3 came out unjudged. 2026-10-03)
//   （mail-broker の 6 本中 3 本。最初は「ちょうど同じ」で判じて、本物の走りで 3 本が unjudged になった。2026-10-03）
// A declared test without a name is judged by all of that runner's check lines (if even one is fail, fail).
// 名前を持たない宣言の検査は、その走らせ役の検査の行の全部で判じる（1 つでも fail なら fail）。

export type LineKind = "tap" | "marks";

const DEFAULTS: Record<LineKind, { check: string; done: string }> = {
  tap: { check: "^ *(ok|not ok) \\d+ - ", done: "^# fail \\d+$" },
  marks: { check: "^ {0,2}[✓✗] ", done: "^  判定: " },
};
const TAP_TESTS = /^# tests (\d+)$/;
const MARKS_ALL = /^  判定: (\d+) 本すべて期待どおり/;

/** absent: "pass" reads a declared test as pass when, on a run that completed, not a single line contains its name (otherwise nothing is emitted = not judged).
 *  absent: "pass" は、走り切った回に名前を含む行が 1 つも無い宣言の検査を pass と読む（無ければ出さない＝判定しない）。
 *  In amate's myqm-ops tests, 92 ledger names are sentences that appear only on ✗ lines, so the names do not appear on a passing run (amate's answer, 2026-10-03).
 *  amate の myqm-ops の試験は、帳簿の name が ✗ の行にしか出ない文のものが 92 本あり、合格の回には名前が出ない（amate の答え、2026-10-03）。
 *  Misspelled names are caught by amate's gate (the name is present in the body of the test file). Whether there is a path that reaches the ✗ branch was not checked (that hollow shows up as not_red under mutation)
 *  name の綴りの誤りは amate の門（name が試験の file の本文に在る）が捕まえる。✗ の枝に届く道があるかは見ていない（その空洞は変異が not_red で見せる） */
//   **Limit**: a check whose name appears only on ✓ lines (a test that prints different sentences on pass and fail) has no name on the ✗ line even on a run that caught the mutation, so it becomes pass,
//   **限界**: 名前が ✓ の行にだけ出る文の検査（合格と不合格で別の文を出す試験）は、変異を捕まえた回も ✗ の行に名前が無く pass になり、
//   and it looks like not_red (hollow). It errs toward showing more hollows, and never silently misses (stage 4 part 4 review)
//   not_red（空洞）に見える。空洞が多めに出る向きで、黙って見逃しはしない（段4 その4 の査読）
export interface LineOptions { check_line?: string; done_line?: string; absent?: "pass" }

/** Parse check lines and the end marker. / 検査の行と完走の印を読む */
export function parseLines(text: string, kind: LineKind, opt: LineOptions = {}): { checks: Map<string, boolean>; done: boolean } {
  const check = new RegExp(opt.check_line ?? DEFAULTS[kind].check);
  const doneRe = new RegExp(opt.done_line ?? DEFAULTS[kind].done);
  const checks = new Map<string, boolean>();
  let sawDone = false, tapTests: number | undefined, marksAll: number | undefined, lines = 0;
  for (const line of text.split("\n")) {
    const m = check.exec(line);
    if (m) {
      lines++;
      const rest = line.slice(m.index + m[0].length);
      if (kind === "tap") {
        //   "# SKIP" and "# TODO" directives are not part of the name. A skip is not counted as pass (not emitted)
        //   「# SKIP」「# TODO」の指示は名前に入れない。skip は pass と数えない（出さない）
        //   A "#" in the name is escaped as "\#", so it never follows the blank this pattern needs (read before the escapes are undone) /
        //   名前の中の「#」は「\#」と逃がしてあり、この形が求める直前の空白に当たらない（逃がしを戻す前に読む）
        const directive = /\s+#\s*(SKIP|TODO)\b/i.exec(rest);
        if (directive) continue;
        //   node's tap escapes "\" as "\\" and "#" as "\#" (and line breaks as "\n") in a name; undo it so the name matches the test's own
        //   (2026-12-11: three branch-guard names holding "\" were read as not run in the maynae ledger) /
        //   node の tap は名前の「\」を「\\」、「#」を「\#」（改行を「\n」）と逃がす。元に戻し、試験の名前そのものと合わせる
        //   （2026-12-11: maynae の台帳で「\」を含む branch-guard の名前 3 本が、走らなかったと読まれた）
        const name = rest.trim().replace(/\\(.)/g, (_, c: string) => (c === "n" ? "\n" : c === "t" ? "\t" : c));
        checks.set(name, !/not ok/.test(m[0]));
      } else {
        checks.set(rest.trim(), m[0].includes("✓"));
      }
      continue;
    }
    if (doneRe.test(line)) sawDone = true;
    const t = TAP_TESTS.exec(line);
    if (t) tapTests = Number(t[1]);
    const a = MARKS_ALL.exec(line);
    if (a) marksAll = Number(a[1]);
  }
  let done = sawDone;
  if (kind === "tap" && tapTests === undefined) done = false;
  if (kind === "marks" && marksAll !== undefined && marksAll !== lines) done = false;
  return { checks, done };
}

/** Translate into JSONL for one runner's declared tests (returns the same way as contract-adapter's translate). / 宣言の検査ごとの JSONL に訳す（contract-adapter の translate と同じ返し方） */
export function translateLines(text: string, kind: LineKind, opt: LineOptions,
  tests: Record<string, { name?: string; runner: string }>, runner: string): { jsonl: string; lines: number; unknownFails: string[] } {
  const { checks, done } = parseLines(text, kind, opt);
  const out: string[] = [];
  let n = 0;
  for (const [id, t] of Object.entries(tests)) {
    if (id.startsWith("_") || t.runner !== runner) continue;
    const hits = t.name ? [...checks.entries()].filter(([name]) => name.includes(t.name!)).map(([, ok]) => ok) : [...checks.values()];
    if (hits.length === 0) {
      if (opt.absent === "pass" && done && t.name) { out.push(JSON.stringify({ test: id, result: "pass" })); n++; }
      continue;
    }
    out.push(JSON.stringify({ test: id, result: hits.some((ok) => !ok) ? "fail" : "pass" }));
    n++;
  }
  if (done) out.push(JSON.stringify({ done: true, count: n }));
  //   Failed lines that match no declared test's name (e.g. `not ok 1 - test/x.test.ts`, which failed because the file could not be loaded).
  //   宣言のどの検査の名前にも当たらない落ちた行（例: file を読み込めずに落ちた `not ok 1 - test/x.test.ts`）。
  //   Not used for verdicts, but the count is returned so the baseline summary does not look green (10-04, noticed in amate-dev's real run).
  //   判定には使わないが、土台の要約が緑に見えないように数を返す（10-04、amate-dev の実走の気づき）。
  //   For a runner that has a test with no name (one whole file is one test), all lines go into that test, so they are not counted
  //   名前の無い検査（file 1 本が丸ごと 1 つ）が在る走らせ役では、行は全部その検査に入るので数えない
  const mine = Object.entries(tests).filter(([id, t]) => !id.startsWith("_") && t.runner === runner);
  const unknownFails = mine.some(([, t]) => !t.name) ? []
    : [...checks.entries()].filter(([name, ok]) => !ok && !mine.some(([, t]) => name.includes(t.name!))).map(([name]) => name);
  return { jsonl: out.join("\n") + (out.length ? "\n" : ""), lines: checks.size, unknownFails };
}
