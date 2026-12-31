// Counts how far a ledger (.vicara/ledger) is from the core in ledger.md. A gap fails only when --max caps it; a broken file ends with 2.
import { readFileSync, existsSync, realpathSync, statSync, globSync } from "node:fs";
import { createHash } from "node:crypto";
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
  /** Promises whose `no_entry` is not {en, ja} with `en` starting with one of NO_ENTRY_STARTS, and "<file>" for an index entry whose `no_entry` is not. */
  noEntryBadShape: string[];
  /** "<promise or file>: <path>: changed|missing|not in upstream-files.json" for each file (or "<path>#<block>" item) an "Upstream behavior unchanged" `no_entry` names whose sha256 no longer matches or that the table does not pin: the reason no longer holds, and the promise counts as without one. Also "upstream-files.json: <path>: changed|missing" for each path in the table's `upstream` list whose whole-file sha256 no longer matches. */
  noEntryUpstreamChanged: string[];
  /** "<file>: <name>: <why>" for each `a_tests` name the machine could not confirm as an entrance test. */
  aTestsUnproven: string[];
};

/** Fields a requirement may carry beyond its family's own: `no_promise` is the reason an active requirement holds no active promise. */
export const REQUIREMENT_EXTENSIONS = ["no_promise"] as const;
/** Kinds of a test in test-index.json: A goes through an entrance, B real DB but calls parts, C fake peer or child process, D unit. */
export const TEST_KINDS = ["A", "B", "C", "D"] as const;
/** How the English text of a promise's `no_entry` starts: why the promise has no entrance (A) test. */
export const NO_ENTRY_STARTS = ["Internal mechanism", "Beyond an async boundary", "Could not trace", "Upstream behavior unchanged"] as const;
/** The start of a `no_entry` that holds only while the upstream files it names are unchanged: it carries `upstream: {commit, files: {<path>: <sha256>}}`. */
export const UPSTREAM_START = "Upstream behavior unchanged";
/** Counts that `--max <name>=<n>` can cap, and the field each reads. */
export const MAX_NAMES = {
  unsorted: "indexUnsorted",
  a_without_requirement: "indexAWithoutRequirement",
  promise_without_entry: "promisesWithoutEntry",
  a_test_unproven: "aTestsUnproven",
  upstream_changed: "noEntryUpstreamChanged",
} as const;

type Extra = "testsMissing" | "mutationsMissing" | "mutationsWithoutPromise" | "requirements" | "requirementsWithoutPromise" | "indexEntries" | "indexFileMissing" | "indexBadRequirement" | "indexBadKind" | "indexExcluded" | "indexUnsorted" | "indexAWithoutRequirement" | "promisesWithoutEntry" | "promisesPendingSort" | "noEntryBadShape" | "noEntryUpstreamChanged" | "aTestsUnproven";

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
/** What an upstream file is pinned to: the sha256 of the whole file (a hex string), or {"block": "<function or test name>", "sha256": "<hex>"}, the sha256 of only that block, as `blockText` defines it. */
type UpstreamPin = string | { block: string; sha256: string };
const sha256Hex = (h: unknown): boolean => typeof h === "string" && /^[0-9a-f]{64}$/.test(h);
const pinShape = (h: unknown): boolean =>
  sha256Hex(h) || (isObject(h) && Object.keys(h).length === 2 && isText(h.block) && sha256Hex(h.sha256));
const safePath = (f: unknown): f is string => isText(f) && !isAbsolute(f) && !f.split(/[\\/]/).includes("..");
/** The `upstream` of an "Upstream behavior unchanged" reason, written in full: a commit (7 to 40 hex) and at least one file inside the repository with its pin: the sha256 of the whole file, or {block, sha256} for one named function or test. */
const upstreamShape = (u: unknown): u is { commit: string; files: Record<string, UpstreamPin> } =>
  isObject(u) && typeof u.commit === "string" && /^[0-9a-f]{7,40}$/.test(u.commit) && isObject(u.files) && Object.keys(u.files).length > 0 &&
  Object.entries(u.files).every(([f, h]) => safePath(f) && pinShape(h));
/** The `upstream` of an "Upstream behavior unchanged" reason that points into upstream-files.json: {files: ["<path>" | "<path>#<block>", ...]}, at least one item, each path inside the repository and each block name (after the first "#") not empty. */
const upstreamRefShape = (u: unknown): u is { files: string[] } =>
  isObject(u) && Object.keys(u).length === 1 && Array.isArray(u.files) && u.files.length > 0 &&
  u.files.every((s) => typeof s === "string" && safePath(s.split("#")[0]) && (!s.includes("#") || s.slice(s.indexOf("#") + 1) !== ""));
const noEntryValid = (x: unknown): boolean =>
  isObject(x) && isText(x.en) && isText(x.ja) && NO_ENTRY_STARTS.some((s) => (x.en as string).startsWith(s)) &&
  (!(x.en as string).startsWith(UPSTREAM_START) || upstreamShape(x.upstream) || upstreamRefShape(x.upstream));
/** The name of the table of upstream pins in a ledger directory. */
export const UPSTREAM_TABLE = "upstream-files.json";
/** upstream-files.json: {commit, files: {<path>: <sha256 of the whole file> | {<block name>: <sha256 of that block>, ...}}, upstream?: [<path>, ...]}. A path is inside the repository and holds no "#". `upstream` lists the files checked to be the same as upstream, each pinned whole in `files`. Keys starting with "_" are notes. Any other shape is a read error. */
type UpstreamTable = { commit: string; files: Record<string, string | Record<string, string>>; upstream?: string[] };
const upstreamTable = (data: unknown, name: string): UpstreamTable => {
  const bad = (why: string) => new ReadError(`${name}: ${why}`);
  if (!isObject(data)) throw bad("not an object");
  for (const k of Object.keys(data)) if (!["commit", "files", "upstream"].includes(k) && !k.startsWith("_")) throw bad(`unknown key ${k}`);
  if (typeof data.commit !== "string" || !/^[0-9a-f]{7,40}$/.test(data.commit)) throw bad("commit is not 7 to 40 lowercase hex");
  if (!isObject(data.files)) throw bad("files is not an object");
  for (const [f, v] of Object.entries(data.files)) {
    if (!safePath(f) || f.includes("#")) throw bad(`path ${f} is not inside the repository or holds #`);
    const blocks = isObject(v) && Object.keys(v).length > 0 && Object.entries(v).every(([b, h]) => isText(b) && sha256Hex(h));
    if (!sha256Hex(v) && !blocks) throw bad(`${f} is neither a sha256 nor a non-empty {<block>: <sha256>}`);
  }
  const files = data.files;
  if (data.upstream !== undefined && (!Array.isArray(data.upstream) || !data.upstream.every((f) => typeof f === "string" && Object.hasOwn(files, f) && typeof files[f] === "string")))
    throw bad("upstream is not a list of paths that files pins whole");
  return data as UpstreamTable;
};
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
/** The `_entrances` of a test-index.json: how a test calls an entrance, as {call, with?, files?} regular expressions and paths. A row without `with` must name its `files`. Any other shape is a read error. */
type Entrance = { call: RegExp; with: RegExp[]; files?: string[] };
const entrances = (data: unknown, file: string): Entrance[] => {
  if (!isObject(data) || data._entrances === undefined) return [];
  const bad = () => new ReadError(`${file}: _entrances is not a list of {"call": "<regex>", "with": ["<regex>", ...], "files": ["<path>", ...]} with "with" or "files" in each`);
  if (!Array.isArray(data._entrances)) throw bad();
  return data._entrances.map((e) => {
    const list = (x: unknown) => x === undefined || (Array.isArray(x) && x.length > 0 && x.every(isText));
    if (!isObject(e) || !isText(e.call) || !list(e.with) || !list(e.files) || (e.with === undefined && e.files === undefined)) throw bad();
    try {
      const files = e.files === undefined ? undefined : (e.files as string[]).map(norm);
      return { call: new RegExp(e.call), with: ((e.with ?? []) as string[]).map((w) => new RegExp(w)), ...(files ? { files } : {}) };
    } catch {
      throw bad();
    }
  });
};

/** How often `needle` occurs in `text`, without overlap. */
const occurrences = (text: string, needle: string): number => {
  let n = 0;
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) n++;
  return n;
};

/** How a "/" that does not open a comment reads in TypeScript or JavaScript, from `code` and `bare`, the copies of the text before it. "divide" after a name that is not a keyword (or that follows a "."), a number, a string, a "]", a "++" or "--", or a ")" whose "(" does not follow `if`, `while`, `for` or `with`; "regex" at the start, after a keyword such as `return` or `typeof`, or after one of ( , = : [ ! & | ? { ; + - * % < > ~ ^; "odd" after anything else, such as a "}" or a ")" of `if (...)`. */
const slash = (code: string, bare: string): "divide" | "regex" | "odd" => {
  const before = code.replace(/\s+$/, "");
  if (before === "") return "regex";
  const last = before[before.length - 1];
  const word = /[\w$]+$/.exec(before)?.[0];
  if (word !== undefined) {
    if (/^\d/.test(word) || before.slice(0, -word.length).trimEnd().endsWith(".")) return "divide";
    return /^(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|default|do|else|yield|await)$/.test(word) ? "regex" : "divide";
  }
  if (last === '"' || last === "'" || last === "`" || last === "]") return "divide";
  if (last === "+" || last === "-") return before[before.length - 2] === last ? "divide" : "regex";
  if (last === ")") {
    let depth = 0;
    for (let j = before.length - 1; j >= 0; j--) {
      if (bare[j] === ")") depth++;
      else if (bare[j] === "(" && --depth === 0) return /\b(?:if|while|for|with)\s*$/.test(bare.slice(0, j)) ? "odd" : "divide";
    }
    return "odd";
  }
  return "(,=:[!&|?{;*%<>~^".includes(last) ? "regex" : "odd";
};

/** The index of the "/" that closes the regular expression opened by the "/" at `i`, or -1 when the line ends first. A "\\" escapes the next character, and a "/" inside [...] does not close. */
const regexClose = (text: string, i: number): number => {
  let inClass = false;
  for (let j = i + 1; j < text.length; j++) {
    const c = text[j];
    if (c === "\n" || c === "\r") return -1;
    if (c === "\\") {
      j++;
      if (text[j] === "\n" || text[j] === "\r") return -1;
    } else if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    else if (c === "/" && !inClass) return j;
  }
  return -1;
};

/** Two copies of `text` with the same length and lines: `code` with comments blanked, and `bare` with the insides of strings blanked as well; and `odd`, set when the text has a form these copies cannot be trusted for. `lang` is the file's extension. A quote that does not close is plain text; in Rust a "'" opens only a character literal, so a lifetime stays code, and a string may run over lines. In TypeScript and JavaScript a "/" that does not open a comment is read by `slash`: a regular expression is kept in `code` and blanked like a string in `bare`, and a "/" whose reading is not plain, or a regular expression that does not close on its line, sets `odd`. The copies do not read JSX: any .jsx or .tsx file sets `odd`, and so does any "/" that does not open a comment in a language other than TypeScript, JavaScript, Rust and Go. */
const masks = (text: string, lang: string): { code: string; bare: string; odd?: string } => {
  const rust = lang === "rs";
  const ecma = /^[cm]?[jt]s$/.test(lang);
  const swift = lang === "swift";
  const go = lang === "go";
  const script = !rust && !swift && !go;
  let code = "";
  let bare = "";
  let odd: string | undefined;
  const flag = (why: string): void => {
    odd ??= why;
  };
  const blank = (s: string): string => s.replace(/[^\n]/g, " ");
  const at = (re: RegExp, i: number): boolean => {
    re.lastIndex = i;
    return re.test(text);
  };
  // Reads a template literal whose "`" is at text[s] and returns where its closing "`" is, or -1 when it cannot be read.
  const template = (s: number, level: number): number => {
    for (let j = s + 1; j < text.length; j++) {
      const c = text[j];
      if (c === "\\") j++;
      else if (c === "`") return j;
      else if (c === "$" && text[j + 1] === "{") {
        const close = braced(j + 2, level + 1);
        if (close < 0) return -1;
        j = close;
      }
    }
    return -1;
  };
  // Reads the inside of a ${...} from text[s] and returns where its closing "}" is, or -1 when it cannot be read:
  // a "..." or '...' must close on its line, a nested template literal must close, and a "/" is not read.
  // Nesting deeper than 32 levels is not read either, so a hostile file is marked rather than running out of stack.
  function braced(s: number, level = 1): number {
    if (level > 32) return -1;
    let depth = 1;
    for (let j = s; j < text.length; j++) {
      const c = text[j];
      if (c === '"' || c === "'") {
        let k = j + 1;
        while (k < text.length && text[k] !== c && text[k] !== "\n") k += text[k] === "\\" ? 2 : 1;
        if (text[k] !== c) return -1;
        j = k;
      } else if (c === "`") {
        const close = template(j, level);
        if (close < 0) return -1;
        j = close;
      } else if (c === "/") return -1;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) return j;
    }
    return -1;
  }
  if (lang === "jsx" || lang === "tsx") flag("JSX");
  for (let i = 0; i < text.length; ) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === "/" && (next === "/" || next === "*")) {
      const stop = next === "/" ? text.indexOf("\n", i) : text.indexOf("*/", i + 2);
      const end = stop < 0 ? text.length : next === "/" ? stop : stop + 2;
      if (next === "*" && (rust || swift) && text.slice(i + 2, end).includes("/*")) flag("a block comment inside a block comment");
      const gap = blank(text.slice(i, end));
      code += gap;
      bare += gap;
      i = end;
      continue;
    }
    if (rust && at(/(?:b|c)?r#*"/y, i) && !/\w/.test(text[i - 1] ?? "")) flag("a Rust raw string");
    if (swift && (text.startsWith('"""', i) || at(/#+"/y, i))) flag("a Swift multi-line or raw string");
    if (!rust && !go && ch === "/") {
      const how = ecma ? slash(code, bare) : "odd";
      if (how === "regex") {
        const close = regexClose(text, i);
        if (close >= 0) {
          code += text.slice(i, close + 1);
          bare += "/" + blank(text.slice(i + 1, close)) + "/";
          i = close + 1;
          continue;
        }
        flag("a regular expression that does not close on its line");
      } else if (how === "odd") flag('a "/" outside a comment, which may divide or open a regular expression');
    }
    let end = -1;
    if (rust && ch === "'") {
      const m = /^'(?:\\u\{[0-9a-fA-F]{1,6}\}|\\x[0-7][0-9a-fA-F]|\\[nrt\\0'"]|[^\\'\n])'/u.exec(text.slice(i, i + 12));
      if (m) end = i + m[0].length - 1;
      else if (next === "\\") flag("a Rust character literal the machine cannot read");
    } else if (go && ch === "`") {
      end = text.indexOf("`", i + 1);
      if (end >= 0 && text.slice(i + 1, end).includes("\\")) flag("a Go raw string with a backslash");
    } else if (ch === '"' || ch === "'" || ch === "`") {
      // Inside a ${...} of a template literal or a \(...) of a Swift string: the bracket that opens it and how deep.
      let open = "";
      let depth = 0;
      for (let j = i + 1; j < text.length; j++) {
        const c = text[j];
        if (depth > 0) {
          // Inside a ${...}, a "..." or '...' that closes on its line is skipped as a string, so a brace, "/" or quote inside it counts for nothing; this reading is reached only when `braced` could not read the ${...} (a "/" there, a quote or nested template literal that does not close), so it marks the file.
          if (open === "{" && (c === '"' || c === "'")) {
            let k = j + 1;
            while (k < text.length && text[k] !== c && text[k] !== "\n") k += text[k] === "\\" ? 2 : 1;
            if (text[k] === c) j = k;
            else flag('a ${...} with a quote or "/" inside a template literal');
          } else if (c === "/" || (open === "(" ? c === '"' : c === '"' || c === "'" || c === "`")) flag(open === "(" ? 'a "\\(...)" with a quote or "/" inside a Swift string' : 'a ${...} with a quote or "/" inside a template literal');
          else if (c === open) depth++;
          else if (c === (open === "(" ? ")" : "}")) depth--;
          continue;
        }
        if (c === "\\") {
          if (swift && ch === '"' && text[j + 1] === "(") {
            open = "(";
            depth = 1;
          }
          j++;
          // A line continuation in a file with CRLF line ends escapes both characters of the line break.
          if (text[j] === "\r" && text[j + 1] === "\n") j++;
          continue;
        }
        if (script && ch === "`" && c === "$" && text[j + 1] === "{") {
          // A ${...} that reads to its end, template literals nested inside it included, is skipped whole; one that does not falls to the reading below, which marks it.
          const close = braced(j + 2);
          if (close >= 0) {
            j = close;
            continue;
          }
          open = "{";
          depth = 1;
          j++;
          continue;
        }
        if (c === "\n" && ch !== "`" && !(rust && ch === '"')) break;
        if (c === ch) {
          end = j;
          break;
        }
      }
    }
    if (end < 0) {
      code += ch;
      bare += ch;
      i++;
      continue;
    }
    code += text.slice(i, end + 1);
    bare += ch + blank(text.slice(i + 1, end)) + text[end];
    i = end + 1;
  }
  return { code, bare, odd };
};

/** The index of the bracket that closes the "(", "[" or "{" at `open` in `bare`, or -1 when none does. */
const closing = (bare: string, open: number): number => {
  const pair: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const stack: string[] = [];
  for (let i = open; i < bare.length; i++) {
    const c = bare[i];
    if (c in pair) stack.push(pair[c]);
    else if (c === ")" || c === "]" || c === "}") {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
};

/** Where the "{" of the function whose name ends at `at` in `bare` opens: after its type parameters, parameters and return type. -1 when there is no such "{" before a ";", a "}" that closes an outer block, or the next fn, func or function, so a declaration without a body does not take the next function's body. Outside Rust a line break before the "{" also ends the declaration. A return type whose "{" may belong to the type is not read and gives -1: an unclosed "<" before the "{", in TypeScript a return type that is not a plain type name (not a type keyword such as keyof, with plain type arguments and [] at most) or a "|" or "&", and a Go struct or interface. */
const functionOpen = (bare: string, at: number, lang: string): number => {
  let i = at;
  const ws = (): void => {
    while (i < bare.length && /\s/.test(bare[i])) i++;
  };
  const group = (): boolean => {
    if (bare[i] !== "(" && bare[i] !== "{" && bare[i] !== "[") return false;
    const end = closing(bare, i);
    if (end < 0) return false;
    i = end + 1;
    while (i < bare.length && /[ \t]/.test(bare[i])) i++;
    return true;
  };
  ws();
  const generics = /^<[^()<>{};=]*(?:<[^()<>{};=]*>[^()<>{};=]*)*>/.exec(bare.slice(i, i + 80));
  if (generics) {
    i += generics[0].length;
    ws();
  }
  if (bare[i] !== "(" || !group()) return -1;
  const script = lang !== "rs" && lang !== "swift" && lang !== "go";
  if (bare[i] === ":") {
    i++;
    ws();
    if (bare[i] === "{") group();
    else if (script) {
      // In TypeScript the return type must be a plain type name that is not a type keyword such as keyof or typeof, with plain type arguments and [] at most, right before the "{"; any other type may hold a "{" of its own.
      const open = bare.indexOf("{", i);
      if (!/^(?!(?:keyof|typeof|readonly|unique|infer|asserts|new|abstract)\b)[\w$.]+(?:<[\w$.,\s[\]<>]*>)?(?:\[\])*[ \t]*$/.test(bare.slice(i, open))) return -1;
    }
  }
  let angle = 0;
  while (i < bare.length && bare[i] !== "{") {
    const c = bare[i];
    if (c === ";" || c === "}") return -1;
    if (c === "\n" && lang !== "rs") return -1;
    if (script && (c === "|" || c === "&")) return -1;
    if (lang === "go" && /^(?:struct|interface)\b/.test(bare.slice(i, i + 10)) && !/[\w$]/.test(bare[i - 1] ?? "")) return -1;
    if (/^(?:fn|func|function)\b/.test(bare.slice(i, i + 9)) && !/[\w$]/.test(bare[i - 1] ?? "")) return -1;
    if (c === "<" && bare[i + 1] !== "=") angle++;
    if (c === ">" && bare[i - 1] !== "-" && bare[i - 1] !== "=") angle--;
    if (!group()) i++;
  }
  return i < bare.length && angle === 0 ? i : -1;
};

/** Words that put a "(" in front of an expression without calling anything, so a quoted title after them is not the first argument of a call. */
const notCallee = /^(?:return|typeof|void|await|yield|in|of|case|delete|throw|instanceof|new|else|do|if|while|for|switch|match|guard|catch|let|const|var|and|or|not|default|extends|implements|try|break|continue|async|defer|go|as|is|where|loop|with|mut|ref|move|dyn|impl)$/;

/** Whether the "(" whose last non-blank character before it is at `k` in `bare` calls something: a name that is not a keyword, or a ")" or "]" whose own opening bracket follows such a name, as in each(table)("title", ...). A ")" after if, while or for, or after no name at all, does not call. A name with a blank between it and the title's own "(", as in `mut (` or `with (`, does not call either: the list of keywords cannot be whole, and a test call is written without the blank. A name right after "'", such as a Rust label in break 'outer (, does not call. */
const callsSomething = (bare: string, k: number, gap: boolean): boolean => {
  for (let n = 0; n < 8 && k >= 0; n++) {
    let start = k;
    while (start >= 0 && /[\w$]/.test(bare[start])) start--;
    if (start < k) return !(n === 0 && gap) && bare[start] !== "'" && !notCallee.test(bare.slice(start + 1, k + 1));
    if (bare[k] !== ")" && bare[k] !== "]") return false;
    let depth = 0;
    let o = k;
    for (; o >= 0; o--) {
      if (bare[o] === ")" || bare[o] === "]" || bare[o] === "}") depth++;
      else if (bare[o] === "(" || bare[o] === "[" || bare[o] === "{") depth--;
      if (depth === 0) break;
    }
    if (o < 0 || (bare[k] === ")" ? bare[o] !== "(" : bare[o] !== "[")) return false;
    k = o - 1;
    while (k >= 0 && /[ \t]/.test(bare[k])) k--;
  }
  return false;
};

/** The span of the test whose title starts at `at`. When the title is a whole string, its quotes right around it, that is the first argument of a call, such as test("title", ...), the span is the rest of that call's arguments after the title, so the title's own words count for nothing; the "(" must call something, as `callsSomething` decides. Otherwise the title must be a whole word right after fn, func or function, and the span is that function's braced body, such as fn title() {...}. */
const testSpan = (code: string, bare: string, at: number, length: number, lang: string): [number, number] | undefined => {
  const quote = bare[at - 1];
  if (quote === '"' || quote === "'" || quote === "`") {
    if (bare[at + length] !== quote) return undefined;
    let j = at - 2;
    while (j >= 0 && /\s/.test(bare[j])) j--;
    if (bare[j] !== "(") return undefined;
    let k = j - 1;
    while (k >= 0 && /[ \t]/.test(bare[k])) k--;
    if (!callsSomething(bare, k, k < j - 1)) return undefined;
    const end = closing(bare, j);
    return end < 0 ? undefined : [at + length + 1, end + 1];
  }
  if (!/\b(?:fn|func|function)\s+$/.test(bare.slice(Math.max(0, at - 40), at)) || /[\w$]/.test(bare[at + length] ?? "")) return undefined;
  const open = functionOpen(bare, at + length, lang);
  const end = open < 0 ? -1 : closing(bare, open);
  return end < 0 ? undefined : [open, end + 1];
};

/** The definitions of the function `name` in a file, as [index of the name, index after the closing "}" or the end of the expression body]: `function name` (or fn, func) at the start of a line after spaces or tabs only, with export, async, pub and the like before it, and in TypeScript and JavaScript `const|let|var name = (...) => ...` or `= function ...` at the start of a line after spaces or tabs only. So a definition indented inside another block (such as a describe callback) is found too, but only when no definition of the name starts at the very start of a line: then only those count, so a local of the same name inside another function does not hide a top-level one; one after other code on its line, or in a form not listed, is not. An arrow with no braces reads to the first ";" or line break outside brackets, so it may stop short of a body that goes on over lines; with `bracedOnly` such an arrow is not a definition at all, and neither is a braced arrow or function expression whose closing brace an expression goes on from (the next character after spaces and line breaks is one of . | & ? : , + - * / % [ ( = < > or a backquote, or the word instanceof, in, as or satisfies), since its value is then not that function alone. */
/** Whether an expression goes on after index `end` of `bare`: the next character after spaces and line breaks is an operator, a comma, a member access, a call or index, or a template, or the next word is instanceof, in, as or satisfies. */
const goesOn = (bare: string, end: number): boolean => /^\s*(?:[.|&?:,+\-*/%[(=<>`]|(?:instanceof|in|as|satisfies)(?![\w$]))/.test(bare.slice(end));

const definitions = (code: string, bare: string, name: string, lang: string, bracedOnly = false): [number, number][] => {
  const out: [number, number][] = [];
  const nested: [number, number][] = [];
  const put = (m: RegExpMatchArray, span: [number, number]) => (/^[ \t]/.test(m[0]) ? nested : out).push(span);
  const pick = () => (out.length > 0 ? out : nested);
  const id = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const fn = new RegExp(`^[ \\t]*(?:(?:export|default|async|pub(?:\\([^)]*\\))?|public|private)\\s+)*(?:function\\*?|fn|func)\\s+${id}(?![\\w$])`, "gm");
  for (const m of bare.matchAll(fn)) {
    const at = m.index + m[0].length - name.length;
    const open = functionOpen(bare, at + name.length, lang);
    const end = open < 0 ? -1 : closing(bare, open);
    if (end >= 0) put(m, [at, end + 1]);
  }
  if (lang === "rs" || lang === "swift" || lang === "go") return pick();
  const arrow = new RegExp(`^[ \\t]*(?:export\\s+)?(?:const|let|var)\\s+(${id})\\s*(?::[^=\\n]*)?=\\s*(?:async\\s+)?`, "gmd");
  for (const m of bare.matchAll(arrow)) {
    const at = m.indices![1][0];
    let i = m.index + m[0].length;
    let end = -1;
    if (/^function\b/.test(bare.slice(i, i + 9))) {
      const open = functionOpen(bare, i + 8 + (/^\s*\*?\s*[\w$]*/.exec(bare.slice(i + 8))?.[0].length ?? 0), lang);
      end = open < 0 ? -1 : closing(bare, open) + 1;
      if (bracedOnly && end > 0 && goesOn(bare, end)) continue;
    } else {
      if (bare[i] === "(") {
        const g = closing(bare, i);
        if (g < 0) continue;
        const arrowAt = bare.indexOf("=>", g);
        if (arrowAt < 0 || arrowAt - g > 200 || bare.slice(g, arrowAt).includes(";")) continue;
        i = arrowAt + 2;
      } else {
        const m2 = /^[\w$]+\s*=>/.exec(bare.slice(i));
        if (!m2) continue;
        i += m2[0].length;
      }
      while (i < bare.length && /\s/.test(bare[i])) i++;
      if (bare[i] === "{") {
        end = closing(bare, i) + 1;
        if (bracedOnly && end > 0 && goesOn(bare, end)) continue;
      } else if (bracedOnly) continue;
      else {
        let depth = 0;
        let j = i;
        for (; j < bare.length; j++) {
          const c = bare[j];
          if (c === "(" || c === "[" || c === "{") depth++;
          else if (c === ")" || c === "]" || c === "}") {
            if (depth === 0) break;
            depth--;
          } else if ((c === ";" || c === "\n") && depth === 0) break;
        }
        end = bare.slice(i, j).trim() === "" ? -1 : j;
      }
    }
    if (end > 0) put(m, [at, end]);
  }
  return pick();
};

/** The text a {"block", "sha256"} pin hashes, or undefined when the block is not found exactly once. `block` is the name of a function (a definition `definitions` reads, with a braced body: an arrow without braces is not a block) or a test title (a whole string that is the first argument of a call, as `testSpan` reads it, or a word after fn, func or function). The text is read from the original file, comments and strings as written: from the start of the line that holds the name (so `export async function` or `test(` before it is included, and indentation too) to the closing "}" of the function, or ")" of the test's call, inclusive; "\r\n" is read as "\n". Nothing after that character is hashed, and a name found twice (a definition and a test, or two tests) gives undefined. A file whose text the masks cannot read gives undefined. */
const blockText = (text: string, block: string, lang: string): string | undefined => {
  const { code, bare, odd } = masks(text, lang);
  if (odd !== undefined) return undefined;
  const found: [number, number][] = definitions(code, bare, block, lang, true);
  for (let i = code.indexOf(block); i >= 0; i = code.indexOf(block, i + 1)) {
    const span = testSpan(code, bare, i, block.length, lang);
    if (span !== undefined && !found.some(([at]) => at === i)) found.push([i, span[1]]);
  }
  if (found.length !== 1) return undefined;
  const [at, end] = found[0];
  return text.slice(text.lastIndexOf("\n", at - 1) + 1, end).replace(/\r\n/g, "\n");
};

/** The template literals in `code` whose title, built at run time, can be `name`: each `${...}` without a brace inside stands for one or more characters, the rest must match `name` as written, and at least one character outside the `${...}` must not be blank. Returns where each one's text starts (after its backtick) and its length. Used only when `name` is not in the file as written, so a ledger can name a test by the title it prints, such as "works (true)" for test(`works (${on})`, ...). */
const builtTitles = (code: string, name: string): Array<[number, number]> => {
  const out: Array<[number, number]> = [];
  for (const m of code.matchAll(/`((?:[^`\\]|\\.)*)`/g)) {
    const body = m[1];
    if (!body.includes("${")) continue;
    const parts = body.split(/\$\{[^{}]*\}/);
    if (parts.length < 2 || parts.join("").includes("${") || !parts.join("").trim()) continue;
    const pattern = new RegExp(`^${parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^]+?")}$`);
    if (pattern.test(name)) out.push([m.index + 1, body.length]);
  }
  return out;
};

/** Why the machine cannot confirm `name` in `text` as an entrance test, or undefined when it can. Comments are blanked first, so a title or an entrance in a comment counts for nothing. Only the test's own text is searched: an entrance reached through a helper function counts for ONE hop only: when the test calls a function that is defined once in the same file, at the start of a line or indented (see `definitions`), outside the test itself, and the helper's own body holds the entrance call, the test is proven. The helper's body is read with the same masks (comments blanked, string insides blanked for the call, `with` read from the code) and is searched alone, so the test's own text cannot supply the `with` of a call in the helper or the other way round. The machine does not know whether the call inside the helper runs (a closure in it that is never called still counts), as in the direct check. A helper reached through another helper, one defined in another file, one that is a method ("o.h()") or defined more than once, does not count. The call is searched with the insides of strings blanked, so a string that only spells a call counts for nothing; what the call carries (`with`) may be inside a string, such as a header name. */
const unproven = (text: string, name: string, ways: Entrance[], lang: string): string | undefined => {
  const { code, bare, odd } = masks(text, lang);
  if (odd !== undefined) return `the file has ${odd}, which the machine cannot read`;
  const n = occurrences(code, name);
  const built = n === 0 ? builtTitles(code, name) : [];
  if (n !== 1 && built.length !== 1) return `title found ${built.length > 1 ? built.length : n} times`;
  const [at, length] = n === 1 ? [code.indexOf(name), name.length] : built[0];
  const span = testSpan(code, bare, at, length, lang);
  if (span === undefined) return "no call or braced body for the title";
  const scope = code.slice(span[0], span[1]);
  const calls = bare.slice(span[0], span[1]);
  const proves = (bareText: string, codeText: string): boolean => ways.some((e) => e.call.test(bareText) && (e.with.length === 0 || e.with.some((w) => w.test(codeText))));
  if (proves(calls, scope)) return undefined;
  const called = new Set([...calls.matchAll(/(?<![\w$:])(?<!(?<!\.\.)\.)([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]));
  for (const helper of called) {
    const defs = definitions(code, bare, helper, lang);
    if (defs.length !== 1 || (defs[0][0] < span[1] && defs[0][1] > span[0])) continue;
    if (proves(bare.slice(defs[0][0], defs[0][1]), code.slice(defs[0][0], defs[0][1]))) return undefined;
  }
  return ways.some((e) => e.call.test(calls)) ? "calls an entrance without what _entrances requires with it" : "calls no entrance listed in _entrances";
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
  const testsOf = new Map<string, Json[]>();
  const testById = new Map(pairs("tests.json"));
  const tie = (prm: string, t: Json | undefined) => {
    if (t && isText(t.file)) {
      testFiles.set(prm, [...(testFiles.get(prm) ?? []), norm(t.file)]);
      testsOf.set(prm, [...(testsOf.get(prm) ?? []), t]);
    }
  };
  for (const t of testById.values()) for (const prm of ids(t.promises)) tie(prm, t);
  for (const [prm, p] of promiseEntries) for (const tst of ids(p.check)) if (/^TST-\d+$/.test(tst)) tie(prm, testById.get(tst));
  // Compare real paths, so a symlink that points out of the repository is not inside it.
  const realRoot = existsSync(root) ? realpathSync(root) : root;
  const entryOf = new Map(sorted.map(([k, t]) => [norm(k), t]));
  // An "Upstream behavior unchanged" reason holds only while every file it names still has the sha256 it records (of the whole file, or of one named block when the pin is {block, sha256}), written in the reason or looked up in upstream-files.json.
  const table = existsSync(file(UPSTREAM_TABLE)) ? upstreamTable(read(file(UPSTREAM_TABLE)), file(UPSTREAM_TABLE)) : undefined;
  const hashes = new Map<string, string | undefined>();
  const sha = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
  // The sha256 of a file inside the repository, or of one block in it; undefined when the file is missing or the block is not found exactly once. Read once per path and block.
  const hashOf = (f: string, block?: string): string | undefined => {
    const key = `${f}\u0000${block ?? ""}`;
    if (!hashes.has(key)) {
      let h: string | undefined;
      if (inside(f)) {
        if (block === undefined) h = sha(readFileSync(join(root, f)));
        else {
          const text = blockText(readFileSync(join(root, f), "utf8"), block, /\.([^./]+)$/.exec(f)?.[1] ?? "");
          h = text === undefined ? undefined : sha(text);
        }
      }
      hashes.set(key, h);
    }
    return hashes.get(key);
  };
  const check = (f: string, pin: UpstreamPin): string | undefined => {
    const h = typeof pin === "string" ? hashOf(f) : hashOf(f, pin.block);
    return h === undefined ? "missing" : h === (typeof pin === "string" ? pin : pin.sha256) ? undefined : "changed";
  };
  // An item of {files: [...]}: "<path>" takes the whole-file sha256 the table pins, "<path>#<block>" the sha256 of that block; anything else is not in the table.
  const lookUp = (item: string): UpstreamPin | undefined => {
    const cut = item.indexOf("#");
    const f = cut < 0 ? item : item.slice(0, cut);
    const v = table !== undefined && Object.hasOwn(table.files, f) ? table.files[f] : undefined;
    if (cut < 0) return typeof v === "string" ? v : undefined;
    const block = item.slice(cut + 1);
    return isObject(v) && Object.hasOwn(v, block) ? { block, sha256: v[block] } : undefined;
  };
  const noEntryUpstreamChanged: string[] = [];
  const stale = new WeakSet<object>();
  for (const [owner, x] of [...promiseEntries.map(([id, p]) => [id, p.no_entry] as const), ...index.map(([k, t]) => [k, t.no_entry] as const)]) {
    if (!noEntryValid(x) || !(x as Json).en || !((x as Json).en as string).startsWith(UPSTREAM_START)) continue;
    const u = (x as Json).upstream;
    const items: [string, string | undefined][] = upstreamRefShape(u)
      ? u.files.map((item) => {
          const pin = lookUp(item);
          return [item, pin === undefined ? `not in ${UPSTREAM_TABLE}` : check(item.split("#")[0], pin)];
        })
      : Object.entries((u as { files: Record<string, UpstreamPin> }).files).map(([f, pin]) => [f, check(f, pin)]);
    for (const [item, why] of items) {
      if (why === undefined) continue;
      noEntryUpstreamChanged.push(`${owner}: ${item}: ${why}`);
      stale.add(x as object);
    }
  }
  // Files the table lists under `upstream` as the same as upstream: each holds while its whole-file sha256 matches.
  const sameAsUpstream = new Set<string>();
  for (const f of table?.upstream ?? []) {
    const why = check(f, table!.files[f] as string);
    if (why === undefined) sameAsUpstream.add(norm(f));
    else noEntryUpstreamChanged.push(`${UPSTREAM_TABLE}: ${f}: ${why}`);
  }
  // A promise whose mutation targets all sit in files the table holds as the same as upstream needs no reason of its own: upstream behavior is unchanged there.
  const targetFiles = new Map<string, string[]>();
  for (const m of mutations) for (const prm of ids(m.promise)) targetFiles.set(prm, [...(targetFiles.get(prm) ?? []), isText(m.file) ? norm(m.file) : ""]);
  const upstreamOnly = (prm: string): boolean => {
    const files = targetFiles.get(prm) ?? [];
    return files.length > 0 && files.every((f) => sameAsUpstream.has(f));
  };
  const reasonHolds = (x: unknown): boolean => noEntryValid(x) && !stale.has(x as object);
  // A tests named in a B, C or D file: each must be confirmed by the machine before it counts as an entrance.
  const ways = entrances(indexData, file("test-index.json"));
  // A file an entrance row names must be a file inside the repository.
  for (const f of ways.flatMap((e) => e.files ?? [])) if (!inside(f)) throw new ReadError(`${file("test-index.json")}: _entrances names ${f}, which does not exist in the repository`);
  const aTestsUnproven: string[] = [];
  const proven = new Set<string>();
  for (const [k, t] of sorted) {
    if (t.a_tests === undefined) continue;
    if (!Array.isArray(t.a_tests) || !t.a_tests.every(isText)) {
      aTestsUnproven.push(`${k}: (a_tests): not a list of test titles`);
      continue;
    }
    if (t.kind === "A" || !knownKind(t.kind)) {
      aTestsUnproven.push(`${k}: (a_tests): only a B, C or D file names A tests`);
      continue;
    }
    const text = inside(k) ? readFileSync(join(root, k), "utf8") : undefined;
    // A row with `files` counts only in those files.
    const here = ways.filter((e) => e.files === undefined || e.files.includes(norm(k)));
    for (const name of t.a_tests as string[]) {
      const why = text === undefined ? "file missing" : ways.length === 0 ? "no _entrances in test-index.json" : unproven(text, name, here, /\.([^./]+)$/.exec(k)?.[1] ?? "");
      if (why === undefined) proven.add(`${norm(k)}\u0000${name}`);
      else aTestsUnproven.push(`${k}: ${name}: ${why}`);
    }
  }
  // A test the promise names by title, listed in its file's a_tests and confirmed: a tie to the whole file does not count.
  const hasATest = (prm: string): boolean =>
    (testsOf.get(prm) ?? []).some((t) => isText(t.name) && proven.has(`${norm(t.file as string)}\u0000${t.name}`));
  const needsEntry = (prm: string): boolean => {
    const kinds = (testFiles.get(prm) ?? []).map((f) => kindOf.get(f)).filter((k) => k !== undefined);
    return kinds.length > 0 && kinds.every((k) => k === "B" || k === "C" || k === "D") && !hasATest(prm);
  };
  // A reason in the promise wins, or every mutation target of the promise is in a file the same as upstream; else every tied file carries one in the index (none of them A).
  const reasoned = (prm: string, p: Json): boolean => {
    if (reasonHolds(p.no_entry) || upstreamOnly(prm)) return true;
    const files = testFiles.get(prm) ?? [];
    return files.length > 0 && files.every((f) => entryOf.get(f)?.kind !== "A" && reasonHolds(entryOf.get(f)?.no_entry));
  };
  const unsorted = upstreamFiles(root, upstreamPaths(indexData, file("test-index.json"))).filter((f) => !indexed.has(f));
  const unsortedSet = new Set(unsorted);
  // No tied file has a kind yet, and one waits under `_upstream`: needsEntry cannot judge it until the index sorts that file.
  const pendingSort = (prm: string): boolean => {
    const files = testFiles.get(prm) ?? [];
    return files.every((f) => kindOf.get(f) === undefined) && files.some((f) => unsortedSet.has(f));
  };
  function inside(key: string): boolean {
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
  }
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
    promisesWithoutEntry: promiseEntries.filter(([id, p]) => isActive(p) && needsEntry(id) && !reasoned(id, p)).map(([id]) => id),
    promisesPendingSort: promiseEntries.filter(([id, p]) => isActive(p) && pendingSort(id) && !reasoned(id, p)).map(([id]) => id),
    noEntryBadShape: [
      ...promiseEntries.filter(([, p]) => p.no_entry !== undefined && !noEntryValid(p.no_entry)).map(([id]) => id),
      ...index.filter(([, t]) => t.no_entry !== undefined && !noEntryValid(t.no_entry)).map(([k]) => k),
    ],
    noEntryUpstreamChanged,
    aTestsUnproven,
  };
}

export function report(counted: Omit<LedgerCount, Extra> & Partial<LedgerCount>): string {
  const c = { testsMissing: 0, mutationsMissing: 0, mutationsWithoutPromise: 0, requirements: 0, requirementsWithoutPromise: [], indexEntries: 0, indexFileMissing: [], indexBadRequirement: [], indexBadKind: [], indexExcluded: 0, indexUnsorted: [], indexAWithoutRequirement: [], promisesWithoutEntry: [], promisesPendingSort: [], noEntryBadShape: [], noEntryUpstreamChanged: [], aTestsUnproven: [], ...counted };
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
    `no_entry "${UPSTREAM_START}" whose upstream file changed: ${some(c.noEntryUpstreamChanged)}`,
    `a_tests the machine could not confirm as entrance tests: ${some(c.aTestsUnproven)}`,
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
