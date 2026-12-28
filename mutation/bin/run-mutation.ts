// Entry point that applies the target's mutations one by one with the generic runner's core (generic runner stage 3, 2026-10-02).
// 汎用の走らせ役の芯で、対象の変異を 1 本ずつ当てる入口（汎用の走らせ役 段3、2026-10-02）。
//
//   Placeholders: <道> = path, <台帳の置き場> = ledger location, <変異の番号> / <番号> = mutation index
//   node mutation/bin/run-mutation.ts [--repo <道>] [--ledger <台帳の置き場>] [--early] [--baseline] <変異の番号> [<番号> …]
//   node mutation/bin/run-mutation.ts [--repo <道>] [--ledger <台帳の置き場>] (--all | --changed <ref> | -k <text>) [--list] …
//   Passing amate's ledger location to --ledger (runners.json is a list of rows, no target.json; e.g. ops/ledger) makes the entry point translate and read it (10-04)
//   --ledger に amate の台帳の置き場（runners.json が行の並び、target.json が無い。例 ops/ledger）を渡すと、入口で訳して読む（10-04）
//
// The index is the position in the ledger's mutations.json (from 0). Results are printed as JSON, one line per mutation.
// 番号は台帳の mutations.json の並びの位置（0 から）。結果を 1 行 1 本の JSON で出す。
// Stage 3 is one at a time, no parallelism. It is heavy (2–3 minutes each for ratchet's contract tests), so use it on a narrowed set.
// 段3 は 1 本ずつ・並列無し。重い（ratchet の契約試験なら 1 本 2〜3 分）ので、本数を絞って使う。
// Stage 4: when the run finishes, write a run record in the same shape as the current harness's (run-record/1) to `<location>/runs/generic/` (`--no-record` to not write it).
// The location is the same as the current harness's: MAYNAE_STATE_DIR, or else ratchet under XDG_STATE_HOME (or else ~/.local/state)
// 段4: 走り終えたら、今の器と同じ形の走行の記録（run-record/1）を `<置き場>/runs/generic/` に書く（`--no-record` で書かない）。
//   置き場は今の器と同じ: MAYNAE_STATE_DIR、無ければ XDG_STATE_HOME（無ければ ~/.local/state）の下の ratchet
// Stage 4 part 2: while running, write a running mark `mutation-run-generic-<key>.txt` with the same contents as the current harness's (tree path ＼n PID) to the location.
// The nightly check (other_runs in mutation_idle.mts) and ci_local's overlap guard look at every `mutation-run*.txt`, so checks and local CI
// do not start overlapping (run-guard stopped writes during a run until 2026-11-20; the run now works on its own copy)
// 段4 その2: 走っている間は、今の器と同じ中身（木の道 ＼n PID）の走行中の印 `mutation-run-generic-<鍵>.txt` を置き場に書く。
//   夜の点検（mutation_idle.mts の other_runs）と ci_local の重なりの番人は `mutation-run*.txt` を全部見るので、点検と手元 CI が重なって始まらない
//   （run-guard は 2026-11-20 まで走行中の書き込みを止めていた。今は走行が自分の写しで走る）
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { ledgerDirIn, problems, type Target } from "../src/target.ts";
import { checkAnchors, loadAnchors } from "../src/anchors.ts";
import { headOfTree, loadBaseCache, saveBaseCache } from "../src/base-cache.ts";
import { keysAt, runNarrow, selectByKeys, selectChanged, selectK, touchedFiles } from "../src/select.ts";
import { LoadWatch, load1 } from "../src/load.ts";
import { abortCurrent, copyRepo, loadLedger, ownObjects, onGroupsChanged, runOne, baseline, baselineBlocks } from "../src/runner.ts";
import { msg } from "../src/messages.ts";
import { equivalentBroke, failsRun, isEquivalent } from "../src/ledger.ts";
import { makeRecord, type Done, type RunHow } from "../src/runner-record.ts";
import { problems as recordProblems, pruneList, recordName, keepFor } from "../src/record.ts";

const args = process.argv.slice(2);
//   --production: the defaults for real runs (local CI, the GitHub workflow, the idle check), moved here from the Python harness's
//   ts_command when P3 deleted it (2026-10-08). Each part is added only if not given explicitly:
//     no --all / --changed / -k / --only-keys → --changed $MAYNAE_MUT_SINCE if set, else --all
//     -j → $MAYNAE_MUT_JOBS or 4 (measured 10-06: 3.2× on this 8 GB machine)
//     --baseline always (per-target blocking: a target whose aim is not pass as is is not applied)
//     --slice unless MAYNAE_MUT_SLICE=0 (and --slice-wide too when MAYNAE_MUT_SLICE=wide) ／ --early unless MAYNAE_MUT_FULL=1
//     never with --no-anchors (the anchors are checked before anything is applied on every real run)
//   --production: 本番の走行（手元 CI・GitHub の workflow・空いている時の点検）の既定。P3 で Python の器を消したとき、その ts_command から
//   ここへ移した（2026-10-08）。明示されていない部分だけ足す:
//     --all・--changed・-k・--only-keys のどれも無い → $MAYNAE_MUT_SINCE があれば --changed、無ければ --all
//     -j → $MAYNAE_MUT_JOBS か 4（10-06 の実測: この 8GB の機械で 3.2 倍）
//     --baseline は必ず（的ごとに止める: 元のままで狙いが pass でない的は当てない）
//     MAYNAE_MUT_SLICE=0 でなければ --slice（MAYNAE_MUT_SLICE=wide なら --slice-wide も） ／ MAYNAE_MUT_FULL=1 でなければ --early
//     --no-anchors とは組ませない（本番の回は、何かを当てる前に必ず錨を確かめる）
//   Differences from the deleted ts_command (ratchetreview, 10-08; none happens from today's three callers): MAYNAE_MUT_JOBS=0 was rounded up
//   to 1 and is now rc=2 like any bad -j; with MAYNAE_MUT_SINCE set, -k used to narrow on top of --changed and now selects by -k alone
//   消した ts_command との違い（ratchetreview の査読、10-08。今の呼び口 3 つでは起きない）: MAYNAE_MUT_JOBS=0 は 1 に丸めていたが、いまは
//   ほかの誤った -j と同じく rc=2。MAYNAE_MUT_SINCE があるときの -k は、--changed に重ねて絞っていたが、いまは -k だけで選ぶ
if (args.includes("--production")) {
  args.splice(args.indexOf("--production"), 1);
  if (args.includes("--no-anchors")) {
    console.error(msg("run.production_no_anchors"));
    process.exit(2);
  }
  const has = (n: string) => args.includes(n);
  if (!has("--all") && !has("--changed") && !has("-k") && !has("--only-keys")) {
    const since = process.env.MAYNAE_MUT_SINCE || "";
    args.push(...(since ? ["--changed", since] : ["--all"]));
  }
  if (!has("-j")) args.push("-j", process.env.MAYNAE_MUT_JOBS || "4");
  if (!has("--baseline")) args.push("--baseline");
  if (process.env.MAYNAE_MUT_SLICE !== "0" && !has("--slice")) args.push("--slice");
  if (process.env.MAYNAE_MUT_SLICE === "wide" && !has("--slice-wide")) args.push("--slice-wide");
  if (process.env.MAYNAE_MUT_FULL !== "1" && !has("--early")) args.push("--early");
}
const opt = (name: string, dflt: string) => {
  const i = args.indexOf(name);
  if (i < 0) return dflt;
  const v = args[i + 1];
  if (v === undefined || v.startsWith("--")) {
    console.error(msg("run.need_value", { name }));
    process.exit(2);
  }
  args.splice(i, 2);
  return v;
};
const noRecord = args.includes("--no-record");
if (noRecord) args.splice(args.indexOf("--no-record"), 1);
//   --early: stop as soon as the targeted check comes out red (speed-up A). Collateral is only known up to that point, so early is kept in the run record
//   --early: 狙った検査が赤と出た時点で止める（速くする手 A）。巻き添えは途中までしか分からないので、走行の記録には early を残す
const early = args.includes("--early");
if (early) args.splice(args.indexOf("--early"), 1);
//   --baseline: before applying, measure the baseline (one run without a mutation) per runner used, and mutations whose targeted check is not pass in the original are not applied but
//   made unjudged (reason: unrunnable). The nightly comparison compares with the same application method as the current harness, so by default this is not measured
//   --baseline: 当てる前に、使う走らせ役ごとに土台（変異を当てない 1 回）を測り、狙う検査が元のままで pass でない変異は当てずに
//   unjudged（理由は unrunnable）とする。夜の比べは今の器と同じ当て方で比べるので、既定では測らない
const useBaselineFlag = args.includes("--baseline");
if (useBaselineFlag) args.splice(args.indexOf("--baseline"), 1);
//   --slice: for runners that declare `slice`, try the short script first (stage 6 B). Targets new since --slice-ref (default origin/main)
//   never use it; if the old ledger cannot be read, every target counts as new (the short script is not used)
//   --slice: `slice` を宣言した走らせ役は、先に短い台本で当てる（段6 B）。--slice-ref（既定 origin/main）から新しく足した的には使わない。
//   前の版の台帳が読めなければ、全部の的を新しいとみなす（短い台本を使わない）
//   --slice-wide (2026-11-13, the idle check's confirmation of new targets): the short script uses only the second try (the declared
//   `wide_cmd`, the targeted test's whole file). Implies --slice. A runner without `wide_cmd` is hit whole
//   --slice-wide（2026-11-13、空いている時の点検が新しい的を確かめる回）: 短い台本は 2 段め（宣言の `wide_cmd`、狙う試験の file 丸ごと）
//   だけを使う。--slice を含む。`wide_cmd` の無い走らせ役は丸ごとで当てる
const sliceWide = args.includes("--slice-wide");
if (sliceWide) args.splice(args.indexOf("--slice-wide"), 1);
const useSlice = args.includes("--slice") || sliceWide;
if (args.includes("--slice")) args.splice(args.indexOf("--slice"), 1);
const sliceRef = opt("--slice-ref", "origin/main");
//   Choosing targets without indices (P1 of the plan to retire the Python harness, 2026-10-05; the Python harness's options of the same names):
//   番号を渡さずに的を選ぶ（Python の器を退かせる計画の P1、2026-10-05。Python の器の同じ名前の選択肢）:
//   --all: every target ／ 全部の的
//   --changed <ref>: targets related to the diff `ref...HEAD` (the declared `target.narrow`, or else the generic layer in src/select.ts)
//                    差分 `ref...HEAD` に関係する的（宣言の `target.narrow`、無ければ src/select.ts の汎用の層）
//   -k <text>: targets whose file or targeted check name contains the text ／ file か狙いの検査の名前に文字列を含む的
//   --list: print the chosen targets (one JSON line each) and stop without applying ／ 選んだ的を出して（1 本 1 行の JSON）、当てずに止まる
//   --no-anchors: skip the anchors (known-answer targets in data/anchors.json checked before applying; see src/anchors.ts). For tests only
//   --no-anchors: 錨（当てる前に確かめる data/anchors.json の答えの決まった的。src/anchors.ts）を飛ばす。試験のためだけ
const noAnchors = args.includes("--no-anchors");
if (noAnchors) args.splice(args.indexOf("--no-anchors"), 1);
const useAll = args.includes("--all");
if (useAll) args.splice(args.indexOf("--all"), 1);
const listOnly = args.includes("--list");
if (listOnly) args.splice(args.indexOf("--list"), 1);
const changedRef = opt("--changed", "");
const kText = opt("-k", "");
//   For the idle check (scripts/mutation_idle.mts; the Python harness's options of the same names, P1 step 3):
//   空いている時の点検のため（scripts/mutation_idle.mts。Python の器の同じ名前の選択肢、P1 の 3 本目）:
//   --only-keys <file>: targets whose key is listed, one per line (keys the ledger lacks are reported, not silently dropped)
//                       鍵を 1 行 1 つ書いた file の的だけ（台帳に無い鍵は言う。黙って消さない）
//   --result-json <file>: write key → result for every applied target ／ 当てた的ごとに 鍵 → 結果 を書く
//   --base-cache <file>: measure the baseline (implies --baseline) and reuse it while HEAD is the same and the tree is clean
//                        土台を測り（--baseline を含む）、HEAD が同じで木に汚れが無い間は使い回す
//   -j <n>: apply n targets at once (stage 6 E, 2026-10-05). Also read from MAYNAE_MUT_JOBS like the Python harness. Default 1 until measured
//   -j <n>: n 本を同時に当てる（段6 E、2026-10-05）。Python の器と同じく MAYNAE_MUT_JOBS からも読む。測るまでは既定 1
const jobs = Number(opt("-j", process.env.MAYNAE_MUT_JOBS || "1"));
if (!Number.isInteger(jobs) || jobs < 1) {
  console.error(msg("run.bad_jobs", { value: String(jobs) }));
  process.exit(2);
}
const onlyKeys = opt("--only-keys", "");
const resultJson = opt("--result-json", "");
const baseCache = opt("--base-cache", "");
const repo = resolve(opt("--repo", "."));
let ledger = opt("--ledger", "");
//   When the ledger cannot be read (amate's ledger has rows that cannot be translated, or a file is missing), stop with a message and rc=2 like other input errors (ratchetreview review)
//   台帳を読めない（amate の台帳を訳せない行がある・file が無い）ときは、ほかの入力の誤りと同じく文と rc=2 で止める（ratchetreview の査読）
let decl: ReturnType<typeof loadLedger>;
try { ledger ||= ledgerDirIn(repo); decl = loadLedger(repo, ledger); } catch (e) {
  console.error(msg("run.ledger_unreadable", { ledger, error: (e as Error).message }));
  process.exit(2);
}
//   One copy of the tree, taken once at the start: every target's copy, the baselines and the pristine files come from it, so editing the
//   tree during a run changes nothing in the run (2026-11-20, Exit Zero 3 E: run-guard's 30 stops on this Mac were all false). The record's
//   head and dirty describe this copy, the tree that was tested. It is taken right after the ledger is first read (for link_dirs), and the
//   ledger, the narrowing and the previous keys are read again from it, so the chosen targets and the copy are the same tree (Fable's review)
//   走り始めに 1 度だけ取る木の写し: 的ごとの写し・土台・壊していない file はどれもここから作るので、走行中に木を書き換えても走行は変わらない
//   （2026-11-20、Exit Zero 3 の E: この Mac の run-guard の止め 30 件はすべて空振り）。記録の head と dirty は、試した木であるこの写しを書く。台帳を最初に読んだ直後（link_dirs のため）に取り、
//   台帳・差分の絞り・前の版の鍵はこの写しから読み直すので、選んだ的と写しは同じ木になる（Fable の査読）
let snap: { tmp: string; root: string } | null = null;
const dropSnap = () => { if (snap) { try { rmSync(snap.tmp, { recursive: true, force: true }); } catch { /* already gone ／ 消えている */ } snap = null; } };
//   Signal handlers before the copy, so a stop while the ledger is read again or the targets are chosen still removes it (2026-11-20 review)
//   合図の受け手は写しより前に足す。台帳の読み直しや的選びの間に止められても、写しを消す（2026-11-20 の査読）
const SIGNO = { SIGINT: 2, SIGTERM: 15, SIGHUP: 1 } as const;
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => process.exit(128 + SIGNO[sig]));
//   Removed on every way out, before the mark (exit handlers run in the order they were added; the runner groups never run inside this copy)
//   どの終わり方でも、印より先に消す（exit の受け手は足した順に走る。走らせ役の組がこの写しの中で走ることはない）
process.on("exit", dropSnap);
snap = copyRepo(repo, (decl.target?.link_dirs as string[] | undefined) ?? []);
const src = snap.root;
//   The version is decided now, right after the copy: a change in the repository that is committed or put back during the run would look clean at the end
//   版は写しを取った直後のここで決める。走行の間に repo の変更が commit されるか戻されると、終わりには汚れが無いように見える
const srcHead = resultJson || baseCache ? headOfTree(src, repo) : null;
try { decl = loadLedger(src, ledger); } catch (e) {
  console.error(msg("run.ledger_unreadable", { ledger, error: (e as Error).message }));
  process.exit(2);
}
const p = problems(decl as never);
if (p.length) {
  console.error(msg("decl.mismatch") + "\n  " + p.slice(0, 10).join("\n  "));
  process.exit(2);
}
const useBaseline = useBaselineFlag || !!baseCache;
//   Defined before choosing: a 0-target run also writes its record (switch PR, 2026-10-06)
//   選ぶ前に置く: 0 本の回も記録を書く（切り替えの PR、2026-10-06）
const state = process.env.MAYNAE_STATE_DIR || join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "ratchet");
const started = new Date();
//   Watch the machine's load during the run, once a minute (src/load.ts; 2026-10-15). The timer does not keep the process alive
//   走行の間の機械の負荷を 1 分ごとに見る（src/load.ts、2026-10-15）。タイマーは過程を生かし続けない
const watch = new LoadWatch(() => {
  const r = spawnSync("ps", ["-A", "-o", "pid=,ppid=,command="], { encoding: "utf-8" });
  return r.status === 0 ? r.stdout : null;
}, process.pid);
setInterval(() => watch.sample(), 60_000).unref();
let idx = args.map(Number);
const bad = args.filter((a, k) => !(Number.isInteger(idx[k]) && idx[k] >= 0 && idx[k] < decl.mutations.length));
const choosing = useAll || !!changedRef || !!kText || !!onlyKeys;
if ((idx.length === 0 && !choosing) || bad.length) {
  //   Do not silently drop out-of-range indices (ratchetreview review)
  //   範囲外の番号を黙って落とさない（ratchetreview の査読）
  console.error(msg("run.need_index", { max: decl.mutations.length - 1, bad: bad.length ? msg("run.out_of_range", { bad: bad.join(" ") }) : "" }));
  process.exit(2);
}
if (idx.length === 0) {
  const total = decl.mutations.length;
  idx = decl.mutations.map((_, i) => i);
  if (kText) {
    const k = new Set(selectK(decl.mutations, kText, (id) => decl.tests[id]?.name ?? id));
    idx = idx.filter((i) => k.has(i));
  }
  if (onlyKeys) {
    let want: string[];
    try { want = readFileSync(onlyKeys, "utf-8").split("\n").map((x) => x.trim()).filter(Boolean); } catch (e) {
      console.error(msg("run.only_keys_unreadable", { path: onlyKeys, error: (e as Error).message }));
      process.exit(2);
    }
    const s = selectByKeys(decl.mutations, want);
    if (s.unknown.length) console.error(msg("run.only_keys_unknown", { n: s.unknown.length }));
    const k = new Set(s.indices);
    idx = idx.filter((i) => k.has(i));
  }
  if (changedRef) {
    //   Every way this can fail falls back to applying everything, said out loud (never narrow by guessing; a silent drop reads as "all applied")
    //   落ちる道はどれも、言ったうえで全件に戻る（推測で絞らない。黙って減らすと「全部当てた」と読まれる）
    let keep: Set<number> | null = null;
    const nd = (decl.target as unknown as Target).narrow;
    if (nd) {
      const r = runNarrow(src, nd.cmd, changedRef);
      if ("why" in r) console.error(msg("run.narrow_failed", { why: r.why }));
      else {
        const s = selectByKeys(decl.mutations, r.keys);
        if (s.unknown.length) console.error(msg("run.narrow_unknown", { n: s.unknown.length, keys: s.unknown.slice(0, 3).join(" ") }));
        else { keep = new Set(s.indices); console.error(msg("run.narrowed_declared", { selected: s.indices.length, ref: changedRef })); }
      }
    } else {
      const files = touchedFiles(src, changedRef);
      if (!files) console.error(msg("run.diff_unreadable", { ref: changedRef }));
      else {
        const s = selectChanged(decl.mutations, files, keysAt(src, changedRef, ledger, decl.mutations));
        keep = new Set(s.indices);
        console.error(msg("run.narrowed", { files: files.length, selected: s.indices.length, ref: changedRef, touched: s.onTouched, fresh: s.fresh }));
      }
    }
    if (keep) idx = idx.filter((i) => keep.has(i));
  }
  //   Say why the rest were not applied in words that match how they were chosen (only a diff makes them "not related to the diff"; switch follow-up)
  //   残りを当てない理由は、選び方に合った文で言う（「差分に関係しない」は差分で選んだときだけ。切り替えの後の直し）
  if (idx.length < total && idx.length > 0) console.error(msg(changedRef && !kText && !onlyKeys ? "run.not_applied" : "run.not_selected", { n: total - idx.length, all: total }));
  if (idx.length === 0) {
    //   0 is not a failure: a diff that touches no target has nothing to apply (the Python harness returns 0 here too)
    //   0 件は失敗ではない: 的に触れない差分には当てるものが無い（Python の器もここで 0 を返す）
    //   The run still leaves a record (status "nothing", anchors "not_needed"), so a 0-target run is told apart from a run that never started (switch PR, 2026-10-06)
    //   それでも記録は残す（status "nothing"・anchors "not_needed"）。0 本の回を、走らなかった回と分けて見せる（切り替えの PR、2026-10-06）
    console.error(msg("run.nothing_to_apply", { all: total }));
    if (!listOnly) {
      writeRecord([], "not_needed");
      console.error(msg("run.summary", { n: 0, failed: 0 }));
    }
    process.exit(0);
  }
}
if (listOnly) {
  console.error(msg("run.list_head", { n: idx.length }));
  for (const i of idx) {
    const m = decl.mutations[i];
    console.log(JSON.stringify({ index: i, key: m.key ?? null, file: m.file, expect_red: m.expect_red, names: m.expect_red.map((t) => decl.tests[t]?.name ?? t) }));
  }
  process.exit(0);
}
//   The copy owns its objects, so a `git gc --prune=now` in the original during the run cannot break it (2026-11-20, part 2). After --list
//   and the 0-target exit, so those runs do not pay for it (the 2026-11-20 review)
//   写しに自分の object を持たせる。走行中に元で `git gc --prune=now` をしても写しは壊れない（2026-11-20、2 本目）。--list と 0 本の回の
//   出口より後に置き、その回には払わせない（2026-11-20 の査読）
if (!ownObjects(snap.root)) console.error(msg("run.snapshot_borrows"));
const treeKey = createHash("sha256").update(realpathSync(repo)).digest("hex").slice(0, 12);
const mark = join(state, `mutation-run-generic-${treeKey}.txt`);
mkdirSync(state, { recursive: true });
writeFileSync(mark, `${repo}\n${process.pid}\n`);
//   The live runner groups, for whoever has to SIGKILL this process (the idle check's stop_group): line 1 is this PID, line 2 the groups.
//   A separate file, not the mark: the gates read the mark's mtime against the process start, so the mark is written once (switch follow-up, 2026-10-06)
//   生きている走らせ役の組。この過程を SIGKILL しなければならない側（点検の stop_group）のため: 1 行目はこの PID、2 行目は組。
//   印とは別の file: 門は印の mtime を過程の開始と比べるので、印は 1 回だけ書く（切り替えの後の直し、2026-10-06）
const groupsFile = join(state, `mutation-groups-generic-${treeKey}-${process.pid}.txt`);
onGroupsChanged((pids) => writeFileSync(groupsFile, `${process.pid}\n${pids.join(" ")}\n`));
const unmark = () => { for (const f of [groupsFile, mark]) { try { rmSync(f, { force: true }); } catch { /* already gone ／ 消えている */ } } };
//   On every way out, stop the runner groups and remove the copies before the mark goes (an uncaught throw used to remove only the mark; ratchetreview review)
//   どの終わり方でも、印より先に走らせ役の組を止め写しを消す（捕まえない例外では印だけが消えていた。ratchetreview の査読）
process.on("exit", () => { abortCurrent(); unmark(); });
//   When stopped: SIGKILL the child group → remove the copy → remove the mark, in that order. **If only the mark is removed first, the runner keeps running without a mark and nightly checks can start overlapping**
//   (measured in the stage 4 part 2 review). The exit code is 128 + the signal number (SIGINT 130, SIGTERM 143, SIGHUP 129)
//   止めたら、子の組に SIGKILL → 写しを消す → 印を消す、の順。**印だけ先に消すと、走らせ役が印なしで走り続け、夜の点検が重なって始まりうる**
//   （段4 その2 の査読で実測）。終了値は 128 ＋ 合図の番号（SIGINT 130・SIGTERM 143・SIGHUP 129）
//   The handler only exits; the "exit" handler above does the clean-up in that order, in one place (with both doing it, removing either one was masked
//   by the other, so mutation 497 could not turn red; 2026-10-05)
//   受け手は終えるだけ。片づけ（組 → 写し → 印の順）は上の exit の受け手 1 か所でする（両方でしていると、どちらを消しても他方が隠し、的 497 が赤くならなかった。2026-10-05）
//   (the signal handlers are added before the start-of-run copy, above) ／ （合図の受け手は、走り始めの写しより前、上で足す）
//   Keys of the targets in the previous version's ledger (for "new targets never use the short script")
//   前の版の台帳の的の鍵（「新しく足した的は短い台本を使わない」のため）
const oldKeys = (useSlice ? keysAt(src, sliceRef, ledger, decl.mutations) : null) ?? new Set<string>();   // unreadable: all new ／ 読めない: 全部新しい
//   Anchors before anything is applied: if the harness gets a known answer wrong, none of this run's results can be trusted, so nothing is applied
//   and no record is written (rc=3)
//   何も当てる前に錨: 器が答えの決まった的を間違えるなら、この回の結果はどれも信用できないので、1 本も当てず記録も書かない（rc=3）
let anchorsState: RunHow["anchors"] = "skipped";
if (noAnchors) console.error(msg("run.anchors_skipped"));
if (!noAnchors) {
  //   The anchors take the run's --early so the early-stop path is checked too (ratchetreview review). --slice is not passed: new targets never use it
  //   錨にもその回の --early を渡し、早止めの道も確かめる（ratchetreview の査読）。--slice は渡さない: 新しい的は短い台本を使わない
  const off = await checkAnchors((r, m, d, o) => runOne(r, m, d, o), loadAnchors(), { early });
  if (off.length) {
    console.error(msg("run.anchor_mismatch", { list: off.map((x) => `${x.id}: ${x.want} → ${x.got}`).join(" ／ ") }));
    process.exit(3);
  }
  console.error(msg("run.anchors_hold", { n: loadAnchors().anchors.length }));
  anchorsState = "held";
}
const done: Done[] = [];
const bases = new Map<string, Awaited<ReturnType<typeof baseline>>>();
if (useBaseline) {
  const rids = [...new Set(idx.map((i) => decl.tests[decl.mutations[i].expect_red[0]]?.runner).filter((x): x is string => !!x && x in decl.runners))];
  const head = srcHead;
  const cached = baseCache ? loadBaseCache(baseCache, head, rids) : null;
  if (cached) console.error(msg("run.base_cache_reused", { n: cached.size }));
  for (const rid of rids) {
    const b = cached?.get(rid) ?? await baseline(src, rid, decl);
    bases.set(rid, b);
    const notPass = Object.entries(b.results).filter(([, v]) => v !== "pass").length;
    //   If there are failed rows with unknown names, show the count in the summary (do not make it look green; not used for judging)
    //   名前を知らない落ちた行があれば、要約に数を出す（緑に見せない。判定には使わない）
    const unk = b.unknownFails?.length ? msg("run.unknown_fails", { n: b.unknownFails.length, names: b.unknownFails.slice(0, 2).join(" ／ ").slice(0, 120) }) : "";
    const sep = msg("run.why_sep");
    console.error(msg("run.baseline_summary", { runner: rid, done: msg(b.done ? "run.ran_to_completion" : "run.not_to_completion"),
      checks: Object.keys(b.results).length, not_pass: notPass, unknown: unk, why: b.why ? sep + b.why.slice(0, 120) : "" }));
  }
  if (baseCache && !cached) saveBaseCache(baseCache, head, bases);
}
//   With -j, a pool of workers takes the next index; each line is printed as its target finishes, and the record is put back in index order
//   -j のときは、働き手が次の番号を取っていく。行は的が終わった順に出し、記録は番号の順に並べ直す
const byIndex = new Map<number, Done>();
let next = 0;
async function worker(): Promise<void> {
  while (next < idx.length) {
    const i = idx[next++];
    const m = decl.mutations[i];
    const b = bases.get(decl.tests[m.expect_red[0]]?.runner ?? "");
    const block = b ? baselineBlocks(b, m.expect_red) : null;
    //   A target that throws (a mutation whose file is a dir, history that cannot be carried into a copy, …) is recorded as died with the reason and the
    //   worker goes on: with -j, letting it reject would end the process while the other workers' runner groups and copies keep going (ratchetreview review)
    //   投げた的（変異の file が dir・写しに履歴を運べない…）は理由つきの died として記録し、働き手は次へ進む。-j のとき拒ませると、
    //   ほかの働き手の走らせ役の組と写しが残ったままプロセスが終わる（ratchetreview の査読）
    let r: Awaited<ReturnType<typeof runOne>>;
    try {
      r = block ? { result: "unjudged" as const, seconds: 0, rc: null, checks: 0, hit: null, collateral: [], unrunnable: block.text, unrunnableCode: block.code, notApplied: true } : await runOne(src, m, decl, { early, slice: useSlice, wideOnly: sliceWide, isNew: !m.key || !oldKeys.has(m.key), baseOut: b?.out });
    } catch (e) {
      r = { result: "died", seconds: 0, rc: null, checks: 0, hit: null, collateral: [], why: (e as Error).message.slice(0, 400),
        //   Not applied, with the reason key: the record writes landed and hit as null instead of landed:true (parallel review, 2026-10-06)
        //   当てていない・理由の鍵つき: 記録は landed:true でなく landed・hit を null にする（並列の査読、2026-10-06）
        notApplied: true, unrunnable: msg("reason.harness_error", { why: (e as Error).message.slice(0, 200) }), unrunnableCode: "harness_error" };
    }
    const runner = decl.tests[m.expect_red[0]]?.runner ?? "";
    byIndex.set(i, { m, runner, names: m.expect_red.map((t) => decl.tests[t]?.name ?? t), o: r, nameOf: (id) => decl.tests[id]?.name ?? id, load1: load1() });
    console.log(JSON.stringify({ index: i, file: m.file, expect_red: m.expect_red, ...r }));
  }
}
await Promise.all(Array.from({ length: Math.min(jobs, idx.length) }, () => worker()));
for (const i of idx) done.push(byIndex.get(i)!);
if (resultJson) {
  //   key → result, the same words as the Python harness's --result-json (the idle check's ledger reads these) ／ 鍵 → 結果。Python の器の --result-json と同じ語（点検の台帳がこれを読む）
  //   Same shape as the Python harness's file, {head, results} (switch PR, 2026-10-06; the idle check drops a batch whose head is not its tree's), plus
  //   reasons: key → reason code for the targets that were not applied (the idle ledger's reason column)
  //   Python の器の file と同じ形 {head, results}（切り替えの PR、2026-10-06。点検は head が木と違う束を捨てる）に、
  //   reasons: 当てていない的の 鍵 → 理由の鍵 を足す（点検の台帳の理由の欄）
  const res: Record<string, string> = {};
  const reasons: Record<string, string> = {};
  for (const d of done) if (d.m.key) res[d.m.key] = d.o.result;
  for (const d of done) if (d.m.key && d.o.unrunnableCode) reasons[d.m.key] = d.o.unrunnableCode;
  //   collateral: key → ids of the other checks that went red (2026-11-16, the idle check's whole-run grading counts them). Complete only
  //   for a run without the short script and without stopping early; otherwise a lower bound
  //   collateral: 鍵 → 狙い以外で赤くなった検査の id（2026-11-16、点検の全員で採点が数える）。短い台本も早止めも使わない回だけ全部で、ほかは下限
  const collateral: Record<string, string[]> = {};
  for (const d of done) if (d.m.key && d.o.collateral.length) collateral[d.m.key] = d.o.collateral;
  //   seconds: key → how long this target took, its copy and build included; one decimal (2026-12-28, to say beforehand how long a run will take)
  //   seconds: 鍵 → この的にかかった秒。写しと build を含む。小数 1 桁（2026-12-28、走らせる前に所要を言うため）
  const seconds: Record<string, number> = {};
  for (const d of done) if (d.m.key) seconds[d.m.key] = Math.round(d.o.seconds * 10) / 10;
  const tmp = resultJson + ".tmp";
  writeFileSync(tmp, JSON.stringify({ head: srcHead, results: res, reasons, collateral, seconds }, null, 1) + "\n");
  renameSync(tmp, resultJson);
}
writeRecord(done, anchorsState);
//   The summary and the exit code (switch PR, 2026-10-06): CI calls this entry point, so a target that is not red fails the run (rc=1), like the Python harness
//   要約と終了値（切り替えの PR、2026-10-06）: CI がこの入口を呼ぶので、赤でない的があれば回を落とす（rc=1）。Python の器と同じ
const counts = new Map<string, number>();
for (const d of done) counts.set(d.o.result, (counts.get(d.o.result) ?? 0) + 1);
//   A target declared equivalent passes when it is not red, and fails when it turns red (G3-3) ／ 意味の同じ変異と宣言した的は、赤くなければ通り、赤なら落とす（G3-3）
const failedDone = done.filter((d) => failsRun(d.m, d.o.result));
const eqHeld = done.filter((d) => isEquivalent(d.m) && !failsRun(d.m, d.o.result));
const eqRed = failedDone.filter((d) => equivalentBroke(d.m, d.o.result));
const blocked = failedDone.filter((d) => d.o.notApplied);
const label = (d: Done) => `${d.m.key ? d.m.key.slice(0, 12) : d.m.file} ${d.o.result}${d.o.unrunnableCode ? "(" + d.o.unrunnableCode + ")" : ""}`;
console.error(msg("run.summary_counts", { counts: [...counts].map(([k, v]) => `${k} ${v}`).join(" ／ ") }));
if (blocked.length) console.error(msg("run.summary_blocked", { n: blocked.length, list: blocked.slice(0, 10).map(label).join(" ／ ") }));
const judgedMiss = failedDone.filter((d) => !d.o.notApplied && !eqRed.includes(d));
if (eqHeld.length) console.error(msg("run.summary_equivalent", { n: eqHeld.length }));
if (eqRed.length) console.error(msg("run.summary_equivalent_red", { n: eqRed.length, list: eqRed.slice(0, 10).map(label).join(" ／ ") }));
if (judgedMiss.length) console.error(msg("run.summary_failed", { n: judgedMiss.length, list: judgedMiss.slice(0, 10).map(label).join(" ／ ") }));
console.error(msg("run.summary", { n: done.length, failed: failedDone.length }));
if (judgedMiss.some((d) => d.o.result === "not_red")) console.error(msg("run.summary_hollow"));
process.exit(failedDone.length ? 1 : 0);

function writeRecord(doneList: Done[], anchors: RunHow["anchors"]): void {
  if (noRecord) return;
  const selection = onlyKeys ? "only_keys" : kText ? "k" : changedRef ? "narrowed" : useAll ? "full" : "indices";
  const how: RunHow = { since: changedRef || null, jobs, slice: useSlice, ...(sliceWide ? { slice_wide_only: true } : {}), selection, anchors };
  const git = (...a: string[]) => spawnSync("git", ["-C", src, ...a], { encoding: "utf-8" });
  const head = git("rev-parse", "HEAD").stdout.trim() || null;
  const dirty = git("status", "--porcelain").stdout.trim() !== "";
  const rec = makeRecord({ started, finished: new Date(), head, dirty, manifest: decl.mutations.length, done: doneList, how, load: watch.summary() });
  const bad = recordProblems(rec);
  if (bad.length) {
    console.error(msg("run.record_malformed") + "\n  " + bad.slice(0, 5).join("\n  "));
    process.exit(3);
  }
  //   One folder per selection, each with its own cap (switch follow-up, 2026-10-06; ratchetreview review): the idle check writes dozens of only_keys
  //   records a day and, in one shared folder, pushed out the full and narrowed records that are worth comparing (the Python harness split by mode for this)
  //   選び方ごとに置き場を分け、上限もそれぞれに持つ（切り替えの後の直し、2026-10-06。ratchetreview の査読）: 点検は 1 日に何十本も only_keys の記録を書き、
  //   1 つの置き場では比べたい全件・絞りの記録を押し流していた（Python の器もこのために mode ごとに分けていた）
  const dir = join(state, "runs", "generic", selection);
  mkdirSync(dir, { recursive: true });
  const name = recordName(started.getTime() / 1000, head, process.pid);
  writeFileSync(join(dir, name), JSON.stringify(rec, null, 1) + "\n");
  for (const old of pruneList(readdirSync(dir).filter((f) => f.endsWith(".json")), keepFor(selection))) rmSync(join(dir, old), { force: true });
  console.error(msg("run.record_written", { path: join(dir, name) }));
}
