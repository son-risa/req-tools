// Groups the promises a ledger still owes work on into bundles, so one reader (a person or a model) handles a bundle at a time.
// Promises that share a key (a requirement, by default) usually share their tests and their code, so reading them together costs
// one read of that code instead of one per promise. The tool only counts and lists; it judges nothing.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { isMain } from "./main.ts";
import { countLedger, ReadError } from "./ledger.ts";

type Json = Record<string, unknown>;

/** Lists of countLedger that hold promise ids and that `--select` can name. */
export const SELECTS = {
  without_entry: "promisesWithoutEntry",
  pending_sort: "promisesPendingSort",
} as const;
/** Fields a promise can be bundled by. A promise with several values goes to the first. */
export const KEYS = ["requirement", "spec", "module", "from", "category", "test_file"] as const;
export type Key = (typeof KEYS)[number];

export type Bundle = { key: string; promises: string[]; files: string[] };
export type Bundled = {
  /** Promises selected, after the union of every list and field asked for. */
  selected: number;
  bundles: Bundle[];
  /** How many of the largest bundles together hold at least `cover` of the selected promises. */
  cover: { share: number; bundles: number; promises: number };
};

const isObject = (x: unknown): x is Json => typeof x === "object" && x !== null && !Array.isArray(x);
const ids = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string" && v !== "") : typeof x === "string" && x !== "" ? [x] : []);
export const isActive = (p: Json) => p.state === "active" || p.state === "current";

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new ReadError(`cannot read ${file} (${(e as Error).message})`);
  }
};

/** Entries of a ledger file keyed by id; keys starting with "_" are notes. Shared with verdicts.ts. */
export const pairs = (dir: string, name: string): [string, Json][] => {
  const file = join(dir, name);
  if (!existsSync(file)) return [];
  const data = readJson(file);
  if (Array.isArray(data)) return data.filter(isObject).map((x, i) => [typeof x.id === "string" ? x.id : String(i), x]);
  if (!isObject(data)) throw new ReadError(`${file}: not an object or a list`);
  return Object.entries(data).filter(([k, v]) => !k.startsWith("_") && isObject(v)) as [string, Json][];
};

/** Where a test lives: its `file`, else its `name` up to the last "/" (an XCTest name is "<target>/<class>/<method>"). */
const placeOf = (t: Json): string | undefined =>
  typeof t.file === "string" && t.file !== "" ? t.file : typeof t.name === "string" && t.name.includes("/") ? t.name.slice(0, t.name.lastIndexOf("/")) : undefined;

/** Test files tied to each promise: tests whose `promises` names it, and tests its `check` names by TST id or by test name. */
export function tiedFiles(promises: [string, Json][], tests: [string, Json][]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (prm: string, t: Json | undefined) => {
    const place = t && placeOf(t);
    if (place === undefined) return;
    const list = out.get(prm) ?? [];
    if (!list.includes(place)) list.push(place);
    out.set(prm, list);
  };
  const byId = new Map(tests);
  for (const [, t] of tests) if (typeof t.name === "string" && !byId.has(t.name)) byId.set(t.name, t);
  for (const [, t] of tests) for (const prm of ids(t.promises)) add(prm, t);
  for (const [prm, p] of promises) for (const tst of ids(p.check)) add(prm, byId.get(tst));
  return out;
}

/** Sorts the chosen promises into bundles by `key`, largest first (ties by key), and finds how many bundles cover `share`. */
export function bundle(chosen: string[], promises: Map<string, Json>, files: Map<string, string[]>, key: Key, share = 0.8): Bundled {
  const groups = new Map<string, Bundle>();
  for (const id of chosen) {
    const p = promises.get(id) ?? {};
    const k = (key === "test_file" ? files.get(id) ?? [] : ids(p[key]))[0] ?? "(none)";
    const b = groups.get(k) ?? { key: k, promises: [], files: [] };
    b.promises.push(id);
    for (const f of files.get(id) ?? []) if (!b.files.includes(f)) b.files.push(f);
    groups.set(k, b);
  }
  const bundles = [...groups.values()].sort((a, b) => b.promises.length - a.promises.length || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  let n = 0;
  let held = 0;
  while (n < bundles.length && held < share * chosen.length) held += bundles[n++].promises.length;
  return { selected: chosen.length, bundles, cover: { share, bundles: n, promises: held } };
}

/** The promises to bundle: the union of the countLedger lists in `selects` and the active promises that lack any field in `missing`, in ledger order. */
export function choose(dir: string, selects: (keyof typeof SELECTS)[], missing: string[]): { chosen: string[]; promises: [string, Json][] } {
  const promises = pairs(dir, "promises.json");
  const want = new Set<string>();
  if (selects.length > 0) {
    const c = countLedger(dir);
    for (const s of selects) for (const id of c[SELECTS[s]]) want.add(id);
  }
  for (const [id, p] of promises) if (isActive(p) && missing.some((f) => p[f] === undefined || p[f] === null || p[f] === "" || (Array.isArray(p[f]) && (p[f] as unknown[]).length === 0) || (isObject(p[f]) && Object.keys(p[f] as Json).length === 0))) want.add(id);
  return { chosen: promises.map(([id]) => id).filter((id) => want.has(id)), promises };
}

export function report(b: Bundled, top: number): string {
  const lines = [
    `# bundles: ${b.selected} promises in ${b.bundles.length} bundles`,
    `largest ${b.cover.bundles} bundles hold ${b.cover.promises} (${b.selected === 0 ? 0 : Math.round((100 * b.cover.promises) / b.selected)}%, aim ${Math.round(100 * b.cover.share)}%)`,
    `single-promise bundles: ${b.bundles.filter((x) => x.promises.length === 1).length}`,
    "",
    "| key | promises | test files |",
    "|---|---|---|",
    ...b.bundles.slice(0, top).map((x) => `| ${x.key} | ${x.promises.length} | ${x.files.length} |`),
  ];
  if (b.bundles.length > top) lines.push(`(${b.bundles.length - top} more; --json lists all)`);
  return lines.join("\n");
}

export function main(argv: string[]): number {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        ledger: { type: "string" },
        select: { type: "string" },
        missing: { type: "string" },
        by: { type: "string", default: "requirement" },
        cover: { type: "string", default: "0.8" },
        top: { type: "string", default: "20" },
        json: { type: "boolean" },
      },
    }));
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  const usage = `usage: node bundle.ts --ledger <.vicara/ledger> [--select ${Object.keys(SELECTS).join("|")}[,...]] [--missing <field>[,...]] [--by ${KEYS.join("|")}] [--cover 0.8] [--top 20] [--json]`;
  const split = (s: string | undefined) => (s ?? "").split(",").map((x) => x.trim()).filter((x) => x !== "");
  const selects = split(values.select);
  const missing = split(values.missing);
  const share = Number(values.cover);
  const top = Number(values.top);
  if (!values.ledger || (selects.length === 0 && missing.length === 0)) {
    console.error(`${usage}\nname at least one --select or --missing`);
    return 2;
  }
  const bad = selects.find((s) => !Object.hasOwn(SELECTS, s));
  if (bad !== undefined || !(KEYS as readonly string[]).includes(values.by) || !(share > 0 && share <= 1) || !(Number.isInteger(top) && top >= 0)) {
    console.error(usage);
    return 2;
  }
  try {
    const { chosen, promises } = choose(values.ledger, selects as (keyof typeof SELECTS)[], missing);
    const files = tiedFiles(promises, pairs(values.ledger, "tests.json"));
    const b = bundle(chosen, new Map(promises), files, values.by as Key, share);
    console.log(values.json ? JSON.stringify(b, null, 1) : report(b, top));
    return 0;
  } catch (e) {
    if (e instanceof ReadError) {
      console.error(e.message);
      return 2;
    }
    throw e;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
