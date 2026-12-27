// Counts how far a ledger (.vicara/ledger) is from the core in ledger.md. A gap fails only when --max caps it; a broken file ends with 2.
import { readFileSync, existsSync, realpathSync, statSync, globSync } from "node:fs";
import { dirname, join, relative, resolve, isAbsolute, sep } from "node:path";
import { parseArgs } from "node:util";
import { isMain } from "./main.ts";

type Json = Record<string, unknown>;

/** Fields of a promise that ledger.md names as core. */
export const CORE_FIELDS = ["state", "en", "ja", "name", "text", "detail", "text_sha256"] as const;
/** Fields that belong to a family. A new field is added here in the same PR that first writes it. */
export const KNOWN_EXTENSIONS = [
  "kind", "source", "category", "from", "check", "break", "no_target", "retirement", "hole",
  "module", "spec", "legacy_id", "overlaps", "requirement", "operations", "settings", "closed", "origin",
  "no_entry",
] as const;
export const STATES = ["active", "retired", "candidate"] as const;
export const STATE_ALIASES: Record<string, string> = { current: "active" };

export type LedgerCount = {
  promises: number;
  inline: number;
  detail: number;
  both: number;
  neither: number;
  inlineWithoutEn: number;
  inlineWithoutJa: number;
  detailWithoutHash: number;
  stateAlias: number;
  stateUnknown: string[];
  badIds: string[];
  unknownFields: Record<string, number>;
  /** Tests with neither name nor file. */
  testsMissing: number;
  /** Mutations whose expect_red is not a non-empty list of TST-<number> ids. */
  mutationsMissing: number;
  /** Mutations that point at no promise (allowed: some guard a gate, not a promise). */
  mutationsWithoutPromise: number;
  /** Entries of requirements.json (0 when the file is absent). */
  requirements: number;
  /** Active or current requirements that no active promise names in `requirement`, and that carry no `no_promise` reason. */
  requirementsWithoutPromise: string[];
  /** Entries of test-index.json (0 when the file is absent). */
  indexEntries: number;
  /** Index keys that are not a file inside the repository. */
  indexFileMissing: string[];
  /** "<file>: <REQ id>" for ids that are not active or current in requirements.json; "<file>: (none)" for an empty or missing list. */
  indexBadRequirement: string[];
  /** "<file>: <kind>" for a kind other than A, B, C or D. Entries with `excluded` are not counted. */
  indexBadKind: string[];
  /** Index entries that carry an `excluded` reason instead of a kind. */
  indexExcluded: number;
  /** Files under a `_upstream` path of test-index.json that are neither an index entry nor excluded. */
  indexUnsorted: string[];
  /** A entries that list no live requirement and carry no `no_requirement` reason. */
  indexAWithoutRequirement: string[];
  /** Active promises whose tied test files are all indexed as B, C or D (none A, at least one indexed), with no valid `no_entry`. */
  promisesWithoutEntry: string[];
  /** Active promises with no valid `no_entry` where no tied test file has a kind in the index (an excluded entry has none) and at least one tied file is unsorted under `_upstream`: not yet judged, and not capped by `--max`. */
  promisesPendingSort: string[];
  /** Promises whose `no_entry` is not {en, ja} with `en` starting with one of NO_ENTRY_STARTS. */
  noEntryBadShape: string[];
};

/** Fields a requirement may carry beyond its family's own: `no_promise` is the reason an active requirement holds no active promise. */
export const REQUIREMENT_EXTENSIONS = ["no_promise"] as const;
/** Kinds of a test in test-index.json: A goes through an entrance, B real DB but calls parts, C fake peer or child process, D unit. */
export const TEST_KINDS = ["A", "B", "C", "D"] as const;
/** How the English text of a promise's `no_entry` starts: why the promise has no entrance (A) test. */
export const NO_ENTRY_STARTS = ["Internal mechanism", "Beyond an async boundary", "Could not trace"] as const;
/** Counts that `--max <name>=<n>` can cap, and the field each reads. */
export const MAX_NAMES = {
  unsorted: "indexUnsorted",
  a_without_requirement: "indexAWithoutRequirement",
  promise_without_entry: "promisesWithoutEntry",
} as const;

type Extra = "testsMissing" | "mutationsMissing" | "mutationsWithoutPromise" | "requirements" | "requirementsWithoutPromise" | "indexEntries" | "indexFileMissing" | "indexBadRequirement" | "indexBadKind" | "indexExcluded" | "indexUnsorted" | "indexAWithoutRequirement" | "promisesWithoutEntry" | "promisesPendingSort" | "noEntryBadShape";

export class ReadError extends Error {}

const read = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new ReadError(`cannot read ${file} (${(e as Error).message})`);
  }
};

const isObject = (x: unknown): x is Json => typeof x === "object" && x !== null && !Array.isArray(x);

/** The entries of a ledger file (an object keyed by id, or a list). Keys starting with "_" are notes. Any other shape is a read error. */
const entries = (data: unknown, file: string): [string, Json][] => {
  const all: [string, unknown][] = Array.isArray(data)
    ? data.map((x, i) => [String(i), x])
    : isObject(data)
      ? Object.entries(data).filter(([k]) => !k.startsWith("_"))
      : (() => {
          throw new ReadError(`${file} is neither an object nor a list`);
        })();
  for (const [k, v] of all) if (!isObject(v)) throw new ReadError(`${file}: entry ${k} is not an object`);
  return all as [string, Json][];
};

const has = (p: Json, k: string): boolean => p[k] !== undefined && p[k] !== null && p[k] !== "";

export function countPromises(data: unknown, file = "promises.json"): Omit<LedgerCount, Extra> {
  const known = new Set<string>([...CORE_FIELDS, ...KNOWN_EXTENSIONS]);
  const c: Omit<LedgerCount, Extra> = {
    promises: 0, inline: 0, detail: 0, both: 0, neither: 0, inlineWithoutEn: 0, inlineWithoutJa: 0,
    detailWithoutHash: 0, stateAlias: 0, stateUnknown: [], badIds: [], unknownFields: {},
  };
  const unknownFields = new Map<string, number>();
  for (const [id, p] of entries(data, file)) {
    c.promises++;
    if (!/^PRM-\d+$/.test(id)) c.badIds.push(id);
    const inline = has(p, "en") || has(p, "name") || has(p, "text") || has(p, "ja");
    const detail = has(p, "detail");
    if (inline && detail) c.both++;
    else if (inline) {
      c.inline++;
      // A retired promise keeps the text it had; it is not translated.
      if (p.state !== "retired" && !has(p, "en") && !has(p, "name")) c.inlineWithoutEn++;
      // `text` is the Japanese text before it is renamed to `ja`.
      if (p.state !== "retired" && !has(p, "ja") && !has(p, "text")) c.inlineWithoutJa++;
    } else if (detail) {
      c.detail++;
      if (!has(p, "text_sha256")) c.detailWithoutHash++;
    } else c.neither++;
    const state = typeof p.state === "string" ? p.state : String(p.state);
    if (Object.hasOwn(STATE_ALIASES, state)) c.stateAlias++;
    else if (!(STATES as readonly string[]).includes(state)) c.stateUnknown.push(`${id}: ${state}`);
    for (const k of Object.keys(p)) if (!known.has(k)) unknownFields.set(k, (unknownFields.get(k) ?? 0) + 1);
  }
  c.unknownFields = Object.fromEntries(unknownFields);
  return c;
}

const isActive = (x: Json): boolean => x.state === "active" || x.state === "current";
const isText = (x: unknown): x is string => typeof x === "string" && x.trim() !== "";
const noEntryValid = (x: unknown): boolean =>
  isObject(x) && isText(x.en) && isText(x.ja) && NO_ENTRY_STARTS.some((s) => (x.en as string).startsWith(s));
const isExcluded = (t: Json): boolean => isText(t.excluded);
const knownKind = (k: unknown): boolean => TEST_KINDS.some((x) => x === k);
/** A path as written in test-index.json, compared without "./" and with "/" only. */
const norm = (p: string): string => p.split(sep).join("/").replace(/^(\.\/)+/, "");

/** The `_upstream` paths of a test-index.json: a list of globs or path prefixes inside the repository. Any other shape is a read error. */
const upstreamPaths = (data: unknown, file: string): string[] => {
  if (!isObject(data) || data._upstream === undefined) return [];
  const u = data._upstream;
  if (!Array.isArray(u) || !u.every(isText)) throw new ReadError(`${file}: _upstream is not a list of paths`);
  for (const p of u as string[]) {
    if (isAbsolute(p) || p.split(/[\\/]/).includes("..")) throw new ReadError(`${file}: _upstream path ${p} is not inside the repository`);
  }
  return u as string[];
};

/** Files (not folders) under the repository root that an `_upstream` path names: a glob when it has *, ? or [, else the file or everything below the folder. */
const upstreamFiles = (root: string, paths: string[]): string[] => {
  const found = new Set<string>();
  const isFile = (rel: string) => statSync(join(root, rel), { throwIfNoEntry: false })?.isFile() === true;
  for (const p of paths) {
    const glob = /[*?[]/.test(p);
    const matches = glob ? globSync(p, { cwd: root }) : isFile(p) ? [p] : globSync(`${p.replace(/\/+$/, "")}/**/*`, { cwd: root });
    for (const m of matches) if (isFile(m)) found.add(norm(m));
  }
  return [...found].sort();
};
const ids = (x: unknown): string[] => (typeof x === "string" ? [x] : Array.isArray(x) ? x.filter((y): y is string => typeof y === "string") : []);

/** Counts a ledger directory. The repository root, for test-index.json paths, is two levels up (<root>/.vicara/ledger) unless given. */
export function countLedger(dir: string, root = dirname(dirname(resolve(dir)))): LedgerCount {
  const file = (name: string) => join(dir, name);
  if (!existsSync(file("promises.json"))) throw new ReadError(`no promises.json in ${dir}`);
  const promiseData = read(file("promises.json"));
  const counted = countPromises(promiseData, file("promises.json"));
  const promiseEntries = entries(promiseData, file("promises.json"));
  const pairs = (name: string): [string, Json][] => (existsSync(file(name)) ? entries(read(file(name)), file(name)) : []);
  const list = (name: string): Json[] => pairs(name).map(([, x]) => x);
  const tests = list("tests.json");
  const mutations = list("mutations.json");
  const requirements = pairs("requirements.json");
  const held = new Set(promiseEntries.filter(([, p]) => isActive(p)).flatMap(([, p]) => ids(p.requirement)));
  const live = new Set(requirements.filter(([, r]) => isActive(r)).map(([id]) => id));
  const indexData = existsSync(file("test-index.json")) ? read(file("test-index.json")) : undefined;
  const index = indexData === undefined ? [] : entries(indexData, file("test-index.json"));
  const sorted = index.filter(([, t]) => !isExcluded(t));
  const indexed = new Set(index.map(([k]) => norm(k)));
  const kindOf = new Map(sorted.map(([k, t]) => [norm(k), t.kind]));
  // A promise's tied test files: tests whose `promises` names it, and tests its `check` names by TST id.
  const testFiles = new Map<string, string[]>();
  const testById = new Map(pairs("tests.json"));
  const tie = (prm: string, t: Json | undefined) => {
    if (t && isText(t.file)) testFiles.set(prm, [...(testFiles.get(prm) ?? []), norm(t.file)]);
  };
  for (const t of testById.values()) for (const prm of ids(t.promises)) tie(prm, t);
  for (const [prm, p] of promiseEntries) for (const tst of ids(p.check)) if (/^TST-\d+$/.test(tst)) tie(prm, testById.get(tst));
  const needsEntry = (prm: string): boolean => {
    const kinds = (testFiles.get(prm) ?? []).map((f) => kindOf.get(f)).filter((k) => k !== undefined);
    return kinds.length > 0 && kinds.every((k) => k === "B" || k === "C" || k === "D");
  };
  const unsorted = upstreamFiles(root, upstreamPaths(indexData, file("test-index.json"))).filter((f) => !indexed.has(f));
  const unsortedSet = new Set(unsorted);
  // No tied file has a kind yet, and one waits under `_upstream`: needsEntry cannot judge it until the index sorts that file.
  const pendingSort = (prm: string): boolean => {
    const files = testFiles.get(prm) ?? [];
    return files.every((f) => kindOf.get(f) === undefined) && files.some((f) => unsortedSet.has(f));
  };
  // Compare real paths, so a symlink that points out of the repository is not inside it.
  const realRoot = existsSync(root) ? realpathSync(root) : root;
  const inside = (key: string): boolean => {
    if (isAbsolute(key)) return false;
    let real: string;
    try {
      real = realpathSync(resolve(root, key));
    } catch {
      return false;
    }
    const rel = relative(realRoot, real);
    const out = rel === ".." || rel.startsWith(`..${sep}`);
    return rel !== "" && !out && !isAbsolute(rel) && statSync(real, { throwIfNoEntry: false })?.isFile() === true;
  };
  return {
    ...counted,
    testsMissing: tests.filter((t) => !has(t, "name") && !has(t, "file")).length,
    mutationsMissing: mutations.filter((m) => !Array.isArray(m.expect_red) || m.expect_red.length === 0 || !m.expect_red.every((t) => typeof t === "string" && /^TST-\d+$/.test(t))).length,
    mutationsWithoutPromise: mutations.filter((m) => !has(m, "promise")).length,
    requirements: requirements.length,
    requirementsWithoutPromise: requirements.filter(([id, r]) => isActive(r) && !held.has(id) && !has(r, "no_promise")).map(([id]) => id),
    indexEntries: index.length,
    indexFileMissing: index.filter(([k]) => !inside(k)).map(([k]) => k),
    // B, C and D need no requirement, and an A entry without one is counted apart: an empty list counts only for a kind outside A to D.
    indexBadRequirement: sorted.filter(([, t]) => !knownKind(t.kind) || ids(t.requirements).length > 0).flatMap(([k, t]) => {
      const reqs = ids(t.requirements);
      return reqs.length === 0 ? [`${k}: (none)`] : reqs.filter((r) => !live.has(r)).map((r) => `${k}: ${r}`);
    }),
    indexBadKind: sorted.filter(([, t]) => !(TEST_KINDS as readonly unknown[]).includes(t.kind)).map(([k, t]) => `${k}: ${String(t.kind)}`),
    indexExcluded: index.length - sorted.length,
    indexUnsorted: unsorted,
    indexAWithoutRequirement: sorted
      .filter(([, t]) => t.kind === "A" && !ids(t.requirements).some((r) => live.has(r)) && !isText(t.no_requirement))
      .map(([k]) => k),
    promisesWithoutEntry: promiseEntries.filter(([id, p]) => isActive(p) && needsEntry(id) && !noEntryValid(p.no_entry)).map(([id]) => id),
    promisesPendingSort: promiseEntries.filter(([id, p]) => isActive(p) && pendingSort(id) && !noEntryValid(p.no_entry)).map(([id]) => id),
    noEntryBadShape: promiseEntries.filter(([, p]) => p.no_entry !== undefined && !noEntryValid(p.no_entry)).map(([id]) => id),
  };
}

export function report(counted: Omit<LedgerCount, Extra> & Partial<LedgerCount>): string {
  const c = { testsMissing: 0, mutationsMissing: 0, mutationsWithoutPromise: 0, requirements: 0, requirementsWithoutPromise: [], indexEntries: 0, indexFileMissing: [], indexBadRequirement: [], indexBadKind: [], indexExcluded: 0, indexUnsorted: [], indexAWithoutRequirement: [], promisesWithoutEntry: [], promisesPendingSort: [], noEntryBadShape: [], ...counted };
  const some = (xs: string[]) => `${xs.length}${xs.length ? ` (${xs.slice(0, 5).join(", ")})` : ""}`;
  const unknown = Object.entries(c.unknownFields).sort().map(([k, n]) => `${k} ${n}`).join(", ") || "none";
  return [
    `# ledger: ${c.promises} promises (inline ${c.inline}, detail ${c.detail}, both ${c.both}, neither ${c.neither})`,
    `inline without en (retired not counted): ${c.inlineWithoutEn}`,
    `inline without ja (retired not counted): ${c.inlineWithoutJa}`,
    `detail without text_sha256: ${c.detailWithoutHash}`,
    `state alias (current): ${c.stateAlias}`,
    `state outside the core: ${c.stateUnknown.length}${c.stateUnknown.length ? ` (${c.stateUnknown.slice(0, 5).join("; ")})` : ""}`,
    `ids not PRM-<number>: ${c.badIds.length}${c.badIds.length ? ` (${c.badIds.slice(0, 5).join(", ")})` : ""}`,
    `unknown fields: ${unknown}`,
    `tests with neither name nor file: ${c.testsMissing}`,
    `mutations whose expect_red is not a list of TST ids: ${c.mutationsMissing}`,
    `mutations without promise: ${c.mutationsWithoutPromise}`,
    `requirements without an active promise or no_promise: ${c.requirementsWithoutPromise.length}${c.requirementsWithoutPromise.length ? ` (${c.requirementsWithoutPromise.slice(0, 5).join(", ")})` : ""}`,
    `test-index: ${c.indexEntries} files; file missing ${c.indexFileMissing.length}, requirement unknown or retired ${c.indexBadRequirement.length}, kind not A-D ${c.indexBadKind.length}`,
    `test-index excluded: ${c.indexExcluded}`,
    `upstream test files unsorted: ${some(c.indexUnsorted)}`,
    `test-index A without a live requirement or no_requirement: ${some(c.indexAWithoutRequirement)}`,
    `active promises tied only to B-D tests without no_entry: ${some(c.promisesWithoutEntry)}`,
    `active promises not yet judged: no tied test has a kind, one is unsorted under _upstream: ${some(c.promisesPendingSort)}`,
    `no_entry not {en, ja} with a known start: ${some(c.noEntryBadShape)}`,
  ].join("\n");
}

export function main(argv: string[]): number {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: { ledger: { type: "string" }, json: { type: "boolean" }, max: { type: "string" } } }));
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  if (!values.ledger) {
    console.error("usage: node ledger.ts --ledger <.vicara/ledger> [--json] [--max <name>=<n>[,<name>=<n>...]]");
    return 2;
  }
  const maxes: [keyof typeof MAX_NAMES, number][] = [];
  if (values.max !== undefined) {
    for (const part of values.max.split(",")) {
      const m = /^([a-z_]+)=(\d+)$/.exec(part.trim());
      if (!m || !Object.hasOwn(MAX_NAMES, m[1])) {
        console.error(`--max: ${part} is not <name>=<n> with a name among ${Object.keys(MAX_NAMES).join(", ")}`);
        return 2;
      }
      maxes.push([m[1] as keyof typeof MAX_NAMES, Number(m[2])]);
    }
  }
  try {
    const c = countLedger(values.ledger);
    console.log(values.json ? JSON.stringify(c, null, 1) : report(c));
    let over = false;
    for (const [name, max] of maxes) {
      const n = c[MAX_NAMES[name]].length;
      if (n > max) {
        console.error(`${name}: ${n} is over its max ${max}`);
        over = true;
      }
    }
    return over ? 1 : 0;
  } catch (e) {
    if (e instanceof ReadError) {
      console.error(e.message);
      return 2;
    }
    throw e;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
