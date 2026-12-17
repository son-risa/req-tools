// Builds a skill that answers questions (the QA files) from the seven lists, the requirement details and the promise ledger.
// The output goes into the system repo's requirements/qa/; AMATE and Claude Code read that folder as a skill.
// node qa/generate.ts --data <seven-lists folder> --out <requirements/qa> --repo <owner/name> [--ledger <.vicara/ledger>] [--check]
// No version is written (it would change the content on every commit). source.json holds the sha256 of each input; the version is the commit that holds this folder.
// --data needs config.json and lists.json (a system that does not commit lists.json passes the merged file with --lists; a comma list merges keys in order). details.json, steps.json, nonfunctional.json and no_detail.json are read when present.
// manual/ under --out is where people write; it is never touched. Everything else is written here. --check compares without writing and returns 1 on any difference.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { cellLayout, complete, marksOf } from "../build.ts";
import type { Config, Entry, Goal, Operation, SevenLists } from "../types.ts";

export const HAND = "manual";
const HERE = dirname(fileURLToPath(import.meta.url));
export const SKILL_TEMPLATE = join(HERE, "SKILL.template.md");
export const RULES = join(HERE, "answering.md");

export type Detail = { id: string; from?: string[]; ja?: string; en?: string; [k: string]: unknown };
export type Nonfunctional = { id: string; kind?: string; ja?: string; en?: string; verify?: unknown[]; [k: string]: unknown };
export type NoDetail = { id: string; ja?: string; en?: string };
export type LedgerPromise = { state: string; detail?: string; from?: string[]; operations?: string[]; settings?: string[]; check?: string; [k: string]: unknown };

export type Input = {
  config: Config;
  lists: SevenLists;
  details?: Detail[];
  goals?: Goal[];
  nonfunctional?: Nonfunctional[];
  noDetail?: NoDetail[];
  promises?: Record<string, LedgerPromise>;
  source: { repo: string; data: string; ledger?: string; inputs: Record<string, string> };
  hand?: string[];
  handRules?: string;
};

// ---- text parts ----

/** Turns the page legend HTML into plain Markdown. */
export function plain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li>/gi, "\n- ")
    .replace(/<\/(p|ul|ol|div)>/gi, "\n")
    .replace(/<b>(.*?)<\/b>/gi, "**$1**")
    .replace(/<code>(.*?)<\/code>/gi, "`$1`")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Makes a name usable as a file name. */
export function slug(name: string): string {
  const inner = /（([^（）]+)）\s*$/.exec(name)?.[1];
  const base = inner !== undefined && /^[\x20-\x7e]+$/.test(inner) ? inner : name;
  return base.replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "") || "_";
}

/** Compares by code unit order. localeCompare is not used: its order depends on the locale of the machine. */
export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const byNumber = (a: string, b: string): number => {
  const na = Number(/(\d+)$/.exec(a)?.[1] ?? 0);
  const nb = Number(/(\d+)$/.exec(b)?.[1] ?? 0);
  return na - nb || cmp(a, b);
};

const list = (xs: readonly string[] | undefined): string => (xs === undefined || xs.length === 0 ? "(none)" : xs.join(", "));

/** Permission column names: "actor (relation)" for actors split by relation, otherwise "actor". */
export function cellNames(config: Config): string[] {
  const names: string[] = [];
  for (const actor of config.actors) {
    if (actor.relations) for (const r of config.relations) names.push(`${actor.label} (${r.title ?? r.k})`);
    else names.push(actor.label);
  }
  if (names.length !== cellLayout(config).count) throw new Error("the number of permission columns does not match cellLayout");
  return names;
}

export function cellsText(names: string[], cells: readonly string[] | undefined): string {
  if (cells === undefined) return "";
  if (cells.length !== names.length) throw new Error(`${cells.length} permission cells for ${names.length} columns`);
  return cells.map((c, i) => `${names[i]} ${c}`).join(" / ");
}

// ---- links ----

type Index = {
  /** row id -> promises bound to it (active only) */
  promisesOf: Map<string, string[]>;
  /** row id -> requirement details */
  detailsOf: Map<string, string[]>;
  detailText: Map<string, string>;
  promiseDetail: Map<string, string>;
  retired: number;
  active: number;
};

const ACTIVE = new Set(["active", "current"]);
const RETIRED = new Set(["retired"]);

/** Meaning of each permission mark (Cell in types.ts). CORE_MARKS go into the legend even when unused. */
export const MARKS: Record<string, string> = {
  可: "can",
  条件つき: "can when the conditions are met (the conditions are on the entry line)",
  断: "cannot (the entry exists but refuses)",
  口無し: "cannot (this actor has no path to the entry)",
  該当しない: "does not apply to this actor",
  未確認: "not checked yet. This does not mean \"cannot\"",
  入口で違う: "differs by entry. Read the entry lines",
};
const CORE_MARKS = new Set(["可", "条件つき", "断", "該当しない", "未確認"]);

export function indexLinks(input: Input): Index {
  const promisesOf = new Map<string, string[]>();
  const detailsOf = new Map<string, string[]>();
  const detailText = new Map<string, string>();
  const promiseDetail = new Map<string, string>();
  const push = (m: Map<string, string[]>, k: string, v: string): void => {
    const xs = m.get(k) ?? [];
    if (!xs.includes(v)) xs.push(v);
    m.set(k, xs);
  };
  for (const d of input.details ?? []) {
    detailText.set(d.id, d.en ?? d.ja ?? "");
    for (const row of d.from ?? []) push(detailsOf, row, d.id);
  }
  let retired = 0;
  let active = 0;
  for (const [id, p] of Object.entries(input.promises ?? {}).sort(([a], [b]) => byNumber(a, b))) {
    if (id.startsWith("_")) continue;
    if (!ACTIVE.has(p.state) && !RETIRED.has(p.state)) throw new Error(`${id} has an unknown state ${p.state} (expected active, current or retired)`);
    if (!ACTIVE.has(p.state)) {
      retired += 1;
      continue;
    }
    active += 1;
    if (p.detail !== undefined) promiseDetail.set(id, p.detail);
    for (const row of [...(p.from ?? []), ...(p.operations ?? []), ...(p.settings ?? [])]) push(promisesOf, row, id);
  }
  return { promisesOf, detailsOf, detailText, promiseDetail, retired, active };
}

function promiseLine(ix: Index, row: string): string {
  const ps = ix.promisesOf.get(row) ?? [];
  if (ps.length === 0) return "- Promises: none";
  return `- Promises: ${ps.map((p) => (ix.promiseDetail.has(p) ? `${p} (${ix.promiseDetail.get(p)})` : p)).join(", ")}`;
}

function detailLines(ix: Index, row: string): string[] {
  return (ix.detailsOf.get(row) ?? []).map((d) => `- Requirement detail ${d}: ${ix.detailText.get(d) ?? ""}`);
}

// ---- page links ----

/**
 * The anchor prefix each kind of ID has on the seven-lists page. page.html gives op-, sc-, st-, x-, xo-, dm- and tj-.
 * rd- and nf- come from the system's own page parts (site/requirements/details.ts and nonfunctional.ts in rust-idp and amate-apple):
 * a system without them should not set config.page while it has details or non-functional requirements, or those links lead nowhere.
 */
export const ANCHOR: Record<string, string> = { op: "op-", sc: "sc-", st: "st-", x: "x-", xo: "xo-", dm: "dm-", rd: "rd-", nf: "nf-", tj: "tj-" };

/** "- Page: <url>#<anchor>" for an ID, or nothing when config.page is not set. */
export function pageLine(config: Config, kind: keyof typeof ANCHOR, id: string): string[] {
  if (config.page === undefined) return [];
  return [`- Page: ${config.page}#${ANCHOR[kind]}${encodeURIComponent(id)}`];
}

/** Stops on a config.page that is not an https URL ending with / and without #. */
export function checkPage(config: Config): void {
  if (config.page === undefined) return;
  if (!/^https:\/\/[^\s#]+\/$/.test(config.page)) throw new Error(`config.page must be an https URL ending with / and without #: ${config.page}`);
}

/** Stops on a config.fileNames value that is not a plain English file name (or ends in .md), on two objects (or two surfaces) with the same value, and on a key that names no object or screen surface. */
export function checkFileNames(config: Config, lists: SevenLists): void {
  const names = config.fileNames;
  if (names === undefined) return;
  const objects = new Set(lists.ROWS.map((r) => r.obj));
  const surfaces = new Set(lists.SCREENS.map((s) => s.surface));
  const seen = { objects: new Map<string, string>(), surfaces: new Map<string, string>() };
  for (const [key, value] of Object.entries(names)) {
    if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) || /\.md$/i.test(value)) throw new Error(`config.fileNames["${key}"] must be letters, digits, ".", "_" or "-": ${value}`);
    if (!objects.has(key) && !surfaces.has(key)) throw new Error(`config.fileNames has a key that is no object or screen surface: ${key}`);
    for (const [kind, set] of [["objects", objects], ["surfaces", surfaces]] as const) {
      if (!set.has(key)) continue;
      const other = seen[kind].get(value.toLowerCase());
      if (other !== undefined) throw new Error(`config.fileNames gives ${key} and ${other} the same name: ${value}`);
      seen[kind].set(value.toLowerCase(), key);
    }
  }
}

// ---- files for each list ----

type Files = Map<string, string>;

/** Adds one file. Paths that differ only in case count as the same file and stop the run (macOS treats them as one). */
export function put(files: Files, path: string, text: string): void {
  const low = path.toLowerCase();
  for (const have of files.keys()) {
    if (have.toLowerCase() === low) throw new Error(`file paths collide: ${have} and ${path} (the names map to the same file name)`);
  }
  files.set(path, text);
}

function opsFiles(input: Input, lists: SevenLists, ix: Index, files: Files): Map<string, string> {
  const { config } = input;
  const names = cellNames(config);
  const groups = new Map<string, Operation[]>();
  for (const row of lists.ROWS) groups.set(row.obj, [...(groups.get(row.obj) ?? []), row]);
  const fileOf = new Map<string, string>();
  // Names set in config.fileNames are taken first, so a name made for another object never moves them.
  const givenNames = [...groups.keys()].flatMap((obj) => config.fileNames?.[obj] ?? []);
  const taken = new Set(givenNames.map((v) => v.toLowerCase()));
  const used = new Set<string>(givenNames);
  for (const obj of groups.keys()) {
    const given = config.fileNames?.[obj];
    if (given === undefined && taken.has(slug(obj).toLowerCase())) throw new Error(`config.fileNames gives another object the file name of ${obj}: ${slug(obj)}`);
    let name = given ?? slug(obj);
    if (given === undefined) for (let n = 2; used.has(name) || taken.has(name.toLowerCase()); n++) name = `${slug(obj)}_${n}`;
    used.add(name);
    fileOf.set(obj, `permissions/${name}.md`);
  }
  const detailKeys = config.detail;
  for (const [obj, rows] of groups) {
    const out = [`# Objects × operations × permissions: ${obj}`, ""];
    for (const row of rows) {
      out.push(`## ${row.id} ${obj} × ${row.verb || row.type}`, ...pageLine(config, "op", row.id));
      out.push(`- Type: ${row.type}. Operation: ${row.verb || "(none)"}. Original name: ${row.orig || "(none)"}. Via: ${row.via || "(none)"}${row.mid ? `. Intermediate: ${row.mid}` : ""}`);
      const state = row.label ?? row.status;
      if (state) out.push(`- Status: ${state}`);
      if (row.cells !== undefined) out.push(`- Permissions: ${cellsText(names, row.cells)}`);
      else out.push(`- Permissions: no row (${row.label === undefined ? config.labels.closedMissing ?? "" : marksOf(config)[row.label]?.closed ?? config.labels.closedInternal ?? row.label})`);
      if (row.deny) out.push(`- When refused: ${row.deny}`);
      const scr = lists.OPSCR?.[row.id] ?? [];
      if (scr.length > 0) out.push(`- Screens: ${scr.map((s) => `${s} (${lists.SCN?.[s] ?? ""})`).join(", ")}`);
      const ext = lists.OPEXT?.[row.id] ?? [];
      if (ext.length > 0) out.push(`- External systems: ${ext.map((x) => `${x} (${lists.XN?.[x] ?? ""})`).join(", ")}`);
      const dm = lists.OPDM?.[row.id] ?? [];
      if (dm.length > 0) out.push(`- Tables written: ${dm.map(([d, t, sure]) => `${d} ${t} (${sure ? "sure" : "likely"})`).join(", ")}`);
      if (row.note) out.push(`- Note: ${row.note}`);
      out.push(promiseLine(ix, row.id), ...detailLines(ix, row.id));
      row.children.forEach((e: Entry, i) => {
        out.push(`- Entry ${i + 1}: ${e.kind} \`${e.name}\``);
        const same = e.cells !== undefined && row.cells !== undefined && e.cells.join() === row.cells.join();
        if (e.cells !== undefined && !same) out.push(`  - Permissions: ${cellsText(names, e.cells)}`);
        if (e.deny && (e.deny !== row.deny || !same)) out.push(`  - When refused: ${e.deny}`);
        for (const d of detailKeys) {
          const v = e[d.k];
          if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) continue;
          const text = Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (d.yesNo ? d.yesNo[v ? 0 : 1] : String(v)) : String(v);
          out.push(`  - ${d.label}: ${d.code ? `\`${text}\`` : text}`);
        }
        const gates = lists.GATE?.[`${row.id}#${i + 1}`] ?? [];
        if (gates.length > 0) out.push(`  - Settings that apply: ${gates.map((g) => `${g} (${lists.GN?.[g]?.n ?? ""})`).join(", ")}`);
      });
      out.push("");
    }
    put(files, fileOf.get(obj)!, out.join("\n"));
  }
  return fileOf;
}

function screenFiles(config: Config, lists: SevenLists, ix: Index, files: Files): Map<string, string> {
  const groups = new Map<string, typeof lists.SCREENS>();
  for (const s of lists.SCREENS) groups.set(s.surface, [...(groups.get(s.surface) ?? []), s]);
  const fileOf = new Map<string, string>();
  for (const [surface, screens] of groups) {
    const path = `screens/${config.fileNames?.[surface] ?? slug(surface.replace(/[（）]/g, "_"))}.md`;
    fileOf.set(surface, path);
    const out = [`# Screens: ${surface}`, ""];
    for (const s of screens) {
      out.push(`## ${s.id} ${s.name}`, ...pageLine(config, "sc", s.id));
      out.push(`- Kind: ${s.kind}. Parent: ${s.parent ? `${s.parent} (${lists.SCN?.[s.parent] ?? ""})` : "none (root)"}`);
      if (s.reach) out.push(`- How to open: ${s.reach}`);
      if (s.show_when?.length) out.push(`- Shown when: ${s.show_when.join(", ")}`);
      if (s.opens?.length) out.push(`- Opens: ${s.opens.map((o) => `${o} (${lists.SCN?.[o] ?? ""})`).join(", ")}`);
      if (s.ops?.length) out.push(`- Operations: ${s.ops.map((o) => `${o} (${lists.OPN?.[o] ?? ""})`).join(", ")}`);
      if (s.dest) out.push(`- Destination: ${s.dest.t} ${s.dest.what}${s.dest.at ? ` (${s.dest.at})` : ""}`);
      if (s.direct) out.push(`- Direct link: ${s.direct}`);
      if (s.file) out.push(`- Source: \`${s.file}\``);
      out.push(promiseLine(ix, s.id), ...detailLines(ix, s.id), "");
    }
    put(files, path, out.join("\n"));
  }
  return fileOf;
}

/** The settings file for a name: split by the name head (env: and so on), and by first letter for heads with more than 60 settings. */
export function settingFile(name: string, counts: Map<string, number>): string {
  const head = name.includes(":") ? name.slice(0, name.indexOf(":")) : "other";
  if ((counts.get(head) ?? 0) <= 60) return `settings/${slug(head)}.md`;
  const first = name.slice(head.length + 1).trim().charAt(0).toUpperCase() || "_";
  return `settings/${slug(head)}-${slug(first)}.md`;
}

function settingFiles(config: Config, lists: SevenLists, ix: Index, files: Files): Map<string, string> {
  const counts = new Map<string, number>();
  for (const s of lists.ST) {
    const head = s.name.includes(":") ? s.name.slice(0, s.name.indexOf(":")) : "other";
    counts.set(head, (counts.get(head) ?? 0) + 1);
  }
  const fileOf = new Map<string, string>();
  const groups = new Map<string, string[]>();
  for (const s of lists.ST) {
    const path = settingFile(s.name, counts);
    fileOf.set(s.id, path);
    const sc = lists.SCL[s.id];
    const gn = lists.GN?.[s.id];
    const narrows = lists.GPID?.[s.id] ?? [];
    const out = [`## ${s.id} ${s.name}`, ...pageLine(config, "st", s.id)];
    out.push(`- Stored in: ${s.place}. Scope: ${s.scope}. Who can change it: ${s.who}. How to change it: ${s.entry}. Kind: ${s.kind}`);
    if (s.default) out.push(`- Default: ${s.default}`);
    if (s.effect) out.push(`- Effect: ${s.effect}`);
    if (sc) out.push(`- Applies to: ${sc.c} (${sc.s})${sc.w ? `. ${sc.w}` : ""}`);
    if (gn) out.push(`- Effect on entries: ${gn.w ?? ""}${gn.b ? `. Before -> after: ${gn.b}` : ""}${gn.e ? `. Source: \`${gn.e}\`` : ""}`);
    if (narrows.length > 0) out.push(`- Entries it narrows: ${narrows.join(", ")}`);
    if (s.parent) out.push(`- Parent: ${s.parent}`);
    if (s.reader) out.push(`- Read at: \`${s.reader}\``);
    out.push(promiseLine(ix, s.id), ...detailLines(ix, s.id), "");
    groups.set(path, [...(groups.get(path) ?? []), out.join("\n")]);
  }
  for (const [path, parts] of groups) put(files, path, [`# Settings: ${path.slice("settings/".length, -3)}`, "", ...parts].join("\n"));
  return fileOf;
}

function externalFiles(config: Config, lists: SevenLists, ix: Index, files: Files): Map<string, string> {
  const { system } = config;
  const fileOf = new Map<string, string>();
  for (const x of lists.XS) {
    const path = `external/${slug(x.id)}.md`;
    fileOf.set(x.id, path);
    const out = [`# External system: ${x.id} ${x.name}`, ...pageLine(config, "x", x.id), ""];
    out.push(`- Kind: ${x.kind}. Direction: ${x.dir}`);
    out.push(`- Used for: ${list(x.uses)}`);
    out.push(`- Auth: ${list(x.auth)}. Called by: ${list(x.who)}`);
    out.push(`- Settings: ${list(x.settings)}`);
    out.push(`- Operations that call it: ${(x.parents ?? []).length ? (x.parents ?? []).map((p) => `${p} (${lists.OPN?.[p] ?? ""})`).join(", ") : "(none)"}`);
    if (x.fail) out.push(`- When it fails: ${x.fail.look}. ${x.fail.what}`);
    for (const e of x.exits ?? []) out.push(`- Exit: ${e.entry} (\`${e.at}\`)`);
    for (const e of x.outside ?? []) out.push(`- Outside the lists: ${e.entry}. ${e.why} (\`${e.at}\`)`);
    if (x.note) out.push(`- Note: ${x.note}`);
    out.push(promiseLine(ix, x.id), ...detailLines(ix, x.id), "");
    const ops = lists.XOR.filter((o) => o.system === x.id);
    if (ops.length > 0) {
      out.push("## External objects × operations", "");
      for (const o of ops) {
        out.push(`### ${o.id} ${o.object} × ${o.verb}`, ...pageLine(config, "xo", o.id));
        out.push(`- Called at: \`${o.tool}\``);
        out.push(`- ${system} gate: ${o.gate}`);
        out.push(`- External gate: ${o.external_gate}`);
        out.push(`- Result goes to: ${o.destination}`);
        out.push(`- Operations it triggers: ${list(o.a_ops)}. Certainty: ${o.certainty}`);
        if (o.note) out.push(`- Note: ${o.note}`);
        out.push(promiseLine(ix, o.id), ...detailLines(ix, o.id), "");
      }
    }
    put(files, path, out.join("\n"));
  }
  return fileOf;
}

function tableFiles(config: Config, lists: SevenLists, ix: Index, files: Files): Map<string, string> {
  const fileOf = new Map<string, string>();
  for (const t of lists.DMR) {
    const path = `data/${slug(t.id)}.md`;
    fileOf.set(t.id, path);
    const use = lists.DMOP?.[t.id];
    const out = [`# Data model: ${t.did} ${t.id}`, ...pageLine(config, "dm", t.did), ""];
    out.push(`- Kind: ${t.kind}. Columns besides the primary key: ${t.ncol}. Primary key: ${list(t.pk)}`);
    if (t.ms?.length) out.push(`- Unit notes: ${t.ms.join(", ")}`);
    for (const r of t.rels ?? []) out.push(`- Relation: ${r.sym} ${r.to} (${r.via})${r.why ? `. ${r.why}` : ""}${r.at ? ` (\`${r.at}\`)` : ""}`);
    for (const s of t.skip ?? []) out.push(`- Unlinked column: ${s}`);
    for (const s of t.src ?? []) out.push(`- Shape: \`${s}\``);
    for (const s of t.gap ?? []) out.push(`- Mismatch: ${s}`);
    if (use) {
      if (use.o.length) out.push(`- Operations that read or write it (sure): ${use.o.map((o) => `${o} (${lists.OPN?.[o] ?? ""})`).join(", ")}`);
      if (use.m.length) out.push(`- Operations that read or write it (likely): ${use.m.map((o) => `${o} (${lists.OPN?.[o] ?? ""})`).join(", ")}`);
      if (use.x) out.push(`- Cross-cutting table (many operations pass through it)${use.u ? `: ${use.u}` : ""}`);
    }
    out.push(promiseLine(ix, t.did), ...detailLines(ix, t.did), "");
    put(files, path, out.join("\n"));
  }
  return fileOf;
}

function stepsFile(config: Config, goals: Goal[], files: Files): void {
  if (goals.length === 0) return;
  const out = ["# Steps (to make something possible, who does what, in order)", ""];
  for (const g of goals) {
    out.push(`## ${g.id} ${g.goal ?? ""}`, ...pageLine(config, "tj", g.id));
    if (g.checked) out.push(`- Checked: ${g.checked}`);
    if (g.source) out.push(`- Source: ${g.source}`);
    if (g.needs?.length) out.push(`- Needed first: ${g.needs.join(", ")}`);
    for (const s of g.steps) {
      const refs = (["ops", "screens", "settings", "ext", "xops", "dm"] as const).flatMap((k) => s[k] ?? []);
      out.push(`- ${s.id} (${s.stage}, ${s.who}${s.provider ? `, ${s.provider}` : ""}): ${s.does ?? ""}${refs.length ? ` (${refs.join(", ")})` : ""}`);
    }
    out.push("");
  }
  put(files, "steps.md", out.join("\n"));
}

function requirementFiles(input: Input, ix: Index, files: Files): void {
  const details = input.details ?? [];
  if (details.length > 0) {
    const out = ["# Requirement details (rules a test can turn red)", ""];
    const promisesOfDetail = new Map<string, string[]>();
    for (const [p, d] of ix.promiseDetail) promisesOfDetail.set(d, [...(promisesOfDetail.get(d) ?? []), p]);
    for (const d of details) {
      out.push(`## ${d.id}`, ...pageLine(input.config, "rd", d.id));
      out.push(`- Text: ${d.en ?? d.ja ?? ""}`);
      out.push(`- From rows: ${list(d.from)}`);
      out.push(`- Promises: ${list(promisesOfDetail.get(d.id))}`, "");
    }
    put(files, "details.md", out.join("\n"));
  }
  const nf = input.nonfunctional ?? [];
  if (nf.length > 0) {
    const out = ["# Non-functional requirements", ""];
    for (const n of nf) {
      out.push(`## ${n.id}${n.kind ? ` (${n.kind})` : ""}`, ...pageLine(input.config, "nf", n.id));
      out.push(`- Text: ${n.en ?? n.ja ?? ""}`);
      out.push(promiseLine(ix, n.id), "");
    }
    put(files, "nonfunctional.md", out.join("\n"));
  }
  const nd = input.noDetail ?? [];
  if (nd.length > 0) {
    const out = ["# Rows with no requirement detail, and why", ""];
    for (const n of nd) out.push(`- ${n.id}: ${n.en ?? n.ja ?? ""}`);
    put(files, "no-detail.md", `${out.join("\n")}\n`);
  }
}

function legendFile(input: Input, files: Files): void {
  const { config } = input;
  const out = [`# Legend (a copy of the legend on the ${config.system} seven-lists page)`, ""];
  out.push("## Permission columns", "");
  for (const a of config.actors) out.push(`- **${a.label}**${a.relations ? " (columns split by relation to the object)" : ""}: ${plain(a.legend)}`);
  out.push("", "## Relations to the object", "");
  for (const r of config.relations) out.push(`- **${r.title ?? r.k}** (${r.k}): ${r.name}`);
  out.push("", "## Permission marks", "");
  const used = new Set<string>();
  for (const r of input.lists.ROWS) for (const c of [...(r.cells ?? []), ...r.children.flatMap((e) => e.cells ?? [])]) used.add(c);
  for (const [mark, meaning] of Object.entries(MARKS)) if (used.has(mark) || CORE_MARKS.has(mark)) out.push(`- ${mark}: ${meaning}`);
  for (const mark of [...used].filter((m) => !Object.hasOwn(MARKS, m)).sort()) out.push(`- ${mark}: (a mark with no written meaning: answer that it has not been checked)`);
  out.push("- Permissions: no row: the permission table has no row for the operation (no cell in any column). For example, it runs on an internal trigger, or only an operations tool runs it. The text in parentheses and the note give the reason");
  out.push("", "## Entry fields", "");
  for (const d of config.detail) out.push(`- **${d.label}**`);
  out.push("", "## Screen terms", "");
  for (const [k, v] of Object.entries(config.screens.gloss)) out.push(`- **${k}**: ${plain(v)}`);
  for (const [k, v] of Object.entries(config.text)) {
    const t = plain(v);
    if (t) out.push("", `## ${k}`, "", t);
  }
  out.push(
    "",
    "## Promises",
    "",
    "\"From rows\" and \"Requirement detail\" may show numbers from outside the seven lists (for example numbers starting with P-). They belong to other documents in the system repo and are not in this folder.",
    "",
    "\"Promises\" on a row lists the promises in the ledger that came from that row (active only). The number in parentheses is the requirement detail the promise guards. Tests keep promises. Whether mutation tests checked them is not written in this folder. \"none\" means the row has no promise. One row can carry several promises, each guarding a different behavior.",
  );
  put(files, "legend.md", `${out.join("\n")}\n`);
}

function indexFile(input: Input, lists: SevenLists, ix: Index, maps: Record<string, Map<string, string>>, files: Files): void {
  const { config } = input;
  const has = (p: string): boolean => files.has(p);
  const out = [`# ${config.system} index`, ""];
  out.push(
    `This file and every path it points to are relative to this folder. The answering rules are in SKILL.md and answering.md.`,
    "",
    "## Which file to read for which question",
    "",
    `- \`permissions/<object>.md\` (${lists.ROWS.length} operations): objects × operations × permissions. "Who can do this operation?" Look the object up in "Object index" below. Permission columns: ${cellNames(config).join(", ")}.`,
    `- \`screens/<surface>.md\` (${lists.SCREENS.length} rows): screens and menus. "Where do I do it from?"`,
    `- \`settings/<name head>.md\` (${lists.ST.length} rows): settings. "What is this setting?", "What is the default?", "Which entries does it affect?" Look the name up in "Settings index" below.`,
    `- \`external/<id>.md\` (${lists.XS.length} external systems, ${lists.XOR.length} external objects × operations): "Which outside systems does it connect to?", "What does it do there?", "What happens when one fails?"`,
    `- \`data/<table>.md\` (${lists.DMR.length} tables): "Where is it recorded?", "Which operations read or write this table?"`,
  );
  if (has("steps.md")) out.push("- `steps.md`: \"To make something possible, who does what, in order?\" Answer only for the goals written there.");
  if (has("details.md")) out.push("- `details.md`: rules a test can turn red, and the promises that guard them. \"Is this behavior guaranteed?\"");
  if (has("nonfunctional.md")) out.push("- `nonfunctional.md`: non-functional requirements (uptime, speed, security and so on).");
  if (has("no-detail.md")) out.push("- `no-detail.md`: rows decided to have no requirement detail, and why.");
  out.push("- `legend.md`: read only when unsure what a mark or a field means.");
  for (const h of input.hand ?? []) out.push(`- \`${HAND}/${h}\`: written by people.`);
  out.push("", "## Object index", "", "A word the indexes do not hold (another wording, a path name, a setting value and so on) may be searched for as text across every file in this folder.", "", "| object | file | operations | entries |", "|---|---|---|---|");
  const objs = new Map<string, { ops: string[]; entries: string[] }>();
  for (const r of lists.ROWS) {
    const o = objs.get(r.obj) ?? { ops: [], entries: [] };
    o.ops.push(`${r.id} ${r.verb || r.type}`);
    for (const e of r.children) o.entries.push(e.name.replaceAll("|", "\\|"));
    objs.set(r.obj, o);
  }
  for (const [obj, o] of objs) out.push(`| ${obj} | \`${maps.ops!.get(obj)}\` | ${o.ops.join(", ")} | ${o.entries.map((e) => `\`${e}\``).join(", ")} |`);
  out.push("", "## Screen index", "", "| surface | file |", "|---|---|");
  for (const [surface, path] of maps.screens!) out.push(`| ${surface} | \`${path}\` |`);
  out.push("", "## Settings index", "", "| setting | name | file |", "|---|---|---|");
  for (const s of lists.ST) out.push(`| ${s.id} | ${s.name} | \`${maps.settings!.get(s.id)}\` |`);
  out.push("", "## External system index", "", "| id | name | file |", "|---|---|---|");
  for (const x of lists.XS) out.push(`| ${x.id} | ${x.name} | \`${maps.external!.get(x.id)}\` |`);
  out.push("", "## Data model index", "", "| id | table | file |", "|---|---|---|");
  for (const t of lists.DMR) out.push(`| ${t.did} | ${t.id} | \`${maps.tables!.get(t.id)}\` |`);
  out.push("", "## Source", "", `- repo: ${input.source.repo} (the version is the commit that holds this folder)`, `- seven-lists folder: ${input.source.data}`, ...(config.page === undefined ? [] : [`- page: ${config.page} (each ID's "Page:" line links to its row there)`]), `- promises: ${ix.active} active (${ix.retired} retired, ${ix.active + ix.retired} in all)`, "- Details are in `source.json`.");
  put(files, "index.md", `${out.join("\n")}\n`);
}

/**
 * Makes the skill name from the repo name. The system name (config.system) can repeat across repos (amate and amate-apple are both "amate").
 * Keeps only lower-case letters, digits and single "-", within 64 characters. Stops when no letter or digit is left.
 */
export function skillName(repo: string): string {
  const base = (repo.split("/").pop() as string)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (base === "") throw new Error(`the repo name ${repo} leaves no character usable in a skill name (a-z, 0-9)`);
  return `spec-qa-${base}`.slice(0, 64).replace(/-+$/, "");
}

function skillFile(input: Input, files: Files): void {
  const { config } = input;
  const name = skillName(input.source.repo);
  const template = readFileSync(SKILL_TEMPLATE, "utf8");
  const own = input.handRules?.trim() ? input.handRules.trim() : "(no rules for this system alone)";
  const hand = (input.hand ?? []).length ? (input.hand ?? []).map((h) => `- \`${HAND}/${h}\``).join("\n") : "(none)";
  const text = template
    .replaceAll("{{name}}", name)
    .replaceAll("{{system}}", config.system)
    .replaceAll("{{repo}}", input.source.repo)
    .replaceAll("{{own_rules}}", own)
    .replaceAll("{{hand}}", hand);
  put(files, "SKILL.md", text);
  put(files, "answering.md", readFileSync(RULES, "utf8").replaceAll("{{system}}", config.system));
}

// ---- whole ----

export function generate(input: Input): Files {
  checkPage(input.config);
  const lists = complete(input.lists, input.config);
  checkFileNames(input.config, lists);
  const ix = indexLinks(input);
  const files: Files = new Map();
  const maps = {
    ops: opsFiles(input, lists, ix, files),
    screens: screenFiles(input.config, lists, ix, files),
    settings: settingFiles(input.config, lists, ix, files),
    external: externalFiles(input.config, lists, ix, files),
    tables: tableFiles(input.config, lists, ix, files),
  };
  stepsFile(input.config, input.goals ?? lists.TJ ?? [], files);
  requirementFiles(input, ix, files);
  legendFile(input, files);
  indexFile(input, lists, ix, maps, files);
  skillFile(input, files);
  const sums = Object.fromEntries(
    [...files.entries()].sort(([a], [b]) => cmp(a, b)).map(([p, t]) => [p, createHash("sha256").update(t).digest("hex")]),
  );
  const source = {
    system: input.config.system,
    repo: input.source.repo,
    data: input.source.data,
    ledger: input.source.ledger ?? null,
    inputs: input.source.inputs,
    promises: { active: ix.active, retired: ix.retired },
    // The tool files' sha256 is written too, so a system CI that turns red after a tool change can tell why
    tool: Object.fromEntries(
      [
        ["qa/generate.ts", fileURLToPath(import.meta.url)],
        ["qa/SKILL.template.md", SKILL_TEMPLATE],
        ["qa/answering.md", RULES],
      ].map(([k, path]) => [k, createHash("sha256").update(readFileSync(path!)).digest("hex")]),
    ),
    files: sums,
  };
  put(files, "source.json", `${JSON.stringify(source, null, 1)}\n`);
  return files;
}

const readJson = <T>(path: string): T | undefined => (existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : undefined);

/** undefined when the file is missing. Stops when the file exists but the key is not an array (a wrong shape is never skipped silently). */
export function arrayIn<T>(path: string, key: string): T[] | undefined {
  const raw = readJson<Record<string, unknown>>(path);
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw[key])) throw new Error(`${path} has no array ${key}`);
  return raw[key] as T[];
}

export function loadInput(args: { data: string; ledger?: string; out: string; repo: string; root?: string; lists?: string[] }): Input {
  // The QA names became English on 2026-12-16. A hand-written folder left under its old name would be dropped silently, so stop.
  for (const old of [join(args.out, "手書き"), join(args.out, HAND, "決め.md")]) {
    if (existsSync(old)) throw new Error(`hand-written file under its old name: ${old} (git mv it to manual/rules.md as README says)`);
  }
  const config = readJson<Config>(join(args.data, "config.json"));
  if (config === undefined) throw new Error(`${args.data} needs config.json`);
  const parts = args.lists ?? [join(args.data, "lists.json")];
  if (parts.length === 0) throw new Error("--lists names no file");
  const merged: Record<string, unknown> = {};
  for (const part of parts) {
    const one = readJson<Record<string, unknown>>(part);
    if (one === undefined) throw new Error(`${part} is missing`);
    Object.assign(merged, one);
  }
  const lists = merged as SevenLists;
  const handDir = join(args.out, HAND);
  const hand = existsSync(handDir)
    ? readdirSync(handDir)
        .filter((f) => f.endsWith(".md") && statSync(join(handDir, f)).isFile())
        .sort()
    : [];
  const handRules = hand.includes("rules.md") ? readFileSync(join(handDir, "rules.md"), "utf8") : undefined;
  const root = args.root ?? process.cwd();
  const outsideTree = (p: string): boolean => {
    const r = relative(root, p);
    return r.startsWith("..") || isAbsolute(r);
  };
  const rel = (p: string): string => relative(root, p) || ".";
  const inputs: Record<string, string> = {};
  const hashOf = (path: string, key = rel(path)): void => {
    if (!existsSync(path)) return;
    if (Object.hasOwn(inputs, key)) throw new Error(`two inputs in source.json share the key ${key}`);
    inputs[key] = createHash("sha256").update(readFileSync(path)).digest("hex");
  };
  for (const f of ["config.json", "details.json", "steps.json", "nonfunctional.json", "no_detail.json"]) hashOf(join(args.data, f));
  // A file outside the tree (such as a CI temp folder) is keyed by its place in --lists, not its path, so local and CI output match
  parts.forEach((part, i) => hashOf(part, outsideTree(part) ? `(outside the tree) lists[${i}]` : rel(part)));
  if (args.ledger !== undefined) hashOf(join(args.ledger, "promises.json"));
  for (const f of hand) hashOf(join(handDir, f));
  const promises = args.ledger === undefined ? undefined : readJson<Record<string, LedgerPromise>>(join(args.ledger, "promises.json"));
  if (args.ledger !== undefined && promises === undefined) throw new Error(`${args.ledger} has no promises.json`);
  return {
    config,
    lists,
    details: arrayIn<Detail>(join(args.data, "details.json"), "RD"),
    goals: readJson<Goal[]>(join(args.data, "steps.json")),
    nonfunctional: arrayIn<Nonfunctional>(join(args.data, "nonfunctional.json"), "NF"),
    noDetail: arrayIn<NoDetail>(join(args.data, "no_detail.json"), "ND"),
    promises,
    source: { repo: args.repo, data: rel(args.data), ledger: args.ledger === undefined ? undefined : rel(args.ledger), inputs },
    hand: hand.filter((f) => f !== "rules.md"),
    handRules,
  };
}

/** Lists the files under out, except manual/, as relative paths. */
export function ownedFiles(out: string): string[] {
  if (!existsSync(out)) return [];
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const rel = relative(out, path);
      if (rel === HAND) continue;
      if (statSync(path).isDirectory()) walk(path);
      else found.push(rel);
    }
  };
  walk(out);
  return found.sort();
}

/** Writes the files. With check, writes nothing and returns the differences. */
export function sync(out: string, files: Files, check: boolean): string[] {
  const diffs: string[] = [];
  const have = new Set(ownedFiles(out));
  for (const [rel, text] of files) {
    const path = join(out, rel);
    const old = existsSync(path) ? readFileSync(path, "utf8") : undefined;
    if (old !== text) diffs.push(old === undefined ? `missing: ${rel}` : `differs: ${rel}`);
    if (!check && old !== text) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    have.delete(rel);
  }
  for (const rel of have) {
    diffs.push(`extra: ${rel}`);
    if (!check) rmSync(join(out, rel));
  }
  return diffs;
}

function main(): number {
  const { values } = parseArgs({
    options: {
      data: { type: "string" },
      ledger: { type: "string" },
      out: { type: "string" },
      repo: { type: "string" },
      root: { type: "string" },
      lists: { type: "string" },
      check: { type: "boolean", default: false },
    },
  });
  if (!values.data || !values.out || !values.repo) {
    process.stderr.write(
      "usage: node qa/generate.ts --data <seven-lists folder> --out <requirements/qa> --repo <owner/name> [--ledger <.vicara/ledger>] [--root <system tree>] [--lists <merged seven-lists file,...>] [--check]\n",
    );
    return 2;
  }
  const input = loadInput({ data: values.data, ledger: values.ledger, out: values.out, repo: values.repo, root: values.root, lists: values.lists?.split(",").filter(Boolean) });
  const files = generate(input);
  const diffs = sync(values.out, files, values.check);
  for (const d of diffs) process.stdout.write(`${d}\n`);
  process.stdout.write(`# ${files.size} files. ${diffs.length} differences${values.check ? " (nothing written)" : ""}\n`);
  return values.check && diffs.length > 0 ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
