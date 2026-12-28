// The core of the generic runner: copy → break → run → read → judge, one mutation at a time (generic runner stage 3, 2026-10-02).
// 汎用の走らせ役の芯: 写す → 壊す → 走らせる → 読む → 判じる（汎用の走らせ役 段3、2026-10-02）。
//
// Stage 3 is "one at a time, no narrowing, no parallelism". Narrowing and parallelism are stage 6. The current Python harness (plugins/vicara/tests/test_mutations.py) is not changed.
// 段3 は「1 本ずつ・絞り無し・並列無し」。絞りと並列は段6。今の Python の器（plugins/vicara/tests/test_mutations.py）は変えない。
// The way of copying keeps the lessons of the current harness's `clone()` as they are:
// 写し方は今の器の `clone()` の教訓をそのまま持つ:
//   - **Copy including `.git`** (with an empty init there is no HEAD or origin/main, and about 37 checks were red inside the copy. 2026-09-28)
//   - **`.git` ごと写す**（空の init では HEAD・origin/main が無く、写しの中で約 37 件が赤になっていた。2026-09-28）
//   - **Disable the push and fetch destinations** (so that tests inside the copy do not reach the real GitHub)
//   - **押し先と取り先を無効にする**（写しの中の試験が本物の GitHub に届かないように）
//   - **Remove settings that point outside the copy** (worktree records, core.hooksPath, include.path)
//   - **写しの外を指す設定を外す**（作業木の記録・core.hooksPath・include.path）
//   - **If it is a worktree (`.git` is a file), do not copy `.git`; make an empty init instead** (if copied, git operations inside the copy act on the real main repo)
//   - **作業木（`.git` が file）なら `.git` を写さず、空の init にする**（写すと、写しの中の git の操作が本物の本体に効く）
//   - **For a symlink, copy the content it points to** (`dereference`, same as the current harness's copytree. The default cpSync rewrote relative symlinks into absolute paths to the original repo
//     when copying, and writes inside the copy reached the real one. 2026-10-02, measured by ratchetreview in stage 3)
//   - **symlink は先の中身を写す**（`dereference`。今の器の copytree と同じ。既定の cpSync は相対の symlink を元の repo への絶対の道に
//     書き換えて写し、写しの中の書き込みが本物に届いた。2026-10-02、段3 で ratchetreview が実測）
// The child is started in a new process group; on timeout the **whole group gets SIGKILL**, and when the child ends the group is cleaned up (no grandchildren left behind. Same review as above)
// 子は新しい過程の組で起こし、時間切れでは**組ごと SIGKILL**、子が終わったら組を片づける（孫を残さない。同上の査読）
//   **Limit**: a grandchild for which the runner itself makes a new group (setsid etc.) escapes the group-wide SIGKILL. It does not happen unless the runner does so (a minor finding in the stage 3 review)
//   **限界**: 走らせ役が自分で新しい組（setsid など）を作った孫は、組ごとの SIGKILL から抜ける。走らせ役がそうしない限り起きない（段3 の査読の小）
import { appendFileSync, cpSync, existsSync, mkdirSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { rm as rmAsync } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { readOutput, verdict } from "./target.ts";
import { translate } from "./contract-adapter.ts";
import { translateLines } from "./line-adapter.ts";
import { checkRequires } from "./requires.ts";
import { KeyedError, lang, msg, type ReasonCode } from "./messages.ts";
import { fromAmateLedger, isAmateLedger } from "./amate-runners.ts";
import { mutKey } from "./ledger.ts";

const SKIP = new Set(["node_modules", "__pycache__"]);

/** The process group of the child and the copy currently running. So that when the entry point receives a signal, it sends SIGKILL to the child's group and removes the copy before exiting (review of stage 4 part 2)
 *  いま走っている子の組と写し。入口が合図を受けたとき、子の組に SIGKILL を送り、写しを消してから終えるため（段4 その2 の査読） */
//   more: other copies held at the same time (the short script's check makes a second copy while runOne's copy is alive; ratchetreview's review: stopping left one behind)
//   more: 同時に持つほかの写し（短い台本の確かめは runOne の写しを持ったまま 2 つ目を作る。ratchetreview の査読: 止めると 1 つ残った）
//   pids: every child group alive at the same time (with -j, several mutations run at once; the stage 6 E parallel run, 2026-10-05). pid and tmp
//   keep the last one for single runs; the sets hold all of them so that stopping removes every group and copy
//   pids: 同時に生きている子の組の全部（-j で何本も同時に当てる。段6 E の並列、2026-10-05）。pid と tmp は 1 本ずつの回のために最後の 1 つを持ち、
//   集まりが全部を持つので、止めたときにどの組も写しも残らない
export const current: { pid?: number; tmp?: string; more?: Set<string>; pids?: Set<number> } = {};

//   Who to tell when the set of live child groups changes (switch follow-up, 2026-10-06). The runner groups are detached (their own groups), so a
//   SIGKILL to the entry point's group does not reach them; the entry point writes the live groups to a file so that the idle check can stop them
//   too before it kills (ratchetreview review of the switch PR: one runner, a copy and a mark were left after a group SIGKILL)
//   生きている子の組の集まりが変わったら知らせる先（切り替えの後の直し、2026-10-06）。走らせ役は detached（自分の組）なので、入口の組への
//   SIGKILL は届かない。入口が生きている組を file に書き、空いている時の点検が KILL の前にそれも止められるようにする
//   （切り替えの PR の ratchetreview の査読: 群れへの SIGKILL の後に走らせ役 1 本・写し 1 つ・印が残った）
let groupsListener: ((pids: number[]) => void) | null = null;
export function onGroupsChanged(fn: ((pids: number[]) => void) | null): void { groupsListener = fn; }
function groupsChanged(): void { try { groupsListener?.([...(current.pids ?? [])]); } catch { /* a listener never breaks a run ／ 知らせ先の失敗で走りを壊さない */ } }

/** Stop the child's group currently running and remove the copy (called from the entry point's signal handler)
 *  いま走っている子の組を止め、写しを消す（入口の合図の受け手から呼ぶ） */
export function abortCurrent(): void {
  //   The group of current.pid is also in current.pids (both are set together), so the loop below stops it; a separate kill of current.pid
  //   would mask a broken loop (mutation 497 stopped turning red once both were there; 2026-10-05)
  //   current.pid の組は current.pids にも在る（同時に入れる）ので、下のループが止める。current.pid を別に止めると、壊れたループを隠す
  //   （両方が在ると的 497 が赤くならなくなった。2026-10-05）
  try { if (current.tmp) rmSync(current.tmp, { recursive: true, force: true }); } catch { /* already removed ／ 消えている */ }
  for (const p of current.pids ?? []) { try { process.kill(-p, "SIGKILL"); } catch { /* the group is already gone ／ 組はもう無い */ } }
  for (const t of current.more ?? []) { try { rmSync(t, { recursive: true, force: true }); } catch { /* already removed ／ 消えている */ } }
  current.pids = undefined;
  current.pid = undefined;
  current.tmp = undefined;
  current.more = undefined;
}
type Rec = Record<string, unknown>;

export interface Runner {
  cmd: string[]; timeout_s: number; output: "jsonl" | "ratchet-contract" | "tap" | "marks";
  env?: Record<string, string>; unset_env?: string[]; cwd?: string; check_line?: string; done_line?: string; absent?: "pass";
  /** Commands run inside the copy before the tests (setup in amate's table, e.g. building the connector SDK). inputs are the source files of the build (not used yet)
   *  試験の前に写しの中で走らせる命令（amate の表の setup。例: connector SDK の組み立て）。inputs は組み立ての元の file（今は使わない） */
  setup?: { command: string[]; inputs?: string[] }[];
  /** Run only the sections a target needs (target.ts) ／ 狙いに要る節だけを走らせる（target.ts） */
  slice?: { cmd: string[]; run: string[]; wide_cmd?: string[]; skip_files?: string[]; files?: string[]; pristine?: string[]; base_out?: string };
  /** Names of what the machine needs (how to check them is in requires.ts)
   *  その機械に要るものの名前（確かめ方は requires.ts） */
  requires?: string[];
}
export interface Mutation { key?: string; file: string; find: string; replace: string; expect_red: string[]; exact?: boolean; promise?: string }
export type Result = "red" | "not_red" | "died" | "not_exact" | "unjudged" | "unlanded";
/** One runner process run. `why` is the cause of death of a run that did not run to completion (tail of stderr etc.)
 *  走らせ役の 1 回の走り。`why` は走り切らなかった回の死因（stderr の末尾など） */
export interface Run { jsonl: string; status: number | null; signal: string | null; timedOut: boolean; why: string; lines: number | null; early?: boolean; unknownFails?: string[];
  /** The runner's raw standard output (the baseline keeps it for `slice.base_out`) ／ 走らせ役の生の標準出力（土台が `slice.base_out` のために持つ） */
  out?: string }

/** Translate the runner's output (partial is fine) into JSONL per declared check
 *  走らせ役の出力（途中まででもよい）を、宣言の検査ごとの JSONL に訳す */
function translateOut(out: string, r: Runner, tests: Record<string, { name: string; runner: string }>, runnerId: string): { jsonl: string; lines: number | null; unknownFails?: string[] } {
  return r.output === "ratchet-contract" ? translate(out, tests, runnerId)
    : r.output === "tap" || r.output === "marks" ? translateLines(out, r.output, r, tests, runnerId)
    : { jsonl: out, lines: null };
}
//   Whether, in the output so far, any of the targeted checks has become fail (the "ran to completion" line is not required)
//   途中までの出力で、狙った検査のどれかが fail になったか（「走り切った」の行は問わない）
function stopHit(jsonl: string, stopOn: string[]): boolean {
  for (const line of jsonl.split("\n")) {
    try { const o = JSON.parse(line); if (o.result === "fail" && stopOn.includes(o.test)) return true; } catch { /* a partial line ／ 途中の行 */ }
  }
  return false;
}

/** Remove a copy; false when it stayed. A process a test left behind can still be writing there, so removal finds a dir it has just emptied
 *  not empty (ENOTEMPTY). It tries again for about 6 seconds (at about 1, 3 and 6 seconds; it gives up at about 10), and a copy that still stays never replaces the verdict of the target.
 *  Those are the waits only: while a process keeps writing, one try goes on for as long as it finds new files (about 60 seconds were seen).
 *  It does not block, so with -j the other targets' output, exits and time limits are still handled meanwhile.
 *  写しを消す。残ったときは false。試験が残したプロセスがまだ書いていると、空にした dir が空でないと言われる（ENOTEMPTY）。約 6 秒まで
 *  やり直し（約 1・3・6 秒の時点。だめなら約 10 秒であきらめる。間を 1 秒より短くすると、待たずにやり直す）、それでも残った写しで、的の判定を消さない。
 *  この秒は待ちの分だけ。書き続けるプロセスが在ると、1 回の試みが新しい file を見つける限り続く（約 60 秒を見た）。
 *  消す間もほかを止めないので、-j でほかの的の出力・終わり・時間切れを受け取り続ける */
export async function dropCopy(dir: string, rm: (dir: string, opts: object) => unknown = rmAsync): Promise<boolean> {
  try { await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); return true; } catch (e) {
    process.stderr.write(`${msg("run.copy_left", { dir, why: (e as Error).message.slice(0, 200) })}\n`);
    return false;
  }
}

/** Copy the target repo into a temp dir (see the lessons above).
 *  対象の repo を一時の置き場へ写す */
export function copyRepo(repo: string, linkDirs: string[] = []): { tmp: string; root: string } {
  const tmp = mkdtempSync(join(tmpdir(), "mut-"));
  try {
    return copyInto(repo, linkDirs, tmp);
  } catch (e) {
    //   If copying fails partway, do not leave a half-made copy (ratchetreview's review: the caller's try … finally starts only after this returns)
    //   写す途中で落ちたら、作りかけの写しを残さない（ratchetreview の査読: 呼ぶ側の try … finally は返った後から始まる）
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* the error of the copy itself is the one to report ／ 知らせるのは写す方の誤り */ }
    throw e;
  }
}

/** Make a copy own its objects: pack everything it reads through alternates into its own pack, then drop alternates. Used for the
 *  start-of-run copy, so a `git gc --prune=now` in the original during a run cannot take an object the run needs (2026-11-20, Exit Zero 3 E
 *  part 2; about 0.6 s on this repo). The per-target copies keep pointing at this copy. Returns false (and leaves alternates) when git fails
 *  写しに自分の object を持たせる: alternates 越しに読む object を全部自分の pack にまとめ、alternates を外す。走り始めの写しに使い、走行中に元で
 *  `git gc --prune=now` をしても、走行の要る object が消えないようにする（2026-11-20、Exit Zero 3 の E の 2 本目。この repo で約 0.6 秒）。
 *  的ごとの写しは、この写しを指したまま。git が落ちたら false を返し、alternates は残す */
export function ownObjects(root: string): boolean {
  const alt = join(root, ".git", "objects", "info", "alternates");
  if (!existsSync(alt)) return true;
  const r = spawnSync("git", ["-C", root, "repack", "-a", "-d", "-q"], { encoding: "utf-8" });
  if (r.status !== 0) return false;
  rmSync(alt, { force: true });
  return true;
}

/** In a copy made from a worktree, point at the original objects and copy refs and HEAD; then set the index to HEAD's tree
 *  (the caller adds the original's tracked files on top). If something fails, stop (do not go on with a copy that has no history)
 *  作業木から作った写しで、元の object を参照させ、参照と HEAD を写し、index を HEAD の木にする
 *  （その上に、呼ぶ側が元の追跡下の file を載せる）。落ちたら止める（履歴の無い写しで進まない） */
function carryHistory(repo: string, root: string): void {
  const src = (...a: string[]) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf-8" });
  const dst = (a: string[], input?: string) => spawnSync("git", ["-C", root, ...a], { encoding: "utf-8", ...(input !== undefined ? { input } : {}) });
  const fail = (what: string, r: { status: number | null; stderr?: string }) => {
    if (r.status !== 0) throw new KeyedError("copy.history_failed", { what, rc: String(r.status), error: (r.stderr || "").trim().slice(0, 200) });
  };
  const common = src("rev-parse", "--path-format=absolute", "--git-common-dir");
  fail("rev-parse --git-common-dir", common);
  mkdirSync(join(root, ".git", "objects", "info"), { recursive: true });
  writeFileSync(join(root, ".git", "objects", "info", "alternates"), join(common.stdout.trim(), "objects") + "\n");
  const refs = src("for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/remotes", "refs/tags");
  fail("for-each-ref", refs);
  //   Write the refs as one packed-refs file, not one loose file per ref (2026-12-04, reported by amate: two upstream refs that
  //   differ only in case, `sec/…-GHSA-…` and `sec/…-ghsa-…`, cannot both be loose files on macOS's case-insensitive file system,
  //   so `update-ref --stdin` failed with "cannot lock ref" and the run stopped before any target). No "sorted" trait in the header:
  //   git then sorts the file itself on reading. A copy whose ref store is not files (reftable) has no such limit: update-ref there
  //   参照を、1 本ずつの file でなく packed-refs の 1 file に書く（2026-12-04、amate の報告: 大文字と小文字だけが違う上流の参照
  //   `sec/…-GHSA-…` と `sec/…-ghsa-…` は、macOS の大文字小文字を区別しない file system では両方を file に置けず、`update-ref --stdin` が
  //   "cannot lock ref" で落ち、的を 1 本も当てずに止まった）。頭に "sorted" を書かないので、git が読むときに自分で並べる。
  //   参照の置き場が files でない写し（reftable）にはこの制約が無いので、そこでは update-ref で書く
  const pairs = refs.stdout.split("\n").filter(Boolean).map((l) => l.split(" ") as [string, string]);
  const fmt = dst(["rev-parse", "--show-ref-format"]);
  if (pairs.length && fmt.status === 0 && fmt.stdout.trim() === "files") {
    writeFileSync(join(root, ".git", "packed-refs"), "# pack-refs with: \n" + pairs.map(([oid, ref]) => `${oid} ${ref}\n`).join(""));
  } else if (pairs.length) {
    fail("update-ref --stdin", dst(["update-ref", "--stdin"], pairs.map(([oid, ref]) => `create ${ref} ${oid}`).join("\n") + "\n"));
  }
  //   Copy the original's index file as is (ratchetreview's review: rebuilding it from HEAD plus the tracked files brought back
  //   files the original had unstaged with `git rm --cached`). The objects are visible through alternates; refresh the stat info
  //   元の index の file をそのまま写す（ratchetreview の査読: HEAD の木に追跡下の file を載せ直す形だと、元で
  //   `git rm --cached` した file が写しで追跡下に戻った）。object は alternates で見える。stat の情報は refresh で取り直す
  const idx = src("rev-parse", "--path-format=absolute", "--git-path", "index");
  fail("rev-parse --git-path index", idx);
  if (existsSync(idx.stdout.trim())) {
    cpSync(idx.stdout.trim(), join(root, ".git", "index"));
    dst(["update-index", "-q", "--refresh"]);   // rc 1 just means some entries differ from the files ／ rc 1 は違う entry があるだけ
  }
  const head = src("rev-parse", "--verify", "-q", "HEAD");
  if (head.status !== 0) return;   // the original has no commit yet ／ 元にまだ commit が無い
  const sym = src("symbolic-ref", "-q", "HEAD");
  fail("HEAD", sym.status === 0 ? dst(["symbolic-ref", "HEAD", sym.stdout.trim()]) : dst(["update-ref", "--no-deref", "HEAD", head.stdout.trim()]));
}

function copyInto(repo: string, linkDirs: string[], tmp: string): { tmp: string; root: string } {
  const root = join(tmp, "r");
  mkdirSync(join(tmp, "tmp"));   // temp dir for the tests (TMPDIR in runnerEnv) ／ 試験の一時の置き場（runnerEnv の TMPDIR）
  //   In a plain clone (.git is a dir), do not copy the bulk of .git (objects, reflogs, the worktrees' records: about 1000 files and 23 MB
  //   per target on 10-29). Point the copy at the original objects instead (alternates), as carryHistory does for a worktree. Config,
  //   refs, packed-refs, HEAD and the index are still copied, so remotes and branches read the same inside the copy
  //   ふつうの clone（.git が dir）では、.git の大半（object・reflog・作業木の記録。10-29 に的 1 本あたり約 1000 file・23 MB）を写さない。
  //   代わりに元の object を参照させる（alternates。作業木で carryHistory がするのと同じ）。config・参照・packed-refs・HEAD・index は
  //   今までどおり写すので、写しの中でも remote と枝は同じに読める
  const gitSkip = new Set(["objects", "logs", "worktrees"].map((d) => join(repo, ".git", d)));
  cpSync(repo, root, { recursive: true, dereference: true, filter: (src) => !SKIP.has(src.split("/").pop() ?? "") && !gitSkip.has(src) });
  const git = (...a: string[]) => spawnSync("git", ["-C", root, ...a], { encoding: "utf-8" });
  const dotgit = join(root, ".git");
  if (existsSync(dotgit) && !lstatSync(dotgit).isDirectory()) {
    //   Worktree (`git worktree add`, .git is a file): the .git file points outside the copy, so make a new repo and carry
    //   the original's history and index into it (below). An empty repo alone left the index empty, and tests that walk files
    //   with `git ls-files` went red only inside the copy (10-04, reported by amate-dev: no-japanese-in-shipped-source /
    //   translation-at-call-time); rebuilding the index from the tracked files lost staged removals (10-05 review)
    //   作業木（`git worktree add`、.git が file）: .git の file は写しの外を指すので、新しい repo を作り、元の履歴と index を運ぶ（下）。
    //   空の repo だけだと index が空で、`git ls-files` で file を歩く試験が写しの中だけ赤になった（10-04、amate-dev の報告:
    //   no-japanese-in-shipped-source・translation-at-call-time）。追跡下の file から index を作り直すと、stage した消しが失われた（10-05 の査読）
    rmSync(dotgit, { force: true });
    git("init", "-q");
    //   Carry the original's history into the copy without copying it: point at the original objects (alternates), and copy refs
    //   (heads, remotes, tags) and HEAD. Without this, tests that read refs/remotes/upstream, git log, diff HEAD or origin/main
    //   went red only inside the copy (10-05, reported by amate-dev: requires upstream-remote, 5 mutations unjudged)
    //   元の履歴を写さずに写しへ運ぶ: 元の object を参照させ（alternates）、参照（heads・remotes・tags）と HEAD を写す。
    //   これが無いと、refs/remotes/upstream・git log・diff HEAD・origin/main を読む試験が写しの中だけ赤になった
    //   （10-05、amate-dev の報告: requires upstream-remote の変異 5 本が判定できなかった）
    carryHistory(repo, root);
  } else if (existsSync(dotgit)) {
    mkdirSync(join(dotgit, "objects", "info"), { recursive: true });
    mkdirSync(join(dotgit, "objects", "pack"), { recursive: true });
    writeFileSync(join(dotgit, "objects", "info", "alternates"), join(realpathSync(join(repo, ".git")), "objects") + "\n");
    //   Without the reflogs, refs/stash would point at a stash with no entries (stash@{0} fails), so drop it, as carryHistory does not carry it.
    //   The copy reads the original's objects: a `git gc --prune=now` in the original while a copy lives can take objects the copy needs
    //   reflog を写さないので、refs/stash は中身の無い stash を指す（stash@{0} が引けない）。carryHistory も写さないので消す。
    //   写しは元の object を読むので、写しが生きている間に元で `git gc --prune=now` をすると、写しの要る object が消えうる
    rmSync(join(dotgit, "refs", "stash"), { force: true });
  } else {
    git("init", "-q");
  }
  git("remote", "set-url", "--push", "origin", "no-push://mutation-clone");
  git("remote", "set-url", "origin", "no-fetch://mutation-clone");
  rmSync(join(dotgit, "worktrees"), { recursive: true, force: true });
  for (const k of ["core.hooksPath", "include.path"]) git("config", "--local", "--unset-all", k);
  //   For dirs that are not copied (node_modules etc.), create a symlink to the original location. If it already exists in the copy (a dir not in SKIP), do not create it.
  //   **Limit**: mutations are not applied outside the copy (applyMutation's realpath guard), but writes by the tests themselves into the linked target (.cache etc.) are not guarded.
  //   If changes to the original are a problem, one way is to add a declaration that copies instead of linking (e.g. copy_dirs) (review of stage 4 part 3)
  //   写さない dir（node_modules など）は、元の場所を指す道を張る。写しにもう在る（SKIP に無い dir）なら張らない。
  //   **限界**: 変異は写しの外に当てない（applyMutation の realpath の守り）が、試験そのものが張った先へ書き込む（.cache など）のは守らない。
  //   元が変わって困るなら、張らずに写す宣言（例: copy_dirs）を足す道がある（段4 その3 の査読）
  const linked: string[] = [];
  for (const d of linkDirs) {
    const src = join(repo, d), dst = join(root, d);
    if (existsSync(src) && !existsSync(dst)) { symlinkSync(realpathSync(src), dst); linked.push(d); }
  }
  //   The links are not the tree's content: an ignore rule like `node_modules/` matches only directories, so git saw each link as an untracked
  //   file and a copy of a copy read as dirty, with no head for the baseline cache (2026-11-20 review of the start-of-run copy). Exclude each
  //   link by its exact path, in the copy only
  //   張った道は木の中身ではない: `node_modules/` の形の無視は dir にしか当たらず、git は道を追跡外の file と見て、写しの写しが「書き換えあり」に
  //   なり、土台の控えの head も取れなかった（2026-11-20、走り始めの写しの査読）。張った道を、写しの中だけで、そのままの道で除外する
  if (linked.length) {
    mkdirSync(join(dotgit, "info"), { recursive: true });
    appendFileSync(join(dotgit, "info", "exclude"), linked.map((d) => "/" + d.replace(/^\/+|\/+$/gu, "")).join("\n") + "\n");
  }
  return { tmp, root };
}

/** Apply the mutation once (replace `find` with `replace` exactly once); false when `find` is absent (it does not land).
 *  find を 1 回だけ replace に置き換える。届かなければ false */
export function applyMutation(root: string, m: Mutation): boolean {
  const p = join(root, m.file);
  if (!existsSync(p)) return false;
  //   If the target is outside the copy (via a symlink etc.), do not apply. Do not let writes inside the copy reach the real one
  //   当て先が写しの外（symlink 越しなど）なら当てない。写しの中の書き込みを本物に届かせない
  const real = realpathSync(p), base = realpathSync(root);
  if (real !== base && !real.startsWith(base + sep)) return false;
  const s = readFileSync(p, "utf-8");
  const i = s.indexOf(m.find);
  if (i < 0) return false;
  writeFileSync(p, s.slice(0, i) + m.replace + s.slice(i + m.find.length));
  return true;
}

/** Build the runner environment (add, remove, expand `${TMP}`).
 *  走らせ役の環境（足す・外す・`${TMP}` の展開） */
export function runnerEnv(r: Runner, tmp: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  //   The tests' temp dir is inside the run's temp dir (tmp/tmp made by copyRepo). It is always removed together with the copy, so even when --early or a timeout
  //   SIGKILLs the tests, the dirs the tests made are not left in the shared $TMPDIR (the contract tests remove them at atexit, but that does not run on SIGKILL.
  //   On the evening of 10-03, 120 --early runs left 87 ratchet-contract-* dirs). If the declaration's env has TMPDIR, that one wins
  //   試験の一時の置き場は、走行の一時の置き場の中（copyRepo が作る tmp/tmp）。写しと一緒に必ず消えるので、--early や時間切れで
  //   試験を SIGKILL しても、試験が作った置き場が共有の $TMPDIR に残らない（契約試験は atexit で消すが SIGKILL では走らない。
  //   10-03 の晩、--early の 120 本で ratchet-contract-* が 87 個残った）。宣言の env が TMPDIR を持てば、そちらが勝つ
  env.TMPDIR = join(tmp, "tmp");
  for (const k of r.unset_env ?? []) delete env[k];
  for (const [k, v] of Object.entries(r.env ?? {})) env[k] = v.split("${TMP}").join(tmp);
  return env;
}

function stopGroup(pid: number | undefined): void { try { if (pid) process.kill(-pid, "SIGKILL"); } catch { /* the group is already gone ／ 組はもう無い */ } }

/** The processes started under pid, however deep, read from the list of pid and parent pid ／ pid の下で起きた過程の全部（何段でも）。pid と親の pid の一覧から読む */
export function descendants(pid: number, table: string): number[] {
  const kids = new Map<number, number[]>();
  for (const l of table.split("\n")) {
    const [p, pp] = l.trim().split(/\s+/).map(Number);
    if (p && pp) kids.set(pp, [...(kids.get(pp) ?? []), p]);
  }
  const out: number[] = [], seen = new Set([pid]);
  for (const todo = [pid]; todo.length;) for (const k of kids.get(todo.pop()!) ?? []) if (!seen.has(k)) { seen.add(k); out.push(k); todo.push(k); }
  return out;
}

/** Stop a child that is still running: its group, and the descendants that moved to a group of their own (a group SIGKILL does not reach those; 2026-12-28).
 *  They are found only while their parents are alive, so what is left by a child that ended by itself is not found here. Without ps, only the group is stopped
 *  まだ走っている子を止める: 子の組と、自分の組へ移った子孫（組への SIGKILL は届かない。2026-12-28）。
 *  親が生きている間しかたどれないので、自分で終わった子が残した過程はここでは見つからない。ps が無ければ組だけを止める */
function stopTree(pid: number | undefined): void {
  const under = pid ? descendants(pid, spawnSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf-8", timeout: 5000 }).stdout ?? "") : [];
  stopGroup(pid);
  for (const p of under) { try { process.kill(p, "SIGKILL"); } catch { /* went with the group ／ 組と一緒に終わった */ } }
}

/** Run the runner inside the copy. The child is started in a new process group; on timeout the whole group gets SIGKILL, and when the child ends the group is cleaned up.
 *  Runs that timed out, could not start, or were killed get an empty JSONL (→ there is no "ran to completion" line, so died). The cause of death is kept in why
 *  写しの中で走らせ役を走らせる。子は新しい過程の組で起こし、時間切れでは組ごと SIGKILL、子が終わったら組を片づける。
 *  時間切れ・起動できない・殺された回は、JSONL を空にする（→ 「走り切った」の行が無いので died）。死因は why に残す */
/** When stopOn is passed, the child's group is stopped as soon as any targeted check comes out fail (speed-up A, stage 4 part 3, 2026-10-03).
 *  A stopped run returns the results so far plus a "ran to completion" line (the count is the number of checks so far), and sets early.
 *  **Results for checks other than the targets are only partial**, so it is not used for the exact verdict (whether only the targets are red) (runOne does not pass it)
 *  stopOn を渡すと、狙った検査のどれかが fail と出た時点で子の組を止める（速くする手 A、段4 その3、2026-10-03）。
 *  止めた回は、そこまでの結果に「走り切った」の行（数はそこまでの検査の数）を足して返し、early を立てる。
 *  **狙い以外の検査の結果は途中までしか無い**ので、exact（狙いだけが赤か）の判定には使わない（runOne が渡さない） */
export function runRunner(root: string, tmp: string, r: Runner, tests: Record<string, { name: string; runner: string }>, runnerId: string, stopOn?: string[]): Promise<Run> {
  return new Promise((resolve) => {
    let out = "", err = "", timedOut = false, settled = false, early = false;
    //   Run only inside the copy (the declaration check rejects places outside the root, but do not go outside via a symlink either)
    //   走らせる場所は写しの中だけ（宣言の検査が根の外を拒むが、symlink 越しにも外へ出さない）
    const cwd = r.cwd ? join(root, r.cwd) : root;
    const realCwd = existsSync(cwd) ? realpathSync(cwd) : "", realRoot = realpathSync(root);
    if (realCwd !== realRoot && !realCwd.startsWith(realRoot + sep)) {
      resolve({ jsonl: "", status: null, signal: null, timedOut: false, why: msg("run.cwd_missing", { cwd: String(r.cwd) }), lines: null });
      return;
    }
    const child = spawn(r.cmd[0], r.cmd.slice(1), { cwd, env: runnerEnv(r, tmp), detached: true, stdio: ["ignore", "pipe", "pipe"] });
    current.pid = child.pid;
    if (child.pid) (current.pids ??= new Set()).add(child.pid);
    groupsChanged();
    //   Read the output as UTF-8 (StringDecoder joins multibyte characters split at chunk boundaries). If each chunk (Buffer) is turned into a string one by one,
    //   ✓, ✗ and Japanese split at the boundaries become replacement characters and that line disappears (the target's ✗ disappears → unjudged; a collateral ✗ disappears → a wrong red).
    //   This form dates from stage 3; ratchetreview measured it in the stage 4 part 3 review by having a child write a split ✗
    //   出力は UTF-8 として読む（StringDecoder が塊の境目で割れた多バイトの字をつなぐ）。塊（Buffer）を 1 つずつ文字列にすると、
    //   ✓・✗・日本語が境目で割れて置き換え文字になり、その行が消える（狙いの ✗ が消えて unjudged、巻き添えの ✗ が消えて誤った red）。
    //   段3 からの形で、段4 その3 の査読で ratchetreview が子に ✗ を割って書かせて実測した
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    const killGroup = () => stopTree(child.pid);
    const timer = setTimeout(() => { timedOut = true; killGroup(); }, r.timeout_s * 1000);
    child.stdout.on("data", (b) => {
      out += b;
      //   Re-translate only when a chunk containing a failure mark (not ok / ✗ / "fail") arrives (not every time)
      //   不合格の印（not ok／✗／"fail"）を含む塊が来た時だけ訳し直す（毎回は訳さない）
      if (stopOn?.length && !early && /not ok|✗|"fail"/.test(String(b)) && stopHit(translateOut(out, r, tests, runnerId).jsonl, stopOn)) {
        early = true;
        killGroup();
      }
    });
    child.stderr.on("data", (b) => { err += b; });
    const finish = (status: number | null, signal: string | null, why = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      current.pid = undefined;
      if (child.pid) current.pids?.delete(child.pid);
      groupsChanged();
      const died = timedOut || (signal !== null && !early) || why !== "";
      const tail = (why || (timedOut ? msg("run.timed_out", { seconds: r.timeout_s }) : "") + (err ? " " + err.slice(-400) : "")).trim();
      const tr = translateOut(out, r, tests, runnerId);
      if (early && !died) {
        //   Stopped run: add a "ran to completion" line with the count so far to the check lines so far
        //   止めた回: そこまでの検査の行に、そこまでの数の「走り切った」を足す
        const rows = tr.jsonl.split("\n").filter((l) => { try { return !JSON.parse(l).done; } catch { return false; } });
        const n = new Set(rows.map((l) => JSON.parse(l).test)).size;
        resolve({ jsonl: rows.concat(JSON.stringify({ done: true, count: n })).join("\n") + "\n", status, signal, timedOut, why: "", lines: tr.lines, early: true });
        return;
      }
      const jsonl = died ? "" : tr.jsonl;
      resolve({ jsonl, status, signal, timedOut, why: died ? tail : "", lines: died ? null : tr.lines, ...(tr.unknownFails?.length && !died ? { unknownFails: tr.unknownFails } : {}), out });
    };
    child.on("error", (e) => finish(null, null, msg("run.cannot_start", { error: e.message })));
    //   When the child ends, clean up the group (grandchildren) before closing the output. Even if grandchildren hold on to the output, do not keep waiting
    //   子が終わったら、組（孫）を片づけてから出力を締める。孫が出力をつかんでいても、待ち続けない
    child.on("exit", (status, signal) => {
      stopGroup(child.pid);
      setTimeout(() => finish(status, timedOut ? "SIGKILL" : signal), 50);
    });
  });
}

/** Run one setup command. Like the way tests are run (runRunner), the child is started in a new group, on timeout the whole group gets SIGKILL,
 *  when the child ends the group (grandchildren) is cleaned up, and it is put in current.pid so that the entry point's signal can stop it.
 *  When this ran with spawnSync, a setup that ignored TERM kept running past the limit and was read as success, grandchildren were left, and Ctrl-C did not work either
 *  (measured by ratchetreview in the stage 4 part 4 review)
 *  setup の命令を 1 つ走らせる。試験の走らせ方（runRunner）と同じく、子を新しい組で起こし、時間切れでは組ごと SIGKILL、
 *  子が終わったら組（孫）を片づけ、current.pid に入れて入口の合図で止められるようにする。
 *  spawnSync で走らせていた頃は、TERM を無視する setup が上限を過ぎても走り続けて成功と読まれ、孫も残り、Ctrl-C も効かなかった
 *  （段4 その4 の査読で ratchetreview が実測） */
function runSetup(cmd: string[], cwd: string, env: NodeJS.ProcessEnv, timeout_s: number): Promise<string | null> {
  return new Promise((resolve) => {
    let out = "", timedOut = false, settled = false;
    const child = spawn(cmd[0], cmd.slice(1), { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    current.pid = child.pid;
    if (child.pid) (current.pids ??= new Set()).add(child.pid);
    groupsChanged();
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    const killGroup = () => stopTree(child.pid);
    const timer = setTimeout(() => { timedOut = true; killGroup(); }, timeout_s * 1000);
    child.stdout.on("data", (b) => { out += b; });
    child.stderr.on("data", (b) => { out += b; });
    const finish = (why: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      current.pid = undefined;
      if (child.pid) current.pids?.delete(child.pid);
      groupsChanged();
      resolve(why);
    };
    child.on("error", (e) => finish(msg("run.cannot_start", { error: e.message })));
    child.on("exit", (status, signal) => {
      stopGroup(child.pid);
      const c = cmd.join(" ");
      setTimeout(() => finish(timedOut ? msg("run.setup_timed_out", { cmd: c, seconds: timeout_s })
        : status !== 0 || signal ? msg("run.setup_failed", { cmd: c, rc: String(status), signal: signal ? " " + signal : "", tail: out.slice(-200) }).trim() : null), 50);
    });
  });
}

/** Inside the copy, check the runner's prerequisites (requires) and run the build (setup). Returns the reason it cannot run (null if it can run).
 *  One mutation (runOne) and the baseline go through the same path
 *  写しの中で、走らせ役の前提（requires）を確かめ、組み立て（setup）を走らせる。走らせられない理由を返す（走らせられるなら null）。
 *  変異 1 本（runOne）と土台（baseline）が同じ道を通る */
/** Why a mutation is not run: an English code for machines and a text for people / 走らせない理由: 機械が読む英語の鍵と、人に見せる文 */
export interface Unrunnable { code: ReasonCode; text: string }

async function prepare(root: string, tmp: string, rid: string, r: Runner): Promise<Unrunnable | null> {
  const cwd = r.cwd ? join(root, r.cwd) : root;
  if (r.requires?.length) {
    //   The key is the runner's name plus the list of requires (do not confuse declarations with the same name but different requires)
    //   鍵は走らせ役の名前と requires の並び（同じ名前で requires が違う宣言を取り違えない）
    const k = rid + "\0" + r.requires.join("\0");
    if (!requiresSeen.has(k)) requiresSeen.set(k, await checkRequires(r.requires, existsSync(cwd) ? cwd : root, runnerEnv(r, tmp)));
    const lack = requiresSeen.get(k)!;
    if (lack.length) return { code: "requires_missing", text: msg("reason.requires_missing", { detail: lack.join(" ／ ") }) };
  }
  //   setup runs every time, inside the copy after the mutation is applied (so it always takes effect even for a mutation that breaks setup's source files. The slowness will be cut later using inputs).
  //   It runs at the repo root (amate's setup is npm run at the root). The limit is the runner's timeout_s.
  //   **Decision**: when a mutation breaks setup's source and the build fails, that is also unjudged (not counted). A mutation caught by the build was not caught by the tests
  //   (same as gitgalaxy not counting mutations rejected by javac, as stillborn). In the stage 4 comparison it is not made red
  //   setup は変異を当てた後の写しの中で、毎回走らせる（setup の元の file を壊す変異でも必ず効く。遅さは後で inputs を使って省く）。
  //   走らせる場所は repo の根（amate の setup は根の npm run）。上限は走らせ役の timeout_s。
  //   **決め**: 変異が setup の元を壊して組み立てが落ちたときも unjudged（数えない）。組み立てが捕まえた変異は試験が捕まえたのではない
  //   （gitgalaxy が javac の拒んだ変異を stillborn として数えないのと同じ）。段4 の比べでは red にしない
  for (const st of r.setup ?? []) {
    const why = await runSetup(st.command, root, runnerEnv(r, tmp), r.timeout_s);
    if (why) return { code: "setup_failed", text: why };
  }
  return null;
}

/** Baseline: run the runner once without applying a mutation, and return per-check results. Mutations that target checks that are not green to begin with
 *  cannot be read as "caught" even if they go red, so they are not applied (in the amate copy there were 3 runners that were not green to begin with, removed by hand. 2026-10-03)
 *  土台: 変異を当てずに走らせ役を 1 回走らせ、検査ごとの結果を返す。元から緑でない検査を狙う変異は、
 *  赤くなっても「捕まえた」と読めないので当てない（amate の写しで、元から緑でない走らせ役が 3 つあり、手で外した。2026-10-03） */
export async function baseline(repo: string, rid: string, decl: { runners: Record<string, Runner>; tests: Record<string, { name: string; runner: string }>; target?: Rec }):
  Promise<{ results: Record<string, string>; done: boolean; why: string; unknownFails?: string[]; out?: string }> {
  const { tmp, root } = copyRepo(repo, (decl.target?.link_dirs as string[] | undefined) ?? []);
  current.tmp = tmp;
  try {
    const lack = await prepare(root, tmp, rid, decl.runners[rid]);
    if (lack) return { results: {}, done: false, why: lack.text };
    const run = await runRunner(root, tmp, decl.runners[rid], decl.tests, rid);
    const out = readOutput(run.jsonl);
    //   The raw output is kept only when the declaration asks for it (slice.base_out), and only from a run that went to completion
    //   生の出力は、宣言が求めるとき（slice.base_out）だけ、走り切った回のものだけを持つ
    const keep = decl.runners[rid].slice?.base_out && out.done && !out.bad.length;
    return { results: out.results, done: out.done && !out.bad.length, why: run.why, ...(run.unknownFails ? { unknownFails: run.unknownFails } : {}), ...(keep ? { out: run.out ?? "" } : {}) };
  } finally {
    await dropCopy(tmp);
    current.tmp = undefined;
  }
}

/** From the baseline, judge whether the mutation may be applied. If it must not be applied, return the reason
 *  土台から、変異を当ててよいかを判じる。当ててはいけないなら理由を返す */
export function baselineBlocks(b: { results: Record<string, string>; done: boolean; why: string }, expectRed: string[]): Unrunnable | null {
  const ja = lang() === "ja";
  if (!b.done) return { code: "baseline_incomplete",
    text: msg("reason.baseline_incomplete", { why: b.why ? (ja ? "（" + b.why.slice(0, 160) + "）" : " (" + b.why.slice(0, 160) + ")") : "" }) };
  const bad = expectRed.filter((t) => b.results[t] !== "pass");
  return bad.length ? { code: "baseline_not_pass",
    text: msg("reason.baseline_not_pass", { checks: bad.map((t) => `${t}=${b.results[t] ?? msg("reason.not_in_output")}`).join(" ") }) } : null;
}

/** One mutation end to end: copy → break → run → judge; the copy is always removed.
 *  変異 1 本: 写す → 壊す → 走らせる → 判じる。写しは必ず消す */
/** One mutation outcome. rc is the runner's exit value (null if it was not run), checks is the number of check lines that appeared in the output
 *  (same meaning as the current harness; for ratchet-form output, checks not in the declaration are counted too), hit is whether any targeted check was fail (null if it did not run),
 *  collateral is the ids of checks other than the targets that became fail. **All of them among the declared checks** (not cut off, but checks outside the declaration do not appear).
 *  The current harness misses some due to cutting off; the new core misses those outside the declaration. Both are lower bounds (review of stage 4 part 1)
 *  変異 1 本の結果。rc は走らせ役の終了値（走らせていなければ null）、checks は出力に出た検査の行の数
 *  （今の器と同じ意味。ratchet の形の出力なら宣言に無い検査も数える）、hit は狙った検査のどれかが fail だったか（走っていなければ null）、
 *  collateral は狙い以外で fail になった検査の id。**宣言の検査のうちの全部**（打ち切らないが、宣言の外の検査は出ない）。
 *  今の器は打ち切りで欠け、新しい芯は宣言の外が欠ける。どちらも下限（段4 その1 の査読） */
/** unrunnable: the reason it could not run (requires missing, setup failed). The result is unjudged (kept apart from both red and hollow; the 6 words of the run record are not changed)
 *  unrunnable: 走らせられなかった理由（requires が足りない・setup が失敗した）。結果は unjudged（赤とも空洞とも分ける。走行の記録の 6 語は変えない） */
/** notApplied: the mutation was not applied (stopped at the --baseline baseline). In the run record, landed and hit are null (written as neither landed nor unlanded)
 *  notApplied: 変異を当てていない（--baseline の土台で止めた）。走行の記録では landed・hit を null にする（届いたとも届かないとも書かない） */
export interface Outcome { result: Result; seconds: number; why?: string; rc: number | null; checks: number; hit: boolean | null; collateral: string[]; early?: boolean; unrunnable?: string; unrunnableCode?: ReasonCode; notApplied?: boolean; sliced?: boolean; slicedNew?: boolean; slicedWide?: boolean; sliceWhy?: string; collateralOut?: string }

//   Remember the result of the requires check per runner (the machine's environment does not change per mutation. upstream-remote looks at the refs in the copy's .git, but they are the same as the original's)
//   requires の確かめの結果を、走らせ役ごとに覚えておく（機械の環境は変異ごとに変わらない。upstream-remote は写しの .git の refs を見るが、元と同じ）
const requiresSeen = new Map<string, string[]>();

type Decl = { runners: Record<string, Runner>; tests: Record<string, { name: string; runner: string }>; target?: Rec };

//   Short scripts (stage 6 B, 2026-10-05). Safety, the same three as the current Python harness (test_mutations.py SLICE, 2026-09-27):
//   ① use a short script only if it runs green to completion without the mutation (checked once per target, in a fresh copy)
//   ② if the short script does not turn the target red, apply again with the whole run ("not caught" is always judged on the whole run)
//   ③ never for exact targets (collateral must be counted on the whole run) or mutations of skip_files. Targets new in this version use it too
//      (speed plan 1, 2026-10-15): the outcome says slicedNew, the record writes sliced_new, and the idle check applies them once on the whole run
//   短い台本（段6 B、2026-10-05）。安全装置は今の Python の器（test_mutations.py の SLICE、2026-09-27）と同じ 3 つ:
//   ① 変異なしで短い台本が緑で走り切るときだけ使う（的ごとに 1 回、新しい写しで確かめる）
//   ② 短い台本で狙いが赤くならなければ、丸ごとで当て直す（「捕まらなかった」は必ず丸ごとで判じる）
//   ③ exact の的（巻き添えは丸ごとで数える）・skip_files への変異には使わない。この版で新しく足した的にも使う（変異試験をさらに速くする案 1、
//      2026-10-15）: 答えに slicedNew を付け、記録は sliced_new と書き、空いている時の点検が丸ごとで 1 回当てて確かめる
/** Per runner and target: whether the short script ran green to completion, and if not, why (P3, carried over from the Python harness's
 *  `_SLICE_WHY`, 2026-09-28: in PR #9, 92 of 201 short scripts failed the pre-check and their reasons could not be counted)
 *  走らせ役と的ごと: 短い台本が緑で走り切ったか、走り切らなければその理由（P3。Python の器の `_SLICE_WHY` から移した。2026-09-28:
 *  PR #9 で 201 本中 92 本が事前確認で落ち、理由が数えられなかった） */
const sliceSeen = new Map<string, { ok: boolean; why?: string; wide?: boolean }>();

//   pristine (2026-11-14, speed design 1): an unmutated copy of a file that makes and runs the short script, beside it under `_pristine_<name>`
//   (the same folder, so the paths it computes from its own place still point at the same tree). Commands name the copy instead of the file
//   pristine（2026-11-14、速くする設計 1）: 短い台本を作り走らせる file の、壊していない写し。隣に `_pristine_<名前>` で置く（同じ folder
//   なので、自分の置き場から求める道は同じ木を指す）。命令はその file の代わりに写しを名指す
export const pristineOf = (f: string): string => join(dirname(f), "_pristine_" + basename(f));
const swapPristine = (how: string[], file: string | undefined): string[] => (file ? how.map((a) => (a === file ? pristineOf(file) : a)) : how);
//   base_out (2026-11-14, speed design 2): the baseline's raw output, put at this path inside the copy before the short script is made, so a
//   runner can build a script for a check that needs every name that ran (the contract runner's whole-run checks) without running everything.
//   Without a baseline output (no --baseline, an old cache) nothing is put and the runner falls back as before
//   base_out（2026-11-14、速くする設計 2）: 土台の生の出力を、台本を作る前に写しの中のこの道に置く。走った全部の名前が要る検査（束ね役の
//   全体の検査）にも、丸ごとを走らせずに台本を作れる。土台の出力が無ければ（--baseline なし・古い控え）何も置かず、今までどおりに戻る
function putBase(root: string, r: Runner, baseOut: string | undefined): void {
  if (baseOut === undefined || !r.slice?.base_out) return;
  const p = join(root, r.slice.base_out);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, baseOut);
}

/** Write the short script inside the copy; null if written, otherwise the reason ／ 写しの中に短い台本を書く。書けたら null、書けなければ理由 */
function makeSlice(root: string, tmp: string, r: Runner, name: string, how: string[]): string | null {
  const cmd = how.map((a) => a.split("{{name}}").join(name));
  const p = spawnSync(cmd[0], cmd.slice(1), { cwd: root, env: runnerEnv(r, tmp), encoding: "utf-8", timeout: 120_000 });
  return p.status === 0 ? null : `slice rc=${p.status}: ${(p.stderr || "").trim().slice(-200)}`;
}

/** One try of ①, in its own fresh copy: write the short script with `how` and run it without a mutation. null if it ran green to
 *  completion with the target, otherwise the reason
 *  ① の 1 回ぶん（そのつど新しい写しで）: `how` で短い台本を書き、変異なしで走らせる。緑で走り切り狙いが出たら null、外れたら理由 */
async function sliceTry(repo: string, rid: string, target: string, decl: Decl, how: string[], pristine?: string, baseOut?: string): Promise<string | null> {
  const r = decl.runners[rid];
  const { tmp, root } = copyRepo(repo, (decl.target?.link_dirs as string[] | undefined) ?? []);
  (current.more ??= new Set()).add(tmp);
  let ok = false;
  let why: string | undefined;
  try {
    const lack = await prepare(root, tmp, rid, r);
    //   With pristine, ① runs the same way runOne will: the unmutated copy sits beside the file and the commands name it, so an extra file
    //   in that folder that turns something red shows up here, before any mutation
    //   pristine のときは runOne と同じ形で ① を走らせる: 壊していない写しを隣に置き、命令はそれを名指す。その folder に file が 1 つ増える
    //   ことで何かが赤くなるなら、変異の前にここで分かる
    if (!lack && pristine) cpSync(join(root, pristine), join(root, pristineOf(pristine)));
    if (!lack) putBase(root, r, baseOut);
    const made = lack ? null : makeSlice(root, tmp, r, decl.tests[target].name, swapPristine(how, pristine));
    if (lack) why = msg("slice.why_setup", { why: lack.text.slice(0, 120) });
    else if (made !== null) why = msg("slice.why_make", { why: made.slice(0, 120) });
    else {
      //   Same condition as the Python harness's `_slice_ok`: rc 0 (any ✗, even of a check not in the declaration, makes it non-zero),
      //   ran to completion, the target came out pass, and every declared check is pass (ratchetreview's review: rc was not checked)
      //   Python の器の `_slice_ok` と同じ条件: rc 0（宣言に無い検査でも ✗ が 1 つあれば 0 でない）・走り切った・狙いが pass で出た・
      //   宣言の検査が全部 pass（ratchetreview の査読: rc を見ていなかった）
      const run = await runRunner(root, tmp, { ...r, cmd: swapPristine(r.slice!.run, pristine) }, decl.tests, rid);
      const out = readOutput(run.jsonl);
      ok = run.status === 0 && out.done && !out.bad.length && out.results[target] === "pass" && Object.values(out.results).every((v) => v === "pass");
      if (!ok) {
        const red = Object.entries(out.results).filter(([, v]) => v !== "pass").map(([t]) => decl.tests[t]?.name ?? t);
        why = red.length ? msg("slice.why_red", { name: red[0].slice(0, 60) })
          : run.status !== 0 || !out.done ? msg("slice.why_unfinished", { rc: String(run.status), tail: (run.why ?? "").trim().slice(-80) })
          : msg("slice.why_target_missing");
      }
    }
  } finally {
    await dropCopy(tmp);
    current.more?.delete(tmp);
  }
  return ok ? null : why ?? "";
}

/** ① Does the short script for this target run green to completion without a mutation? (once per runner and target)
 *  Two tries (2026-11-13): first `cmd` (the narrowest script; for the contract runner, the one targeted test). Only when that does not
 *  run green, and the declaration has `wide_cmd`, the wider script (the test's whole file) is tried once more in another fresh copy,
 *  so nothing the first try left reaches the second. `wide` remembers which one passed; runOne writes the script with that command.
 *  A test that is red alone because it leans on what an earlier test of its file left (12 of 332 target names) thus stays on the
 *  file-wide script instead of falling to the whole run. Without `wide_cmd` nothing changes
 *  ① この的の短い台本が、変異なしで緑で走り切るか（走らせ役と的ごとに 1 回）
 *  2 段（2026-11-13）: まず `cmd`（いちばん狭い台本。契約試験の走らせ役では狙う試験 1 本）。それが緑で走り切らなかったときだけ、宣言に
 *  `wide_cmd` が在れば、広い台本（その試験の file 丸ごと）を別の新しい写しでもう 1 回確かめる（1 段めの残りは 2 段めに届かない）。
 *  どちらで通ったかを `wide` に覚え、runOne は通った方の命令で台本を書く。同じ file の前の試験が残した物に頼り 1 本だけでは赤い試験
 *  （的の名前 332 本中 12 本）が、丸ごとへ落ちずに file の台本に留まる。`wide_cmd` が無い宣言は今までと同じ */
async function sliceOk(repo: string, rid: string, target: string, decl: Decl, wideOnly = false, pristine?: string, baseOut?: string): Promise<{ ok: boolean; why?: string; wide?: boolean }> {
  const k = rid + "\0" + target + (wideOnly ? "\0wide" : "") + (pristine ? "\0pristine:" + pristine : "") + (baseOut !== undefined ? "\0base" : "");
  if (sliceSeen.has(k)) return sliceSeen.get(k)!;
  const sl = decl.runners[rid].slice!;
  let v: { ok: boolean; why?: string; wide?: boolean };
  //   wideOnly (the idle check's confirmation of new targets, 2026-11-13): skip the first try and use only the file-wide script. A runner
  //   without `wide_cmd` gets no short script (the whole run judges, as before)
  //   wideOnly（空いている時の点検が新しい的を確かめる回、2026-11-13）: 1 段めを飛ばし、file 丸ごとの台本だけを使う。`wide_cmd` の無い
  //   走らせ役は短い台本を使わない（今までどおり丸ごとで判じる）
  if (wideOnly) {
    const w = sl.wide_cmd ? await sliceTry(repo, rid, target, decl, sl.wide_cmd, pristine, baseOut) : msg("slice.no_wide");
    v = w === null ? { ok: true, wide: true } : { ok: false, why: w };
    sliceSeen.set(k, v);
    return v;
  }
  const first = await sliceTry(repo, rid, target, decl, sl.cmd, pristine, baseOut);
  if (first === null) v = { ok: true };
  else if (!sl.wide_cmd) v = { ok: false, why: first };
  else {
    const second = await sliceTry(repo, rid, target, decl, sl.wide_cmd, pristine, baseOut);
    v = second === null ? { ok: true, wide: true } : { ok: false, why: msg("slice.why_wide", { why: second, first: first.slice(0, 60) }) };
  }
  sliceSeen.set(k, v);
  return v;
}

/** The failure lines of a run's raw output and the detail lines under them (a line starting with ✗ or "not ok", and the more-indented
 *  lines right after it), capped. Kept only when there is collateral, so the record says why a check other than the aim fell
 *  (2026-12-01: the idle check's whole runs turned 8 exact targets not_exact on 4 collateral checks, and no record held the reason)
 *  生の出力のうち落ちた行とその下の注の行（✗ か "not ok" で始まる行と、すぐ後ろの字下げの深い行）を、上限つきで。巻き添えが在る回だけ残し、
 *  狙い以外の検査がなぜ落ちたかを記録が言えるようにする（2026-12-01: 点検の丸ごとの回で exact の的 8 本が巻き添え 4 本で not_exact になり、
 *  理由はどの記録にも無かった） */
//   first: the names of the collateral checks. Their blocks come before the others (the aim's), so the cap never cuts them for the aim's
//   long note (review, 2026-12-01: the umbrella's note alone can be about 3,600 characters)
//   first: 巻き添えの検査の名前。その塊を他（狙い）の塊より前に置き、狙いの長い注で上限が埋まって切られないようにする
//   （査読、2026-12-01: 傘の注 1 行だけで約 3,600 字になりうる）
export function failExcerpt(out: string, cap = 4000, first: string[] = []): string {
  const blocks: string[][] = [];
  let depth = -1;
  for (const l of out.split("\n")) {
    const ind = l.length - l.trimStart().length;
    if (/^\s*(✗|not ok\b)/.test(l)) { blocks.push([l.trimEnd()]); depth = ind; continue; }
    if (depth >= 0 && l.trim() && ind > depth) { blocks[blocks.length - 1].push(l.trimEnd()); continue; }
    depth = -1;
  }
  const mine = (b: string[]) => first.some((n) => n && b[0].includes(n));
  const t = [...blocks.filter(mine), ...blocks.filter((b) => !mine(b))].map((b) => b.join("\n")).join("\n");
  return t.length > cap ? t.slice(0, cap) + "…" : t;
}

/** Judge one run of the runner for a mutation ／ 変異 1 本について、走らせ役の 1 回の走りを判じる */
export function judgeRun(run: Run, m: Mutation, nameOf: (id: string) => string = (id) => id): Omit<Outcome, "seconds"> {
  const out = readOutput(run.jsonl);
  //   A stopped run was stopped as soon as any targeted check came out fail, so the remaining targeted checks are not in the output.
  //   "Red" means "any targeted check is fail", so judge it red as is (verdict makes it unjudged unless all targeted checks appear.
  //   Found in the amate copy when 15 mutations with 2 or more targeted checks shifted from red → unjudged. 2026-10-03)
  //   止めた回は、狙う検査のどれかが fail と出た時点で止めているので、残りの狙う検査は出力に無い。
  //   「赤」は「狙う検査のどれかが fail」なので、そのまま red と判じる（verdict は狙う検査が全部出ていないと unjudged にする。
  //   amate の写しで、狙う検査が 2 本以上の変異 15 本が red → unjudged にずれて見つかった。2026-10-03）
  const result = run.early && out.done && !out.bad.length && m.expect_red.some((t) => out.results[t] === "fail")
    ? "red" : verdict(out, m.expect_red, Boolean(m.exact));
  const collateral = Object.entries(out.results).filter(([t, r]) => r === "fail" && !m.expect_red.includes(t)).map(([t]) => t);
  const ran = out.done && !out.bad.length;
  const hit = ran ? m.expect_red.some((t) => out.results[t] === "fail") : null;
  const fx = collateral.length && run.out ? failExcerpt(run.out, 4000, collateral.map(nameOf)) : "";
  return { result, rc: run.status, checks: run.lines ?? Object.keys(out.results).length, hit, collateral,
    ...(run.why ? { why: run.why } : {}), ...(run.early ? { early: true } : {}), ...(fx ? { collateralOut: fx } : {}) };
}

export async function runOne(repo: string, m: Mutation, decl: Decl, opt: { early?: boolean; slice?: boolean; wideOnly?: boolean; isNew?: boolean; baseOut?: string } = {}): Promise<Outcome> {
  const t0 = Date.now();
  const { tmp, root } = copyRepo(repo, (decl.target?.link_dirs as string[] | undefined) ?? []);
  current.tmp = tmp;
  (current.more ??= new Set()).add(tmp);
  try {
    const none = { rc: null, checks: 0, hit: null, collateral: [] as string[] };
    if (!applyMutation(root, m)) return { result: "unlanded", seconds: (Date.now() - t0) / 1000, ...none };
    const runnerIds = [...new Set(m.expect_red.map((t) => decl.tests[t]?.runner))];
    if (runnerIds.length !== 1 || !runnerIds[0] || !(runnerIds[0] in decl.runners)) return { result: "unjudged", seconds: (Date.now() - t0) / 1000, ...none };
    const rid = runnerIds[0];
    const lack = await prepare(root, tmp, rid, decl.runners[rid]);
    if (lack) return { result: "unjudged", seconds: (Date.now() - t0) / 1000, ...none, unrunnable: lack.text, unrunnableCode: lack.code };
    const r = decl.runners[rid];
    //   Short script first, if allowed (see the safety notes above sliceOk) ／ 許されるなら先に短い台本（sliceOk の上の安全装置）
    let sliceWhy: string | undefined;
    if (opt.slice && r.slice && !m.exact && m.expect_red.length === 1 && !(r.slice.skip_files ?? []).includes(m.file)
        && decl.tests[m.expect_red[0]]?.name) {
      const pf = (r.slice.pristine ?? []).includes(m.file) ? m.file : undefined;
      const so = await sliceOk(repo, rid, m.expect_red[0], decl, Boolean(opt.wideOnly), pf, opt.baseOut);
      sliceWhy = so.why;
      //   pristine: the unmutated copy is taken from the original repo (the copy's file already carries the mutation)
      //   pristine: 壊していない写しは元の repo から取る（写しの file には変異がもう当たっている）
      if (so.ok && pf) cpSync(join(repo, pf), join(root, pristineOf(pf)));
      if (so.ok) putBase(root, r, opt.baseOut);
      //   Write the script with the command that passed ① (a script that is red without the mutation would count everything as caught)
      //   ① を通った方の命令で台本を書く（変異なしで赤い台本を使うと、何でも「捕まえた」と数える）
      if (so.ok && makeSlice(root, tmp, r, decl.tests[m.expect_red[0]].name, swapPristine(so.wide ? r.slice.wide_cmd! : r.slice.cmd, pf)) === null) {
        const j = judgeRun(await runRunner(root, tmp, { ...r, cmd: swapPristine(r.slice.run, pf) }, decl.tests, rid, m.expect_red), m, (id) => decl.tests[id]?.name ?? id);
        if (j.result === "red") return { ...j, seconds: (Date.now() - t0) / 1000, sliced: true, ...(opt.isNew ? { slicedNew: true } : {}), ...(so.wide ? { slicedWide: true } : {}) };
        //   ② not red on the short script: apply again with the whole run below, after removing the files the short script wrote, so a check
        //   that walks files does not turn red from them rather than from the mutation (P3, carried over from the Python harness; codereview, 2026-09-27)
        //   ② 短い台本で赤くない: 短い台本の書いた file を消してから、下で丸ごとで当て直す（file を歩いて数える検査が、変異でなくその file のせいで
        //   赤くならないように。P3。Python の器から移した。codereview の査読、2026-09-27）
        for (const f of r.slice.files ?? []) rmSync(join(root, f), { force: true });
      }
      //   The pristine copy is not part of the target; the whole run must not see it ／ 壊していない写しは対象の一部でない。丸ごとの回に見せない
      if (pf) rmSync(join(root, pristineOf(pf)), { force: true });
      if (r.slice.base_out) rmSync(join(root, r.slice.base_out), { force: true });
    }
    //   Only mutations that are not exact are stopped early (stopping leaves the collateral known only partially)
    //   早く止めるのは exact でない変異だけ（止めると巻き添えが途中までしか分からない）
    const run = await runRunner(root, tmp, r, decl.tests, rid, opt.early && !m.exact ? m.expect_red : undefined);
    return { ...judgeRun(run, m, (id) => decl.tests[id]?.name ?? id), seconds: (Date.now() - t0) / 1000, ...(sliceWhy ? { sliceWhy } : {}) };
  } finally {
    await dropCopy(tmp);
    current.tmp = undefined;
    current.more?.delete(tmp);
  }
}

export function loadLedger(repo: string, dir: string): { target: Rec; runners: Record<string, Runner>; tests: Record<string, { name: string; runner: string }>; mutations: Mutation[]; promises?: Rec } {
  //   resolve, not join: an absolute `dir` is a ledger kept outside the system's repo (req-lists' systems/<name>/ledger; 2026-12-07)
  //   join でなく resolve: 絶対の `dir` は、システムの repo の外に置いた台帳（req-lists の systems/<名>/ledger。2026-12-07）
  const at = resolve(repo, dir);
  const rd = (f: string) => JSON.parse(readFileSync(join(at, f), "utf-8"));
  //   Read the promises (promises.json) if present. Without reading it, every check and mutation that points at a promise becomes "not in the promises"
  //   (ratchet's own ledger has no promises file; it first surfaced with amate's ledger. Stage 4 part 3, 2026-10-03)
  //   約束（promises.json）は在れば読む。読まないと、約束を指す検査と変異が全部「約束に無い」になる
  //   （ratchet 自身の台帳には約束の file が無く、amate の台帳で初めて表に出た。段4 その3、2026-10-03）
  const hasPromises = existsSync(join(at, "promises.json"));
  //   amate's ledger layout (runners.json is a list of rows, there is no target.json) is translated at the entry point when read (10-04; previously converted by hand).
  //   If any row cannot be translated, stop (do not read by guessing)
  //   amate の台帳の置き場（runners.json が行の並び、target.json が無い）は、入口で訳して読む（10-04。もとは手で変換していた）。
  //   訳せない行があれば止める（推測で読まない）
  const runners = rd("runners.json");
  if (isAmateLedger(repo, dir, runners)) {
    const a = fromAmateLedger(repo, { runners, tests: rd("tests.json"), mutations: rd("mutations.json"), ...(hasPromises ? { promises: rd("promises.json") } : {}) });
    if (a.problems.length) throw new KeyedError("amate.untranslatable", { n: a.problems.length, problems: a.problems.slice(0, 5).join(" ／ ") });
    const { problems: _p, ...decl } = a;
    return decl as never;
  }
  //   A target without a key gets one from its content, with the same formula as ratchet's own ledger (mutKey). Without a key the run records
  //   carry key null and the report joins nothing: CardDemo's ledger ran all 34 targets and the report showed 0 (G3-1, 2026-10-10)
  //   鍵の無い的には、中身から ratchet 自身の台帳と同じ式（mutKey）で鍵を作る。鍵が無いと走行の記録の鍵が null になり、報告が何も結べない:
  //   CardDemo の台帳で 34 本を走らせ、報告は 0 本と出た（G3-1、2026-10-10）
  const mutations = (rd("mutations.json") as Mutation[]).map((m) => (m.key ? m : { ...m, key: mutKey(m as never) }));
  //   `{ledger}` in a runner's command is the ledger's folder, so a script kept beside an outside ledger is found from the copy it runs in
  //   走らせ役の cmd の `{ledger}` は台帳の置き場。外に置いた台帳の隣の台本を、走る写しの中から見つけるため
  for (const v of Object.values(runners as Record<string, unknown>))
    if (v && typeof v === "object" && Array.isArray((v as Runner).cmd))
      (v as Runner).cmd = (v as Runner).cmd.map((x) => (typeof x === "string" ? x.split("{ledger}").join(at) : x));
  return { target: rd("target.json"), runners, tests: rd("tests.json"), mutations,
    ...(hasPromises ? { promises: rd("promises.json") } : {}) };
}
