#!/usr/bin/env node
// Keep the last result of every mutation target in the ledger's own folder (mutation_results.json).
// 変異試験の的ごとの最後の結果を、台帳の folder（mutation_results.json）に残す。
//   node mutation/bin/mutation-results.ts pick  --shard <i>/<n> --out <file> [--repo <path>] [--ledger <dir>]
//       write shard i's keys, one per line, for `run-mutation.ts --only-keys` / 分割 i の鍵を 1 行 1 つで書く
//   node mutation/bin/mutation-results.ts merge --out <file> --tool <commit> --run <url> [--date <YYYY-MM-DD>] [--os <name>] <result.json> …
//       put the shards' `--result-json` files together. Unless they are one full run of the ledger at HEAD, write nothing (exit code 2).
//       Exit code 1: written, and some target survived, could not be judged, or turned red though declared equivalent (each is printed)
//       分割の `--result-json` を 1 つにまとめる。HEAD の台帳の 1 回の通しでなければ何も書かない（終了値 2）。
//       終了値 1 は、書いたうえで、生き残りか、判定できない的か、動きが変わらないと宣言したのに赤い的が在る（1 本ずつ出す）
//       Keep the key files, the results and this tool outside the target repository: a file added there is an uncommitted change, and the
//       results then cannot say which commit they ran on ／ 鍵の file・結果・この道具は、対象の repo の外に置く。中に置くと「commit して
//       いない変更」になり、結果がどの commit で走ったかを言えなくなる
//   node mutation/bin/mutation-results.ts check [--file <file>]
//       count the ledger's targets with and without a result / 台帳の的を、結果の在る・無いで数える
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { headOfTree } from "../src/base-cache.ts";
import { msg } from "../src/messages.ts";
import { compareLedger, mergeShards, shardKeys, type Row, type Shard, type Summary } from "../src/mutation-results.ts";
import { loadLedger } from "../src/runner.ts";
import { ledgerDirIn } from "../src/target.ts";

const [command, ...args] = process.argv.slice(2);
const stop = (text: string): never => { console.error(text); process.exit(2); };
const opt = (name: string): string => {
  const i = args.indexOf(name);
  if (i < 0) return "";
  const v = args[i + 1];
  if (v === undefined || v.startsWith("--")) stop(msg("run.need_value", { name }));
  args.splice(i, 2);
  return v;
};
const need = (name: string): string => opt(name) || stop(msg("run.need_value", { name }));
const isMap = (v: unknown): v is Record<string, string> =>
  !!v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((x) => typeof x === "string");
const readJson = (path: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(readFileSync(path, "utf8"));
    if (!isMap(v?.results)) throw new Error("no `results`");
    return v;
  } catch (e) { return stop(msg("results.unreadable", { path, error: (e as Error).message })); }
};
/** Written beside it, then renamed: a stopped run never leaves half a file / 隣に書いてから名前を替える。途中で止まっても半端な file を残さない */
const write = (path: string, text: string): void => {
  try { writeFileSync(path + ".tmp", text); renameSync(path + ".tmp", path); } catch (e) { stop(msg("results.unwritable", { path, error: (e as Error).message })); }
};

if (!["pick", "merge", "check"].includes(command)) stop(msg("results.usage"));
const repo = resolve(opt("--repo") || ".");
let ledger = opt("--ledger");
let rows: Row[] = [];
try { ledger ||= ledgerDirIn(repo); rows = loadLedger(repo, ledger).mutations as unknown as Row[]; } catch (e) {
  stop(msg("run.ledger_unreadable", { ledger, error: (e as Error).message }));
}

if (command === "pick") {
  const shard = need("--shard"), out = need("--out");
  const keys = shardKeys(rows, shard) ?? stop(msg("results.bad_shard", { shard }));
  write(out, keys.map((k) => k + "\n").join(""));
  console.log(msg("results.picked", { shard, n: keys.length, all: rows.length }));
} else if (command === "merge") {
  const out = need("--out"), tool = need("--tool"), run = need("--run");
  const date = opt("--date") || new Date().toISOString().slice(0, 10), os = opt("--os") || process.platform;
  if (args.length === 0) stop(msg("results.usage"));
  const head = headOfTree(repo) ?? stop(msg("results.dirty", { repo }));
  const shards: Shard[] = args.map((name) => {
    const v = readJson(name);
    const seconds = Object.fromEntries(Object.entries(v.seconds ?? {}).filter(([, n]) => typeof n === "number" && Number.isFinite(n)));
    return { name, head: typeof v.head === "string" ? v.head : null, results: v.results as Record<string, string>, seconds };
  });
  const m = mergeShards(rows, shards, head, { date, tool, os, run });
  if (!m.summary) stop([msg("results.not_one_run"), ...m.problems.map((p) => "  " + msg(`results.${p.code}`, { n: p.n, at: p.at }))].join("\n"));
  const s = m.summary as Summary;
  write(out, JSON.stringify(s, null, 1) + "\n");
  const { targets, red, survived, equivalent, not_judged } = s.last_full_run;
  console.log(msg("results.merged", { targets, red, survived, equivalent, not_judged }));
  for (const a of m.attention) console.log(`  ${a.index} ${a.key} ${a.word} ${String(rows[a.index].file)}`);
  process.exit(m.attention.length ? 1 : 0);
} else {
  const path = opt("--file") || join(resolve(repo, ledger), "mutation_results.json");
  const s = readJson(path) as unknown as Summary;
  const c = compareLedger(rows, s.results);
  console.log(msg("results.checked", { all: c.all, none: c.none.length, gone: c.gone, ...c.count,
    date: String(s.last_full_run?.date ?? "?"), commit: String(s.last_full_run?.commit ?? "?").slice(0, 8) }));
}
