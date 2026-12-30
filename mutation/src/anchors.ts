// Anchors: known-answer targets checked before every mutation run (P1 of the plan to retire the Python harness, 2026-10-05).
// 錨: 変異を当てる回の前に毎回確かめる、答えの決まった的（Python の器を退かせる計画の P1、2026-10-05）。
//
// The harness tests itself (its own code is a mutation target judged by the same contract tests), which closes the loop but shares one blind
// spot: a harness that always says red also says red for mutations of itself. Anchors sit outside that loop. Their answers come from how the
// fake repo is built (`data/anchors.json`), so checking them needs no further anchor: a person can read the targets in a few minutes.
// 器は自分を試す（器のコードも変異の対象で、同じ契約試験が判じる）ので輪は閉じるが、同じ盲点を共有する: 「いつも赤」の器は、
// 自分への変異にも赤と言う。錨はその輪の外に置く。答えは作り物の repo の作り（`data/anchors.json`）で決まるので、
// 錨を確かめるのに別の錨は要らない: 人が的を数分で読める。
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { current, type Mutation, type Outcome, type Runner } from "./runner.ts";

export interface AnchorSet {
  files: Record<string, string>;
  runners: Record<string, Runner>;
  tests: Record<string, { name: string; runner: string }>;
  anchors: { id: string; mutation: Mutation; want: Outcome["result"] }[];
}
export interface AnchorOpt { early?: boolean }
type RunOne = (repo: string, m: Mutation, decl: { runners: Record<string, Runner>; tests: Record<string, { name: string; runner: string }> }, opt: AnchorOpt) => Promise<Outcome>;

export const ANCHORS_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "anchors.json");

/** An anchor's content fingerprint: the first 16 hex characters of the sha256 of a canonical JSON of what decides its answer: the mutation,
 *  the targeted checks and their runners, and the fake files it touches (the mutated file and the files the runners' commands name).
 *  The anchor ledger keeps it, so weakening an anchor without changing its id or answer (e.g. pointing it at another runner) shows up as a
 *  ledger change too (ratchetreview review, 10-05). Only this anchor's own pieces go in, so adding an anchor leaves the others' prints as they are
 *  錨の中身の指紋: 答えを決めるもの（変異・狙う検査とその走らせ役・触る作り物の file —— 変異を当てる file と走らせ役の命令が名指す file）の
 *  正規化した JSON の sha256 の頭 16 字。錨の台帳が持つので、id と答えを変えずに中身で弱める（別の走らせ役に向ける等）のも台帳の変更として
 *  出る（ratchetreview の査読、10-05）。その錨の部品だけを入れるので、錨を足してもほかの錨の指紋は変わらない */
export function anchorPrint(set: AnchorSet, id: string): string | null {
  const a = set.anchors.find((x) => x.id === id);
  if (!a) return null;
  const tests = Object.fromEntries(a.mutation.expect_red.map((t) => [t, set.tests[t] ?? null]));
  const rids = [...new Set(Object.values(tests).map((t) => t?.runner).filter((x): x is string => !!x))].sort();
  const runners = Object.fromEntries(rids.map((r) => [r, set.runners[r] ?? null]));
  const names = new Set([a.mutation.file, ...rids.flatMap((r) => set.runners[r]?.cmd ?? [])]);
  const files = Object.fromEntries([...names].filter((f) => f in set.files).sort().map((f) => [f, set.files[f]]));
  const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object"
    ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v);
  const body = JSON.stringify(canon({ mutation: a.mutation, want: a.want, tests, runners, files }));
  return createHash("sha256").update(body, "utf8").digest("hex").slice(0, 16);
}

/** One row of the anchor ledger (`data/anchors-ledger.json`) ／ 錨の台帳の 1 行 */
export interface AnchorRow { id: string; want: string; print: string }

/** Where the anchor set differs from its ledger; empty when they agree. An anchor may be added, but then it is listed too, so removing one,
 *  changing its answer or changing its content always shows as a change of the ledger. A name used twice is reported
 *  錨の組と台帳の違い。合えば空。足すのは自由だが台帳にも載せる。外す・答えを変える・中身を変えるのは、必ず台帳の変更として見える。同じ名が 2 度在れば知らせる */
export function againstLedger(rows: AnchorRow[], set: AnchorSet): string[] {
  if (!rows.length) return ["the anchor ledger is empty"];
  const out: string[] = [];
  for (const [where, ids] of [["targets", set.anchors.map((a) => a.id)], ["ledger", rows.map((r) => r.id)]] as const)   // the checks below read the first of a name only / 下の比べは同じ名の 1 本目しか見ない
    for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) out.push(`${id}: listed twice in the ${where}`);
  for (const r of rows) {
    const a = set.anchors.find((x) => x.id === r.id);
    if (!a) out.push(`${r.id}: removed`);
    else if (a.want !== r.want) out.push(`${r.id}: answer ${r.want} -> ${a.want}`);
    else if (anchorPrint(set, r.id) !== r.print) out.push(`${r.id}: content changed`);
  }
  for (const a of set.anchors) if (!rows.some((r) => r.id === a.id)) out.push(`${a.id}: not in the ledger`);
  return out;
}

/** Read the anchor set (the default is the one shipped with the core) ／ 錨の組を読む（既定は芯と一緒に配るもの） */
export function loadAnchors(path = ANCHORS_PATH): AnchorSet {
  return JSON.parse(readFileSync(path, "utf-8")) as AnchorSet;
}

/** Apply every anchor with `runOne` (and the run's options) in a fresh fake repo and return the anchors whose result differs from the answer (empty: all hold).
 *  An empty anchor list is itself a mismatch (no anchors would read as "all hold")
 *  錨を全部、作り物の repo に `runOne` で当て、答えと違った錨を返す（空なら全部合う）。
 *  錨の並びが空なのもそれ自体を食い違いとする（錨が無いと「全部合う」と読めてしまう） */
export async function checkAnchors(runOne: RunOne, set: AnchorSet = loadAnchors(), opt: AnchorOpt = {}): Promise<{ id: string; want: string; got: string }[]> {
  if (!set.anchors?.length) return [{ id: "(none)", want: "at least one anchor", got: "0" }];
  const repo = mkdtempSync(join(tmpdir(), "ratchet-anchors-"));
  //   Held in current.more so that stopping the entry point removes the fake repo too (otherwise a signal during the anchors leaves it behind)
  //   current.more に載せて、入口を止めたときに作り物の repo も消す（載せないと、錨の途中の合図で残る）
  (current.more ??= new Set()).add(repo);
  try {
    for (const [f, text] of Object.entries(set.files)) {
      mkdirSync(dirname(join(repo, f)), { recursive: true });
      writeFileSync(join(repo, f), text);
    }
    spawnSync("git", ["-C", repo, "init", "-q"]);
    const out: { id: string; want: string; got: string }[] = [];
    for (const a of set.anchors) {
      //   With the run's own options, so that the paths the real run takes (early stop) are the ones checked ／ その回と同じ選択肢で。本番が通る道（早止め）を確かめるため
      const o = await runOne(repo, a.mutation, { runners: set.runners, tests: set.tests }, opt);
      if (o.result !== a.want) out.push({ id: a.id, want: a.want, got: o.result });
    }
    return out;
  } finally {
    rmSync(repo, { recursive: true, force: true });
    current.more?.delete(repo);
  }
}
