// facts.ts: writes a system's facts file (facts.json) from its seven lists, requirement details and ledger.
// Other pages (the home page of docs.amate.ai) read the file to show the system's numbers and promises
// without reading the system's lists themselves. The file holds only what the tree holds: no commit, no date,
// so the same tree always gives the same file and `--check` can compare it.
//
// node facts.ts --config <links.json> --root <system tree> --ledger <.vicara/ledger> --repo <owner/name> --out <file> [--check]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DataError, deriveLinks, loadLinks } from "./links.ts";
import { STATE_ALIASES, STATES } from "./ledger.ts";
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
    lists: Array<{ key: string; name: string; rows: number }>;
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

/** Entries of a ledger file: an object keyed by id (keys starting with "_" are notes) or a list. A missing file stops the tool. */
const entries = (file: string): [string, Json][] => {
  if (!existsSync(file)) throw new FactsError(`no ${file}`);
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
  const noRow: string[] = [];
  for (const [id, p] of entries(promisesFile)) {
    // A state outside the ledger's words would be counted apart and drop out of the active number unseen.
    const raw = p.state;
    if (typeof raw !== "string" || !((STATES as readonly string[]).includes(raw) || Object.hasOwn(STATE_ALIASES, raw)))
      throw new FactsError(`${id} has state ${JSON.stringify(raw)}, which is none of ${[...STATES, ...Object.keys(STATE_ALIASES)].join(", ")}`);
    const state = STATE_ALIASES[raw] ?? raw;
    states[state] = (states[state] ?? 0) + 1;
    const fact: FactPromise = { id, state };
    if (p.detail !== undefined && text(p.detail) === undefined) throw new FactsError(`${id} has a detail that is not an id: ${JSON.stringify(p.detail)}`);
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
        // An active promise whose detail names no list row is promised by nothing on the lists: say why, or point it at a row.
        const from = d[config.promises.from];
        const reason = isObject(d.no_row) && text(d.no_row.en) !== undefined && text(d.no_row.ja) !== undefined;
        if (state === "active" && !(Array.isArray(from) && from.length > 0) && !reason) noRow.push(`${id} → ${detail}`);
      }
    } else {
      fact.en = text(p.en) ?? text(p.name);
      fact.ja = text(p.ja) ?? text(p.text);
    }
    for (const k of ["en", "ja"] as const) if (fact[k] === undefined) delete fact[k];
    promises.push(fact);
  }
  if (noRow.length > 0)
    throw new FactsError(
      `active promises whose detail has an empty ${config.promises.from} and no no_row reason (en and ja): ${noRow.join(", ")}`,
    );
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
      // key: the list's items path in links.json, the same in every language; name: its shown name there.
      lists: links.holes.rows.map((r, i) => {
        const list = config.lists[i];
        if (list?.name !== r.name) throw new FactsError(`list ${i} of the derived links (${r.name}) is not list ${i} of the config`);
        return { key: list.items, name: r.name, rows: r.total };
      }),
    },
    promises,
  };
}

export const render = (facts: Facts): string => `${JSON.stringify(facts, null, 1)}\n`;

const USAGE = "usage: node facts.ts --config <links.json> --root <system tree> --ledger <.vicara/ledger> --repo <owner/name> --out <file> [--check]";

/** Runs the tool. 1 means only that the file differs: a file that cannot be read or written (a folder, no rights), a broken config and a bug are 2. */
export function main(argv: string[]): number {
  const check = argv.includes("--check");
  try {
    return run(argv);
  } catch (e) {
    // A call to the file system names its syscall. Anything else (a broken links.json, a bug, Node's ERR_* on a bad
    // argument) keeps its stack, and also ends with 2, so 1 still means only that the file differs.
    if (typeof (e as NodeJS.ErrnoException).syscall !== "string") {
      console.error((e as Error).stack ?? String(e));
      return 2;
    }
    const args = { out: (e as NodeJS.ErrnoException).path ?? "--out" };
    console.error(`cannot ${check ? "read" : "write"} ${args.out} (${(e as Error).message})`);
    return 2;
  }
}

function run(argv: string[]): number {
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
