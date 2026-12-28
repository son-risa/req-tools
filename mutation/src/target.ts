// Declarations a target repo gives to the generic runner (the mutation testing harness), and how runner output is read (stage 1, 2026-10-02).
// 汎用の走らせ役（変異試験の器）の、対象の宣言の形と、走らせ役の出力の読み方（段1、2026-10-02）。
//
// The harness (here) holds only kinds and rules; the concrete requirements, promises, checks and mutations live in the target repo's ledger (default `.ratchet/`).
// 器（ここ）は種類と規則だけを持ち、具体の要件・約束・検査・変異は対象の repo の台帳（既定は `.ratchet/`）に置く。
// The ledger's location can be replaced by a declaration (for example `ops/ledger/`).
// 台帳の置き場は宣言で差し替えられる（例: `ops/ledger/`）。
import { existsSync } from "node:fs";
import { join } from "node:path";
import { PROBES } from "./requires.ts";
import { msg } from "./messages.ts";
import { cardProblems } from "./promises.ts";
import { isEquivalent, mutKey } from "./ledger.ts";

/** The ledger's default location. The trademark of the name is undecided, so inside the harness it is written only here, in one place / The one place the folder name lives.
 *  **Not `.ratchet/`**: `.ratchet/` is where fixit-guard's personal declaration (`track.md`) lives, and it is excluded by .gitignore (by design, only the person who put it there is bound).
 *  With the same name, the repo's ledger would not get into commits (seen on 2026-10-02 with a fresh clone)
 *  台帳の既定の置き場。名前の商標が未決なので、器の中ではここ 1 か所だけに書く
 *  **`.ratchet/` ではない**: `.ratchet/` は fixit-guard の個人の宣言（`track.md`）の置き場で、.gitignore で除かれている（置いた人だけが縛られる設計）。
 *  同じ名前にすると repo の台帳が commit に入らない（2026-10-02 に新しい clone で見つけた） */
export const LEDGER_DIR_DEFAULT = ".ratchet-ledger";

/** The ledger's new name. Read first; the old name is read only when the new one is absent. `.vicara/ledger` since 2026-12-10 (the 12-09
 *  placement: each repo keeps its ledger there); before that `.maynae-ledger` (the 2026-10-26 rename, which no clone took up)
 *  台帳の新しい名前。先に読み、無いときだけ古い名前を読む。2026-12-10 から `.vicara/ledger`（12-09 の置き場の決め: どの repo も台帳をここに置く）。
 *  その前は `.maynae-ledger`（2026-10-26 の改名。使った clone は無かった） */
export const LEDGER_DIR_NEXT = ".vicara/ledger";

/** The ledger's location in `repo` when no declaration gives one. Throws when both names exist (do not silently pick one)
 *  宣言の無いときの `repo` の台帳の置き場。両方あれば投げる（どちらを読むかを黙って決めない） */
export function ledgerDirIn(repo: string): string {
  const next = existsSync(join(repo, LEDGER_DIR_NEXT));
  if (next && existsSync(join(repo, LEDGER_DIR_DEFAULT))) {
    throw new Error(`${LEDGER_DIR_NEXT} and ${LEDGER_DIR_DEFAULT} both exist / 両方ある: ${repo}`);
  }
  return next ? LEDGER_DIR_NEXT : LEDGER_DIR_DEFAULT;
}

/** Result of one test line in the runner's output. `died` means it did not run to completion (always kept apart from red)
 *  走らせ役の出力の 1 行の結果。`died` は走り切らなかった（赤と必ず分ける） */
export const TEST_RESULTS = ["pass", "fail", "died", "skip"] as const;
export type TestResult = (typeof TEST_RESULTS)[number];

export const ID = {
  requirement: /^REQ-\d+$/,
  promise: /^PRM-\d+$/,
  test: /^TST-\d+$/,
};

type Rec = Record<string, unknown>;

export interface Runner {
  /** command as argv ／ 走らせる命令（引数の並び） */
  cmd: string[];
  /** timeout in seconds ／ 時間の上限（秒） */
  timeout_s: number;
  /** The form of the output. `jsonl` is the form below. Other forms go through a translating part (`ratchet-contract`: the ✓/✗ lines of ratchet's contract tests.
   *  `tap`, `marks`: tests that report results as lines. line-adapter.ts. The 2 forms in amate's table, stage 4 part 3)
   *  出力の形。`jsonl` は下の形。ほかの形は訳す部品を通す（`ratchet-contract`: ratchet の契約試験の ✓／✗ の行。
   *  `tap`・`marks`: 行で結果を出す試験。line-adapter.ts。amate の表の 2 つの形、段4 その3） */
  output: "jsonl" | "ratchet-contract" | "tap" | "marks";
  /** Where to run (a path from the repo root; the root if absent). amate's table has rows that run under plugins (stage 4 part 3)
   *  走らせる場所（repo の根からの道。無ければ根）。amate の表は plugins の下で走る行を持つ（段4 その3） */
  cwd?: string;
  /** Regular expressions for the check lines and the completion mark of tap and marks (the per-form default if absent)
   *  tap・marks の検査の行と完走の印の正規表現（無ければ形ごとの既定） */
  check_line?: string;
  done_line?: string;
  /** "pass": in a run that ran to completion, read a check with no line containing its name as pass (tap and marks only. line-adapter.ts)
   *  "pass": 走り切った回に名前を含む行が無い検査を pass と読む（tap・marks だけ。line-adapter.ts） */
  absent?: "pass";
  /** extra environment. `${TMP}` is expanded to the per-run temp dir (the core expands it in stage 3. A finding from AMATE's review on 10-01)
   *  足す環境変数。`${TMP}` は走行ごとの一時の置き場に展開する（段3 で芯が展開する。10-01 の AMATE の査読の所見） */
  env?: Record<string, string>;
  /** names to remove from the environment ／ 外す環境変数 */
  unset_env?: string[];
  /** Run only the sections a target needs (stage 6 B, 2026-10-05): `cmd` writes a short script inside the copy (`{{name}}` is the
   *  target check's name), `run` runs it instead of `cmd`. `skip_files`: mutations of these files never use the short script
   *  狙いに要る節だけを走らせる（段6 B、2026-10-05）: `cmd` が写しの中に短い台本を書き（`{{name}}` は狙いの検査の名前）、
   *  `run` が `cmd` の代わりにそれを走らせる。`skip_files`: この file への変異は短い台本を使わない。
   *  `files`: the files the short script writes; removed before the whole run when the short script was not red (P3)
   *  `files`: 短い台本が書く file。短い台本で赤くなく丸ごとで当て直す前に消す（P3）
   *  `pristine` (2026-11-14): files that themselves make and run the short script (the contract runner). A mutation of one of them still
   *  uses the short script, but the script is made and run by an unmutated copy beside it (`_pristine_<name>` in the same folder), so the
   *  broken file cannot misprint the target as failed; the tests that import the file still see the mutation
   *  `pristine`（2026-11-14）: 短い台本を自分で作り走らせる file（契約試験の束ね役）。その file への変異も短い台本を使うが、台本を作り
   *  走らせるのは隣に置いた壊していない写し（同じ folder の `_pristine_<名前>`）にする。壊した file が狙いを誤って ✗ と刷れない。
   *  その file を import する試験には変異が届く
   *  `base_out` (2026-11-14): a path inside the copy where the baseline's raw output is put before the short script is made (runner.ts putBase)
   *  `base_out`（2026-11-14）: 台本を作る前に、土台の生の出力を置く写しの中の道（runner.ts の putBase） */
  slice?: { cmd: string[]; run: string[]; wide_cmd?: string[]; skip_files?: string[]; files?: string[]; pristine?: string[]; base_out?: string };
}

export interface Target {
  name: string;
  /** The ledger's location (a path from the repo root). LEDGER_DIR_DEFAULT if absent
   *  台帳の置き場（repo の根からの道）。無ければ LEDGER_DIR_DEFAULT */
  ledger_dir?: string;
  /** Upstream (only for fork targets). If absent, the patch stage does not run
   *  上流（fork の対象だけ）。無ければ、パッチの段は動かない */
  upstream?: { repo: string; base: string };
  /** Dirs (paths from the repo root) that are not copied; instead a path (symlink) pointing from inside the copy to the original location is created. The copy does not copy node_modules,
   *  so these are linked for tests that use dependency parts (amate's node tests). Mutations are not applied outside the copy, so the linked targets do not change (stage 4 part 3)
   *  写さずに、写しの中から元の場所を指す道（symlink）を張る dir（repo の根からの道）。写しは node_modules を写さないので、
   *  依存の部品を使う試験（amate の node の試験）のために張る。変異は写しの外に当てないので、張った先は変わらない（段4 その3） */
  link_dirs?: string[];
  /** The target repo's own narrowing by the diff (P1, 2026-10-05). `cmd` runs at the repo root with `{{ref}}` (the base version) and
   *  `{{out}}` (a file) filled, and writes the keys of the related targets to `{{out}}`, one per line. Used by `run-mutation --changed`
   *  対象の repo 自身の差分の絞り（P1、2026-10-05）。`cmd` は repo の根で、`{{ref}}`（比べる版）と `{{out}}`（file）を埋めて走り、
   *  関係する的の鍵を 1 行 1 つ `{{out}}` に書く。`run-mutation --changed` が使う */
  narrow?: { cmd: string[] };
}

/** Problems in the declarations, returned as sentences (empty when valid).
 *  宣言の食い違いを、文で返す（空なら正しい） */
//   A path inside the repo: a non-empty relative string with no `..` (slice.pristine, slice.base_out)
//   repo の中の道: 空でない相対の文字列で `..` を含まない（slice.pristine・slice.base_out）
const inRepo = (x: unknown): boolean => typeof x === "string" && x !== "" && !x.startsWith("/") && !x.split("/").includes("..");

export function problems(decl: { target?: Rec; runners?: Rec; tests?: Rec; mutations?: unknown; promises?: Rec }): string[] {
  const out: string[] = [];
  const t = decl.target ?? {};
  if (typeof t.name !== "string" || !t.name) out.push(msg("decl.target_name_missing"));
  if (t.ledger_dir !== undefined && (typeof t.ledger_dir !== "string" || !t.ledger_dir || t.ledger_dir.startsWith("/")
      || t.ledger_dir.split("/").includes("..")))
    out.push(msg("decl.ledger_dir_path"));
  if (t.link_dirs !== undefined && (!Array.isArray(t.link_dirs) || !t.link_dirs.every((x) => typeof x === "string" && x
      && !x.startsWith("/") && !x.split("/").includes(".."))))
    out.push(msg("decl.link_dirs_paths"));
  if (t.narrow !== undefined) {
    const n = t.narrow as Rec;
    const cmd = n && typeof n === "object" ? n.cmd : undefined;
    if (!Array.isArray(cmd) || !cmd.length || !cmd.every((x) => typeof x === "string")
        || !cmd.some((x) => x.includes("{{ref}}")) || !cmd.some((x) => x.includes("{{out}}")))
      out.push(msg("decl.narrow"));
  }
  const runners = decl.runners ?? {};
  for (const [id, r0] of Object.entries(runners)) {
    if (id.startsWith("_")) continue;
    const r = r0 as Rec;
    if (!Array.isArray(r.cmd) || r.cmd.length === 0 || !r.cmd.every((x) => typeof x === "string")) out.push(msg("decl.runner_cmd", { id }));
    if (typeof r.timeout_s !== "number" || !(r.timeout_s > 0)) out.push(msg("decl.runner_timeout", { id }));
    if (!["jsonl", "ratchet-contract", "tap", "marks"].includes(r.output as string)) out.push(msg("decl.runner_output", { id }));
    if (r.cwd !== undefined && (typeof r.cwd !== "string" || !r.cwd || r.cwd.startsWith("/") || r.cwd.split("/").includes("..")))
      out.push(msg("decl.runner_cwd", { id }));
    if (r.setup !== undefined && (!Array.isArray(r.setup) || !r.setup.every((s) => {
      const x = s as Rec;
      return Array.isArray(x.command) && x.command.length > 0 && x.command.every((c) => typeof c === "string")
        && (x.inputs === undefined || (Array.isArray(x.inputs) && x.inputs.every((i) => typeof i === "string" && i && !i.startsWith("/") && !i.split("/").includes(".."))));
    }))) out.push(msg("decl.runner_setup", { id }));
    if (r.requires !== undefined) {
      if (!Array.isArray(r.requires) || !r.requires.every((x) => typeof x === "string")) out.push(msg("decl.runner_requires", { id }));
      else for (const n of r.requires as string[]) if (!(n in PROBES)) out.push(msg("decl.runner_requires_unknown", { id, req: n }));
    }
    if (r.absent !== undefined && (r.absent !== "pass" || (r.output !== "tap" && r.output !== "marks")))
      out.push(msg("decl.runner_absent", { id }));
    for (const k of ["check_line", "done_line"]) {
      if (r[k] === undefined) continue;
      if (r.output !== "tap" && r.output !== "marks") { out.push(msg("decl.runner_line_kind", { id, field: k })); continue; }
      try { new RegExp(r[k] as string); } catch { out.push(msg("decl.runner_line_regex", { id, field: k })); }
    }
    if (r.env !== undefined && (typeof r.env !== "object" || r.env === null || Array.isArray(r.env)
        || !Object.values(r.env as Rec).every((v) => typeof v === "string"))) out.push(msg("decl.runner_env", { id }));
    if (r.unset_env !== undefined && (!Array.isArray(r.unset_env) || !r.unset_env.every((x) => typeof x === "string")))
      out.push(msg("decl.runner_unset_env", { id }));
    const strs = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string");
    if (r.slice !== undefined) {
      const sl = r.slice as Rec;
      if (typeof sl !== "object" || sl === null || !strs(sl.cmd) || !strs(sl.run) || (sl.wide_cmd !== undefined && !strs(sl.wide_cmd))
          || (sl.skip_files !== undefined && !(Array.isArray(sl.skip_files) && (sl.skip_files as unknown[]).every((x) => typeof x === "string")))
          || (sl.files !== undefined && !(Array.isArray(sl.files) && (sl.files as unknown[]).every((x) => typeof x === "string")))
          || (sl.pristine !== undefined && !(Array.isArray(sl.pristine) && (sl.pristine as unknown[]).every(inRepo)))
          || (sl.base_out !== undefined && !inRepo(sl.base_out)))
        out.push(msg("decl.runner_slice", { id }));
      else for (const field of ["cmd", "wide_cmd"]) {
        //   wide_cmd (the second try, runner.ts sliceOk) follows the same rule as cmd ／ wide_cmd（2 段め。runner.ts の sliceOk）も cmd と同じ決まり
        if (sl[field] !== undefined && !(sl[field] as string[]).some((x) => x.includes("{{name}}"))) out.push(msg("decl.runner_slice_name", { id, field }));
      }
    }
  }
  const promises = decl.promises ?? {};
  //   A ledger that declares `"_schema": 2` gets the promise card rules (G1, 2026-10-08, src/promises.ts); older ledgers keep the id rule only
  //   `"_schema": 2` を宣言した台帳には約束カードの決まりを当てる（G1、2026-10-08、src/promises.ts）。古い台帳は id の決まりだけ
  if ((promises as Rec)._schema === 2) out.push(...cardProblems(promises as Rec));
  else for (const id of Object.keys(promises)) if (!id.startsWith("_") && !ID.promise.test(id)) out.push(msg("decl.promise_id", { id }));
  const tests = decl.tests ?? {};
  for (const [id, x0] of Object.entries(tests)) {
    if (id.startsWith("_")) continue;
    const x = x0 as Rec;
    if (!ID.test.test(id)) out.push(msg("decl.test_id", { id }));
    //   A check without a runner is not used for judging mutations (not counted). In amate's ledger, a runner is "needed only for checks whose red a mutation counts",
    //   and a check without a name is a mark on a file that holds promises (50 of 338. amate's answer, 2026-10-03). If present, it must be in runners
    //   runner の無い検査は、変異の判定に使わない（数えない）。amate の台帳では runner は「変異が赤を数える検査にだけ要る」で、
    //   name の無い検査は約束を持つ file の印（338 本中 50 本。amate の答え、2026-10-03）。在るなら runners に在ること
    if (x.runner !== undefined && (typeof x.runner !== "string" || !(x.runner in runners))) out.push(msg("decl.test_runner_unknown", { id }));
    if (!x.name && !x.script) out.push(msg("decl.test_name_or_script", { id }));
    for (const p of (Array.isArray(x.promises) ? x.promises : []) as unknown[])
      if (typeof p !== "string" || !(p in promises)) out.push(msg("decl.test_promise_unknown", { id, promise: String(p) }));
  }
  const muts = Array.isArray(decl.mutations) ? (decl.mutations as Rec[]) : [];
  muts.forEach((m, i) => {
    for (const k of ["file", "find", "why", "by"]) if (typeof m[k] !== "string" || !m[k]) out.push(msg("decl.mutation_field_missing", { i, field: k }));
    //   replace may be empty (a mutation that deletes a line. A form present among ratchet's targets. Found in stage 2 by checking ratchet's own declarations)
    //   replace は空でもよい（行を消す変異。ratchet の的に在る形。段2 で ratchet 自身の宣言を確かめて分かった）
    if (typeof m.replace !== "string") out.push(msg("decl.mutation_replace", { i }));
    if (m.find === m.replace) out.push(msg("decl.mutation_noop", { i }));
    //   One small change (G2-4's sibling G2-5, D-10): a mutation changes one run of at most WIDE_LINES lines, or says why it must be wider (`wide`).
    //   A mutation that breaks two places can turn two checks red for reasons that cannot be told apart (a coarse mutation, not an overlap)
    //   1 か所の小さな変化（G2-5、D-10）: 変異が変えるのは連続した 1 か所で WIDE_LINES 行以内。広いなら理由（`wide`）を書く。
    //   2 か所を壊す変異は、2 つの検査を見分けられない理由で赤くする（重なりでなく、壊し方が粗い）
    //   Only on a ledger whose promises declare `"_schema": 2`, as the card rules (G2-5 review: amate's ledger has no `wide` and its runs would stop)
    //   約束が `"_schema": 2` を宣言した台帳だけに当てる。カードの決まりと同じ分け方（G2-5 の査読: amate の台帳には `wide` が無く、走らせ役が止まる）
    if ((promises as Rec)._schema === 2 && typeof m.find === "string" && typeof m.replace === "string" && changedLines(m.find, m.replace) > WIDE_LINES
      && !(typeof m.wide === "string" && m.wide.trim() !== "")) out.push(msg("decl.mutation_wide", { i, n: changedLines(m.find, m.replace), max: WIDE_LINES }));
    const er = m.expect_red;
    if (!Array.isArray(er) || er.length === 0) out.push(msg("decl.mutation_expect_red", { i }));
    else for (const e of er) {
      if (typeof e !== "string" || !(e in tests)) out.push(msg("decl.mutation_expect_unknown", { i, test: String(e) }));
      else if ((tests[e] as Rec).runner === undefined) out.push(msg("decl.mutation_expect_no_runner", { i, test: e }));
    }
    if (m.promise !== undefined && (typeof m.promise !== "string" || !(m.promise in promises)))
      out.push(msg("decl.mutation_promise_unknown", { i, promise: String(m.promise) }));
    //   equivalent holds the reason, so a bare true (CardDemo's first form) is named (G3-3) ／ equivalent には理由を書く。true だけ（CardDemo の初めの形）は名指す
    if ("equivalent" in m && !isEquivalent(m)) out.push(msg("decl.mutation_equivalent", { i }));
  });
  //   Two targets with the same key are mixed into one in the run records (G3-1 review, 2026-10-10). A key is the target's own `key`, or one made
  //   from its contents as loadLedger does. Only on a `"_schema": 2` ledger, as the card rules (amate's ledger is translated elsewhere)
  //   鍵が同じ的が 2 本あると、走行の記録で 1 本に混ざる（G3-1 の査読、2026-10-10）。鍵は的の `key`、無ければ loadLedger と同じく中身から作る。
  //   `"_schema": 2` の台帳だけに当てる。カードの決まりと同じ分け方（amate の台帳は別の口で訳す）
  if ((promises as Rec)._schema === 2) {
    const seen = new Map<string, number>();
    muts.forEach((m, i) => {
      const k = typeof m.key === "string" && m.key ? m.key : mutKey(m as never);
      const j = seen.get(k);
      if (j === undefined) seen.set(k, i);
      else out.push(msg("decl.mutation_key_dup", { i, j }));
    });
  }
  return out;
}

/** The widest change a mutation may make without a reason ／ 理由なしに変異が変えてよい行数の上限 */
export const WIDE_LINES = 2;

/** Lines a mutation changes: the lines left after the common head and tail of find and replace (one run, by construction)
 *  変異が変える行数: find と replace の共通の頭と尻を除いて残る行（作りから、連続した 1 か所として数える） */
export function changedLines(find: string, replace: string): number {
  const a = find.split("\n"), b = replace.split("\n");
  let head = 0;
  while (head < Math.min(a.length, b.length) && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < Math.min(a.length, b.length) - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return Math.max(a.length, b.length) - head - tail;
}

export interface RunOutput {
  results: Record<string, TestResult>;
  /** Whether there is a `{"done": true, "count": N}` line at the end and N matched the number of checks (excluding duplicates). If absent or not matching, it did not run to completion
   *  最後に `{"done": true, "count": N}` の行があり、N が検査の数（重なりを除く）と合ったか。無い・合わないなら走り切らなかった */
  done: boolean;
  /** unreadable lines (lines of a different form, unknown results) ／ 読めなかった行（形の違う行・知らない結果） */
  bad: string[];
}

/** Read runner JSONL output: one `{"test","result"}` per check, then `{"done": true, "count": N}`.
 *  **Output promise**: `count` is required and is **the number of checks (if the same check has 2 lines, count it as 1; use the result of the later line)**.
 *  A "ran to completion" without `count` is not read as having run to completion (to tell apart runners that print only done partway. ratchetreview's review)
 *  走らせ役の JSONL の出力を読む
 *  **出力の約束**: `count` は必須で、**検査の数（同じ検査の行が 2 つあれば 1 と数える。後の行の結果を使う）**。
 *  `count` の無い「走り切った」は、走り切ったと読まない（途中で done だけ出す走らせ役を見分けるため。ratchetreview の査読） */
export function readOutput(text: string): RunOutput {
  const results: Record<string, TestResult> = {};
  const bad: string[] = [];
  let done = false;
  let count: number | undefined;
  for (const line of text.split("\n")) {
    const s = line.trim();
    if (!s) continue;
    let o: Rec;
    try {
      o = JSON.parse(s);
    } catch {
      bad.push(s.slice(0, 80));
      continue;
    }
    if (o.done === true) {
      done = true;
      count = typeof o.count === "number" ? o.count : undefined;
      continue;
    }
    if (typeof o.test !== "string" || !TEST_RESULTS.includes(o.result as TestResult)) {
      bad.push(s.slice(0, 80));
      continue;
    }
    results[o.test] = o.result as TestResult;
  }
  //   A "ran to completion" with no count or a mismatched count is not read as having run to completion (do not treat a partial run as the whole)
  //   数が無い・合わない「走り切った」は、走り切ったと読まない（途中までを全部と見なさない）
  if (done && (count === undefined || count !== Object.keys(results).length)) done = false;
  return { results, done, bad };
}

/** Verdict for one mutation from the run output.
 *  If it did not run to completion, died. If a targeted check is missing from the output or is skip, unjudged. If any targeted check is fail, red (with exact, not_exact if there is a fail other than the targets). If none is fail, not_red
 *  変異 1 本の判定
 *  走り切らなければ died。狙った検査が出力に無い・skip なら unjudged。狙った検査のどれかが fail なら red（exact なら、狙い以外に fail があれば not_exact）。どれも fail でなければ not_red */
export function verdict(out: RunOutput, expectRed: string[], exact = false): "red" | "not_red" | "died" | "not_exact" | "unjudged" {
  if (!out.done || out.bad.length) return "died";
  //   If a targeted check itself did not run to completion, do not count it as red (a run that did not run to completion is always kept apart from red)
  //   狙った検査そのものが走り切らなかったなら、赤と数えない（走り切らなかった回は赤と必ず分ける）
  if (expectRed.some((t) => out.results[t] === "died")) return "died";
  //   If a targeted check is missing from the output or was skipped (skip), give no conclusion (ratchetreview's review). Caused by a wrong id in the declaration, the runner failing to select it,
  //   or a skip on the target's side. **The current Python harness matches names partially and reads absence as not_red. In the stage 4 old-vs-new comparison, the new side is taken as correct here**
  //   狙った検査が出力に無い・飛ばされた（skip）なら、結論を出さない（ratchetreview の査読）。宣言の id の誤り・走らせ役の選び漏れ・
  //   対象の側の skip で起きる。**今の Python の器は名前の部分一致で、無ければ not_red と読む。段4 の新旧の比べでは、ここを新しい側を正とする**
  if (expectRed.some((t) => !(t in out.results) || out.results[t] === "skip")) return "unjudged";
  const red = expectRed.some((t) => out.results[t] === "fail");
  if (!red) return "not_red";
  if (exact && Object.entries(out.results).some(([t, r]) => r === "fail" && !expectRed.includes(t))) return "not_exact";
  return "red";
}
