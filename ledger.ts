// Counts how far a ledger (.vicara/ledger) is from the core in ledger.md. A gap never fails a build; a broken file ends with 2.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

type Json = Record<string, unknown>;

/** Fields of a promise that ledger.md names as core. */
export const CORE_FIELDS = ["state", "en", "ja", "name", "text", "detail", "text_sha256"] as const;
/** Fields that belong to a family. A new field is added here in the same PR that first writes it. */
export const KNOWN_EXTENSIONS = [
  "kind", "source", "category", "from", "check", "break", "no_target", "retirement", "hole",
  "module", "spec", "legacy_id", "overlaps", "requirement", "operations", "settings", "closed", "origin",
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
};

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

export function countPromises(data: unknown, file = "promises.json"): Omit<LedgerCount, "testsMissing" | "mutationsMissing" | "mutationsWithoutPromise"> {
  const known = new Set<string>([...CORE_FIELDS, ...KNOWN_EXTENSIONS]);
  const c: Omit<LedgerCount, "testsMissing" | "mutationsMissing" | "mutationsWithoutPromise"> = {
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

export function countLedger(dir: string): LedgerCount {
  const file = (name: string) => join(dir, name);
  if (!existsSync(file("promises.json"))) throw new ReadError(`no promises.json in ${dir}`);
  const counted = countPromises(read(file("promises.json")), file("promises.json"));
  const list = (name: string): Json[] => (existsSync(file(name)) ? entries(read(file(name)), file(name)).map(([, x]) => x) : []);
  const tests = list("tests.json");
  const mutations = list("mutations.json");
  return {
    ...counted,
    testsMissing: tests.filter((t) => !has(t, "name") && !has(t, "file")).length,
    mutationsMissing: mutations.filter((m) => !Array.isArray(m.expect_red) || m.expect_red.length === 0 || !m.expect_red.every((t) => typeof t === "string" && /^TST-\d+$/.test(t))).length,
    mutationsWithoutPromise: mutations.filter((m) => !has(m, "promise")).length,
  };
}

export function report(c: LedgerCount): string {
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
  ].join("\n");
}

export function main(argv: string[]): number {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: { ledger: { type: "string" }, json: { type: "boolean" } } }));
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  if (!values.ledger) {
    console.error("usage: node ledger.ts --ledger <.vicara/ledger> [--json]");
    return 2;
  }
  try {
    const c = countLedger(values.ledger);
    console.log(values.json ? JSON.stringify(c, null, 1) : report(c));
    return 0;
  } catch (e) {
    if (e instanceof ReadError) {
      console.error(e.message);
      return 2;
    }
    throw e;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main(process.argv.slice(2));
