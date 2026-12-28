#!/usr/bin/env node
// Decide whether a repository's mutation targets need a run today: all of them, the changed ones, or none.
// repo の変異試験の的を今日走らせるかを決める: 全部・変わった的だけ・走らせない。
//   node mutation/bin/mutation-due.ts --out <file> [--repo <path>] [--ledger <dir>] [--since <commit>] [--results <file>]
//   node mutation/bin/mutation-due.ts --out <file> --changed-only --since <commit> [--repo <path>] [--ledger <dir>]
//       --out      the keys to run, one per line, for `run-mutation.ts --only-keys` (every key for a full run, none when nothing is due)
//                  走らせる鍵を 1 行 1 つで書く（全部のときは全部の鍵、走らせないときは空）
//       --since    the version judged last. Without it, or when git does not know it, changes are counted from the last full run
//                  前に判じた版。無いとき・git が知らないときは、最後の通しの走行から数える
//       --results  the kept results of the last full run (default: mutation_results.json in the ledger's folder)
//                  最後の通しの結果（既定は台帳の folder の mutation_results.json）
//       --changed-only  for a pull request: only the targets that changed since it left --since (their common ancestor), however many, and
//                  without the kept results. A version git does not know is then an error, not a full run
//                  PR のため: --since と分かれた所（共通の先祖）から変わった的だけを出す。何本でも全部には広げず、残した結果も見ない。
//                  git が知らない版は、全部にせず誤りにする
//   Under GitHub Actions `mode` (full, partial or none) and `count` go to GITHUB_OUTPUT. The clone needs its history (fetch-depth: 0).
//   GitHub Actions では `mode`（full・partial・none）と `count` を GITHUB_OUTPUT に足す。clone には履歴が要る（fetch-depth: 0）。
//   Exit code 0: decided. 2: could not decide, and nothing was written / 終了値 0 は決めた。2 は決められず、何も書いていない
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { msg } from "../src/messages.ts";
import { decide, decideSince, testFiles, type Due, type DueTarget, type Since } from "../src/mutation-due.ts";
import { keptKey, type Row, type Summary } from "../src/mutation-results.ts";
import { loadLedger } from "../src/runner.ts";
import { rowsAt } from "../src/select.ts";
import { ledgerDirIn } from "../src/target.ts";

const args = process.argv.slice(2);
const stop = (text: string): never => { console.error(text); process.exit(2); };
const opt = (name: string): string => {
  const i = args.indexOf(name);
  if (i < 0) return "";
  const v = args[i + 1];
  if (v === undefined || v.startsWith("--")) stop(msg("run.need_value", { name }));
  args.splice(i, 2);
  return v;
};
const repo = resolve(opt("--repo") || "."), out = opt("--out"), since = opt("--since"), results = opt("--results");
let ledger = opt("--ledger");
const only = args.includes("--changed-only");
if (only) args.splice(args.indexOf("--changed-only"), 1);
if (!out || args.length || (only && (!since || results))) stop(msg("due.usage"));

const git = (...a: string[]): string => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
const list = (s: string): string[] => s.split("\0").filter(Boolean);
/** The full name of a commit this clone has, or null / この clone に在る commit の番号。無ければ null */
const commitOf = (name: unknown): string | null => {
  if (typeof name !== "string" || !/^[0-9a-f]{7,40}$/.test(name)) return null;
  try { return git("rev-parse", "--verify", "--quiet", `${name}^{commit}`).trim(); } catch { return null; }
};
//   --relative: names from --repo, as the ledger and ls-files give them, also when it is a folder below the root
//   --relative: 道は --repo から書く。台帳と ls-files の書き方と同じで、--repo が根より下の folder のときも合う
const changedSince = (commit: string): Set<string> => new Set(list(git("diff", "--name-only", "--relative", "--no-renames", "-z", commit, "HEAD")));
/** The targets the ledger held at `commit` (none there: every target counts as new)
 *  `commit` の版の台帳に在った的（台帳が無ければ、どの的も新しい的に数える） */
const heldAt = (commit: string, dir: string): string[] => (rowsAt(repo, commit, dir) ?? []).map(keptKey);

/** The daily rule: the last full run and the version judged last / 毎日の決まり: 最後の通しの走行と、前に判じた版から決める */
function daily(targets: DueTarget[], dir: string): Due {
  const from = results ? resolve(results) : join(dir, "mutation_results.json");
  let full: Since | null = null, days = 0;
  if (results || existsSync(from)) {
    const s = JSON.parse(readFileSync(from, "utf8")) as Summary;
    const commit = commitOf(s.last_full_run?.commit), at = Date.parse(String(s.last_full_run?.date));
    if (commit && !Number.isNaN(at)) {
      full = { files: changedSince(commit), known: new Set(Object.keys(s.results)) };
      days = Math.floor((Date.now() - at) / 864e5);
    } else console.log(msg("due.no_commit", { commit: String(s.last_full_run?.commit ?? "?") }));
  }
  let last: Since = full ?? { files: new Set(), known: new Set() };
  const before = since ? commitOf(since) : null;
  if (since && !before) console.log(msg("due.no_since", { commit: since }));
  if (before && full) {
    //   A target already in the ledger then was run then, even if its result is not kept yet ／ その版の台帳に在った的は、結果をまだ残して
    //   いなくても、そのとき走らせてある
    //   Only that ledger's targets: one that was away then and is back now was not run on what changed meanwhile
    //   数えるのはその版の台帳の的だけ: そのとき外れていて今戻った的は、間に変わった物には当てていない
    const held = heldAt(before, dir);
    last = { files: changedSince(before), known: held.length ? new Set(held) : full.known };
  }
  return decide(targets, full, last, days);
}

try {
  ledger ||= ledgerDirIn(repo);
  const dir = resolve(repo, ledger);
  const rows = loadLedger(repo, ledger).mutations as unknown as Row[];
  //   Not from loadLedger: the reader drops the `file` some ledgers give for a test / loadLedger の答えは使わない: 試験の行の `file` が落ちる
  const tests = JSON.parse(readFileSync(join(dir, "tests.json"), "utf8"));
  const byId: Record<string, { name?: string; file?: string }> = tests.tests ?? tests;
  const files = list(git("ls-files", "-z"));
  const texts = new Map<string, string>();
  const read = (f: string): string => {
    if (!texts.has(f)) { let t = ""; try { t = readFileSync(join(repo, f), "utf8"); } catch { /* a submodule, or a link to nothing */ } texts.set(f, t); }
    return texts.get(f) as string;
  };
  const found = new Map<string, string[]>();
  const filesOf = (id: string): string[] => {
    if (!found.has(id)) found.set(id, testFiles(byId[id] ?? {}, files, read));
    return found.get(id) as string[];
  };
  const targets: DueTarget[] = rows.map((r) => {
    const at = ((r.expect_red as string[] | undefined) ?? []).map(filesOf);
    return { key: r.key as string, kept: keptKey(r), files: [String(r.file), ...at.flat()], anyTest: at.some((x) => x.length === 0) };
  });

  let d: Due;
  if (only) {
    const at = commitOf(since);
    if (!at) throw new Error(msg("due.only_since", { commit: since }));
    const left = git("merge-base", at, "HEAD").trim();
    d = decideSince(targets, { files: changedSince(left), known: new Set(heldAt(left, dir)) });
  } else d = daily(targets, dir);
  writeFileSync(out, d.keys.map((k) => k + "\n").join(""));
  try {
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `mode=${d.mode}\ncount=${d.keys.length}\n`);
  } catch (e) { rmSync(out, { force: true }); throw e; }
  console.log(msg(`due.${d.mode}`, { n: d.keys.length, total: d.total, why: msg(`due.why_${d.why}`, { changed: d.changed, total: d.total, days: d.days, commit: since }) }));
  const lost = targets.filter((t) => t.anyTest).length;
  if (lost) console.log(msg("due.no_file", { n: lost }));
} catch (e) { stop(msg("due.failed", { error: (e as Error).message })); }
