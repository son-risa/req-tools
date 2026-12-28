// The last result of every mutation target, kept in the repository that owns the ledger (2026-12-26).
// A full run is split into shards on CI; these parts choose each shard's targets, put the shards' results together, and compare the kept
// summary with today's ledger. Only keys, result words and seconds are kept: no code, no test name, no text of a target.
// どの的を最後に当てて、どうだったかを、台帳の在る repo に残す（2026-12-26）。通しの走行は CI で分割して走らせる。ここには、
// 分割ごとの的の選び・分割した結果のまとめ・残した要約といまの台帳の照らし が在る。残すのは鍵と結果の語と秒だけ（コードも試験の名も的の文も書かない）。
import { failsRun, isEquivalent, mutKey } from "./ledger.ts";

export interface Row { key?: string; equivalent?: unknown; [k: string]: unknown }
/** One shard's `--result-json` / 分割 1 つの `--result-json` */
export interface Shard { name: string; head: string | null; results: Record<string, string>; seconds?: Record<string, number> }
export interface Summary {
  last_full_run: { date: string; commit: string; tool: string; os: string; run: string;
    targets: number; red: number; survived: number; equivalent: number; not_judged: number };
  results: Record<string, string>;
  /** Key → seconds the target took, its build included. Only what the shards said: shards of an older tool have none
   *  鍵 → その的にかかった秒（build を含む）。分割した結果に在った物だけ（古い道具の結果には無い） */
  seconds?: Record<string, number>;
}

/** The keys of shard i of n (from 1), dealt in turn so that every target is in exactly one shard. null: not a shard
 *  n 個のうち i 番目（1 から）の分割の鍵。順に配るので、どの的もちょうど 1 つの分割に入る。null は分割の指定として読めない */
export function shardKeys(rows: Row[], spec: string): string[] | null {
  const m = /^(\d+)\/(\d+)$/.exec(spec);
  if (!m) return null;
  const i = Number(m[1]), n = Number(m[2]);
  if (i < 1 || i > n) return null;
  return rows.filter((_, k) => k % n === i - 1).map((r) => r.key as string);
}

/** The key kept in the summary: always made from the target's content. The ledger's own key can be a hand-written id (amate's), which stays
 *  the same when the content changes, and then an old result would pass for today's
 *  要約に残す鍵。いつも的の中身から作る。台帳の鍵は手書きの番号のことがあり（amate）、中身を直しても変わらないので、古い結果がいまの物に見える */
export function keptKey(row: Row): string {
  const { key: _k, ...content } = row;
  return mutKey(content as never);
}

/** The word kept for a run's result. The reason a target could not be judged stays after the colon
 *  走行の結果を、残す語にする。判定できなかった的は、元の語を「:」の後ろに残す */
export function wordOf(row: Row, result: string): string {
  if (result === "red") return "red";
  if (result === "not_red") return isEquivalent(row) ? "equivalent" : "survived";
  return `not_judged:${result}`;
}

export type Problem = { code: "head_unknown" | "heads_differ" | "unknown_key" | "twice" | "missing"; n: number; at: string };

/** Put the shards together. Any problem means the shards are not one full run of this ledger, so there is no summary
 *  分割した結果を 1 つにまとめる。1 つでも食い違いがあれば、この台帳の 1 回の通しとは言えないので、要約は作らない */
export function mergeShards(rows: Row[], shards: Shard[], head: string, about: { date: string; tool: string; os: string; run: string }):
  { problems: Problem[]; summary: Summary | null; attention: { index: number; key: string; word: string }[] } {
  const problems: Problem[] = [];
  const add = (code: Problem["code"], hit: string[]) => { if (hit.length) problems.push({ code, n: hit.length, at: hit.slice(0, 3).join(" ") }); };
  add("head_unknown", shards.filter((s) => !s.head).map((s) => s.name));
  add("heads_differ", shards.filter((s) => s.head && s.head !== head).map((s) => s.name));
  const known = new Set(rows.map((r) => r.key));
  const got = new Map<string, string>();
  const twice: string[] = [], unknown: string[] = [];
  for (const s of shards) for (const [k, v] of Object.entries(s.results)) {
    if (!known.has(k)) unknown.push(k);
    else if (got.has(k)) twice.push(k);
    else got.set(k, v);
  }
  add("unknown_key", unknown);
  add("twice", twice);
  add("missing", rows.map((r) => r.key as string).filter((k) => !got.has(k)));
  if (problems.length) return { problems, summary: null, attention: [] };
  const attention: { index: number; key: string; word: string }[] = [];
  const n = { red: 0, survived: 0, equivalent: 0, not_judged: 0 };
  const words: [string, string][] = rows.map((r, index) => {
    const key = r.key as string, result = got.get(key)!, word = wordOf(r, result);
    n[word.split(":")[0] as keyof typeof n]++;
    if (failsRun(r, result)) attention.push({ index, key, word });
    return [keptKey(r), word];
  });
  const took = new Map(shards.flatMap((s) => Object.entries(s.seconds ?? {})));
  const seconds = rows.flatMap((r): [string, number][] => (took.has(r.key!) ? [[keptKey(r), took.get(r.key!)!]] : []));
  //   Sorted by key: moving a target in the ledger does not change this file / 鍵の順に並べる。台帳の中で的を動かしても、この file は変わらない
  const byKey = (a: [string, unknown], b: [string, unknown]): number => (a[0] < b[0] ? -1 : 1);
  words.sort(byKey);
  seconds.sort(byKey);
  return { problems, attention, summary: {
    last_full_run: { date: about.date, commit: head, tool: about.tool, os: about.os, run: about.run, targets: rows.length, ...n },
    results: Object.fromEntries(words),
    ...(seconds.length ? { seconds: Object.fromEntries(seconds) } : {}),
  } };
}

/** Today's ledger against the kept summary: a target whose content changed has a new key, so it counts as having no record
 *  いまの台帳と残した要約を照らす。中身の変わった的は鍵が変わるので「記録なし」に数える */
export function compareLedger(rows: Row[], results: Record<string, string>):
  { all: number; none: string[]; gone: number; count: Record<"red" | "survived" | "equivalent" | "not_judged", number> } {
  const count = { red: 0, survived: 0, equivalent: 0, not_judged: 0 };
  const none: string[] = [];
  const keys = new Set<string>();
  for (const r of rows) {
    const key = keptKey(r);
    keys.add(key);
    let kind = (Object.hasOwn(results, key) ? results[key] : "").split(":")[0];
    //   Whether a target that stayed green is a survivor is decided by today's declaration, which is not part of the key
    //   緑のままだった的が生き残りかどうかは、いまの宣言で決める（宣言は鍵に入らない）
    if (kind === "survived" || kind === "equivalent") kind = isEquivalent(r) ? "equivalent" : "survived";
    if (Object.hasOwn(count, kind)) count[kind as keyof typeof count]++;
    else none.push(key);
  }
  return { all: rows.length, none, gone: Object.keys(results).filter((k) => !keys.has(k)).length, count };
}
