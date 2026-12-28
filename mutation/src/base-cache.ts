// Reusing the baseline across runs of the same version (P1 of the plan to retire the Python harness, 2026-10-05; the Python harness's `--base-cache`).
// 同じ版の走行のあいだ土台を使い回す（Python の器を退かせる計画の P1、2026-10-05。Python の器の `--base-cache`）。
//
// The idle check applies a batch of targets at a time to the same version, so measuring the baseline every batch is waste. The key is the
// HEAD and a clean working tree only (as in the Python harness): it is meant for the idle check's own tree, which is reset and cleaned every
// time. Ignored files, the node version and environment variables are not in the key, so do not use it in a working tree.
// 空いている時の点検は、同じ版に何束も当てるので、束ごとに土台を測るのは無駄。鍵は HEAD と作業木に汚れが無いことだけ（Python の器と同じ）:
// 毎回 reset と clean をする点検の木で使う前提。無視された file・node の版・環境変数は鍵に入らないので、作業木では使わない。
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

export type Base = { results: Record<string, string>; done: boolean; why: string; unknownFails?: string[]; out?: string };

/** The version to key on: HEAD, or null when the working tree has changes (then nothing is reused or saved)
 *  鍵にする版: HEAD。作業木に汚れがあれば null（使い回しも書き込みもしない）
 *  With `from` (the repository a run's copy was made from), a tracked symlink that is a plain file or folder in the copy is not a change: the
 *  copy holds what the link points to (copyRepo). It has to be unchanged in `from` / `from`（走行の写しの元の repo）を渡すと、追跡中の symlink が
 *  写しでふつうの file か folder になっているのは変更と数えない（写しは先の中身を持つ。copyRepo）。元でその symlink に変更が無いときだけ */
export function headOfTree(repo: string, from?: string): string | null {
  const git = (at: string, ...a: string[]) => spawnSync("git", ["-C", at, ...a], { encoding: "utf-8", maxBuffer: 1 << 28 });
  const head = git(repo, "rev-parse", "HEAD"), st = git(repo, "status", "--porcelain", "--no-renames", "-z");
  if (head.status !== 0 || st.status !== 0) return null;
  const changed = st.stdout.split("\0").filter(Boolean);
  if (changed.length) {
    if (!from) return null;
    const ls = git(repo, "ls-files", "-s", "-z");
    const links = new Set(ls.stdout.split("\0").filter((l) => l.startsWith("120000 ")).map((l) => l.slice(l.indexOf("\t") + 1)));
    //   A link to a folder shows as deleted (" D link") plus a new folder ("?? link/") / folder への symlink は、消えた 1 行と新しい folder の 1 行に見える
    const names = changed.map((l) => ({ how: l.slice(0, 2), name: l.slice(3).replace(/\/$/u, "") }));
    if (!names.every((x) => [" T", " D", "??"].includes(x.how) && links.has(x.name))) return null;
    const there = git(from, "status", "--porcelain", "-z", "--", ...new Set(names.map((x) => `:(literal)${x.name}`)));
    if (there.status !== 0 || there.stdout) return null;
  }
  return head.stdout.trim() || null;
}

/** Baselines measured on `head` for every runner in `rids`, or null (another version, unreadable, or a runner missing: measure again)
 *  `head` で測った、`rids` の走らせ役全部の土台。違う版・読めない・走らせ役が足りないなら null（測り直す） */
export function loadBaseCache(path: string, head: string | null, rids: string[]): Map<string, Base> | null {
  if (!head) return null;
  let c: { head?: string; runners?: Record<string, Base> };
  try { c = JSON.parse(readFileSync(path, "utf-8")); } catch { return null; }
  if (c.head !== head || !c.runners || !rids.every((r) => r in c.runners!)) return null;
  return new Map(rids.map((r) => [r, c.runners![r]]));
}

/** Save the baselines, only when every one ran to completion with every check pass (reusing a red baseline would block the next batch too)
 *  土台を書く。全部が走り切り、全部の検査が pass のときだけ（赤い土台を使い回すと、次の束も当てられない） */
export function saveBaseCache(path: string, head: string | null, bases: Map<string, Base>): boolean {
  if (!head || !bases.size) return false;
  for (const b of bases.values()) if (!b.done || Object.values(b.results).some((v) => v !== "pass")) return false;
  const tmp = path + ".tmp";
  writeFileSync(tmp, JSON.stringify({ head, runners: Object.fromEntries(bases) }));
  renameSync(tmp, path);
  return true;
}
