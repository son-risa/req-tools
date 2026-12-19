// facts.ts: writes a system's facts file (facts.json) from its seven lists, requirement details and ledger.
// Other pages (the home page of docs.amate.ai) read the file to show the system's numbers and promises
// without reading the system's lists themselves. The file holds only what the tree holds: no commit, no date,
// so the same tree always gives the same file and `--check` can compare it.
//
// node facts.ts --config <links.json> --root <system tree> --ledger <.vicara/ledger> --repo <owner/name> --out <file> [--check]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DataError, deriveLinks, loadLinks } from "./links.ts";
import { isMain } from "./main.ts";
import type { LinksConfig } from "./types.ts";

type Json = Record<string, unknown>;

export const FORMAT = 1;

export type FactPromise = { id: string; state: string; detail?: string; en?: string; ja?: string };

export type Facts = {
  format: number;
  repo: string;
  counts: {
    promises: Record<string, number>;
    tests: number;
    mutations: number;
    requirementDetails: number;
    nonfunctional: number;
    routes: number;
    lists: Array<{ name: string; rows: number }>;
  };
  promises: FactPromise[];
};

export class FactsError extends Error {}

const isObject = (x: unknown): x is Json => typeof x === "object" && x !== null && !Array.isArray(x);

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new FactsError(`cannot read ${file} (${(e as Error).message})`);
  }
};

/** Entries of a ledger file: an object keyed by id (keys starting with "_" are notes) or a list. */
const entries = (file: string): [string, Json][] => {
  if (!existsSync(file)) return [];
  const data = readJson(file);
  const all: [string, unknown][] = Array.isArray(data)
    ? data.map((x, i) => [String(i), x])
    : isObject(data)
      ? Object.entries(data).filter(([k]) => !k.startsWith("_"))
      : (() => {
          throw new FactsError(`${file} is neither an object nor a list`);
        })();
  for (const [k, v] of all) if (!isObject(v)) throw new FactsError(`${file}: entry ${k} is not an object`);
  return all as [string, Json][];
};

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v : undefined);

/** Orders ids by their number (PRM-2 before PRM-10), then as text. */
const byNumber = (a: string, b: string): number => {
  const n = (s: string) => Number(s.match(/(\d+)$/)?.[1] ?? NaN);
  const d = n(a) - n(b);
  return Number.isNaN(d) || d === 0 ? (a < b ? -1 : a > b ? 1 : 0) : d;
};

export function buildFacts(args: { root: string; ledger: string; config: LinksConfig; repo: string }): Facts {
  const { root, ledger, config, repo } = args;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new FactsError(`--repo is not owner/name: ${repo}`);
  const promisesFile = join(ledger, "promises.json");
  if (!existsSync(promisesFile)) throw new FactsError(`no promises.json in ${ledger}`);

  const input = loadLinks(root, config);
  const links = deriveLinks(input, config);

  // The requirement details, by id, for the text of promises that point to one.
  const details = new Map<string, Json>();
  const detailData = readJson(join(root, config.promises.file));
  const detailList = isObject(detailData) ? detailData[config.promises.key] : undefined;
  if (!Array.isArray(detailList)) throw new FactsError(`${config.promises.file} has no ${config.promises.key} list`);
  for (const d of detailList) if (isObject(d)) details.set(String(d.id), d);

  const states: Record<string, number> = {};
  const promises: FactPromise[] = [];
  for (const [id, p] of entries(promisesFile)) {
    const state = typeof p.state === "string" ? (p.state === "current" ? "active" : p.state) : "unknown";
    states[state] = (states[state] ?? 0) + 1;
    const fact: FactPromise = { id, state };
    const detail = text(p.detail);
    if (detail !== undefined) {
      fact.detail = detail;
      const d = details.get(detail);
      if (d === undefined) {
        // A retired promise may point to a detail that was removed with it; an active one may not.
        if (state === "active") throw new FactsError(`${id} points to ${detail}, which ${config.promises.file} does not have`);
      } else {
        fact.en = text(d.en);
        fact.ja = text(d.ja);
      }
    } else {
      fact.en = text(p.en) ?? text(p.name);
      fact.ja = text(p.ja) ?? text(p.text);
    }
    for (const k of ["en", "ja"] as const) if (fact[k] === undefined) delete fact[k];
    promises.push(fact);
  }
  promises.sort((a, b) => byNumber(a.id, b.id));

  return {
    format: FORMAT,
    repo,
    counts: {
      promises: Object.fromEntries(Object.entries(states).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
      tests: entries(join(ledger, "tests.json")).length,
      mutations: entries(join(ledger, "mutations.json")).length,
      requirementDetails: links.promises,
      nonfunctional: input.nonfunctional.length,
      routes: links.routes,
      lists: links.holes.rows.map((r) => ({ name: r.name, rows: r.total })),
    },
    promises,
  };
}

export const render = (facts: Facts): string => `${JSON.stringify(facts, null, 1)}\n`;

const USAGE = "usage: node facts.ts --config <links.json> --root <system tree> --ledger <.vicara/ledger> --repo <owner/name> --out <file> [--check]";

export function main(argv: string[]): number {
  const args: Record<string, string> = {};
  let check = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") check = true;
    else if (["--config", "--root", "--ledger", "--repo", "--out"].includes(a) && i + 1 < argv.length && !argv[i + 1].startsWith("--")) args[a.slice(2)] = argv[++i];
    else {
      console.error(`unknown or incomplete argument: ${a}\n${USAGE}`);
      return 2;
    }
  }
  const missing = ["config", "root", "ledger", "repo", "out"].filter((k) => args[k] === undefined);
  if (missing.length) {
    console.error(`missing: ${missing.map((k) => `--${k}`).join(", ")}\n${USAGE}`);
    return 2;
  }
  let out: string;
  try {
    const config = readJson(args.config) as LinksConfig;
    out = render(buildFacts({ root: args.root, ledger: args.ledger, config, repo: args.repo }));
  } catch (e) {
    if (e instanceof FactsError || e instanceof DataError) {
      console.error((e as Error).message);
      return 2;
    }
    throw e;
  }
  if (check) {
    const now = existsSync(args.out) ? readFileSync(args.out, "utf8") : undefined;
    if (now === out) {
      console.log(`${args.out} matches the tree`);
      return 0;
    }
    console.error(`${args.out} ${now === undefined ? "does not exist" : "differs from the tree"}; run without --check to rewrite it`);
    return 1;
  }
  writeFileSync(args.out, out);
  console.log(`wrote: ${args.out}`);
  return 0;
}

if (isMain(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
