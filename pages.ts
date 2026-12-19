// pages.ts: lists, for each page of a system's site, the commits that changed what the page describes after the page
// was last changed or last reviewed. A session reads the list, rewrites the pages that need it, and moves the mark.
//
// The map is the system's site/doc-sources.json (the form rust-idp's scripts/doc-drift.py reads):
//   { "pages": { "<page>": { "sources": ["<path from the root>", ...], "reviewed": "<commit>" | null, "reason"?: "..." } },
//     "dirs"?: { "<lang>": "<folder of that language's pages>" } }       (dirs default: en → site/en, ja → site/ja)
// A page is <dir>/<page>.md in any of the dirs. Its base is the older of its files' last commits; a reviewed commit that
// the base does not contain moves the base forward. A page with no sources needs a reason and is not counted.
//
// node pages.ts --root <system tree> [--sources <path from the root>] [--out <file>]
// The first line of the output is <!-- pages: N -->, N = the number of pages with at least one such commit.
// Ends with 0 whatever N is (an old page is not a broken one), 1 when the map is wrong, 2 on a usage error.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { isMain } from "./main.ts";

type Entry = { sources: string[]; reviewed?: string | null; reason?: string };
export type PagesMap = { pages: Record<string, Entry>; dirs?: Record<string, string> };

export class MapError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(problems.join("\n"));
    this.problems = problems;
  }
}

const DEFAULT_DIRS: Record<string, string> = { en: "site/en", ja: "site/ja" };

const git = (root: string, args: string[]): { ok: boolean; out: string } => {
  const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (r.error) throw r.error;
  return { ok: r.status === 0, out: (r.stdout ?? "").trim() };
};
const gitOut = (root: string, args: string[]): string => {
  const r = git(root, args);
  if (!r.ok) throw new Error(`git ${args.join(" ")} failed in ${root}`);
  return r.out;
};
const isAncestor = (root: string, a: string, b: string): boolean => git(root, ["merge-base", "--is-ancestor", a, b]).ok;
const info = (root: string, sha: string): string => gitOut(root, ["show", "-s", "--format=%h %cs", sha]);

/** The older of two commits: the ancestor when one contains the other, else the one committed first. */
const older = (root: string, a: string, b: string): string => {
  if (isAncestor(root, a, b)) return a;
  if (isAncestor(root, b, a)) return b;
  const time = (s: string) => Number(gitOut(root, ["show", "-s", "--format=%ct", s]));
  return time(a) <= time(b) ? a : b;
};

/** Page names (path under the dir, without .md) of every .md file below dir. */
const pagesIn = (dir: string): string[] => {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith(".md")) out.push(relative(dir, p).split("\\").join("/").slice(0, -3));
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
};

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Reads and checks the map. Every problem found is collected before stopping. */
export function readMap(root: string, file: string): PagesMap {
  const path = join(root, file);
  if (!existsSync(path)) throw new MapError([`${file} がない`]);
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new MapError([`${file} が JSON として読めない（${(e as Error).message}）`]);
  }
  if (!isObject(data) || !isObject(data.pages)) throw new MapError([`${file} に pages の object がない`]);
  if (data.dirs !== undefined && (!isObject(data.dirs) || !Object.values(data.dirs).every((v) => typeof v === "string")))
    throw new MapError([`${file} の dirs は、言葉から folder への object にする`]);
  const map = data as PagesMap;
  const dirs = map.dirs ?? DEFAULT_DIRS;
  const problems: string[] = [];
  const onDisk = new Set(Object.values(dirs).flatMap((d) => pagesIn(join(root, d))));
  for (const page of [...onDisk].sort()) if (!Object.hasOwn(map.pages, page)) problems.push(`${page}: ${file} にない`);
  for (const [page, entry] of Object.entries(map.pages).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!onDisk.has(page)) problems.push(`${page}: ${Object.values(dirs).join(" にも ")} にも頁がない`);
    if (!isObject(entry) || !Array.isArray(entry.sources) || !entry.sources.every((s) => typeof s === "string")) {
      problems.push(`${page}: sources が文字列の配列でない`);
      continue;
    }
    for (const s of entry.sources) if (!existsSync(join(root, s))) problems.push(`${page}: 道 ${s} が実在しない`);
    if (entry.sources.length === 0 && !(typeof entry.reason === "string" && entry.reason.trim()))
      problems.push(`${page}: sources が空なのに reason がない`);
    const r = entry.reviewed;
    if (r !== undefined && r !== null && (typeof r !== "string" || !/^[0-9a-f]{7,40}$/.test(r) || !git(root, ["rev-parse", "--verify", "--quiet", `${r}^{commit}`]).ok))
      problems.push(`${page}: reviewed ${JSON.stringify(r)} が commit として引けない`);
  }
  if (problems.length) throw new MapError(problems);
  return map;
}

export type PageReport = { page: string; base: string; commits: Array<{ sha: string; date: string; subject: string }> | null; reason?: string };

export function report(root: string, map: PagesMap): PageReport[] {
  const dirs = Object.values(map.dirs ?? DEFAULT_DIRS);
  const out: PageReport[] = [];
  for (const [page, entry] of Object.entries(map.pages).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const lasts = dirs
      .map((d) => `${d}/${page}.md`)
      .filter((f) => existsSync(join(root, f)))
      .map((f) => gitOut(root, ["log", "-1", "--format=%H", "--", f]))
      .filter((sha) => sha !== "");
    if (lasts.length === 0) throw new MapError([`${page}: 頁の file に commit がない`]);
    const pageBase = lasts.reduce((a, b) => older(root, a, b));
    const reviewed = entry.reviewed ?? undefined;
    const base = reviewed !== undefined && !isAncestor(root, reviewed, pageBase) ? `reviewed ${info(root, reviewed)}` : `頁 ${info(root, pageBase)}`;
    if (entry.sources.length === 0) {
      out.push({ page, base, commits: null, reason: entry.reason });
      continue;
    }
    // Only commits that neither the page's last commit nor the reviewed commit contain.
    const excludes = [`^${pageBase}`, ...(reviewed !== undefined ? [`^${reviewed}`] : [])];
    const log = gitOut(root, ["log", "--no-merges", "--format=%h%x09%cs%x09%s", "HEAD", ...excludes, "--", ...entry.sources]);
    const commits = log
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [sha, date, ...rest] = line.split("\t");
        return { sha, date, subject: rest.join("\t") };
      });
    out.push({ page, base, commits });
  }
  return out;
}

export function render(reports: PageReport[], label: string): string {
  const stale = reports.filter((r) => r.commits !== null && r.commits.length > 0);
  const lines = [`<!-- pages: ${stale.length} -->`, `# ${label} の頁の見直し`, "", "| 頁 | 基準 | その後の commit |", "|---|---|---|"];
  for (const r of reports) lines.push(`| ${r.page} | ${r.base} | ${r.commits === null ? "対象外" : r.commits.length} |`);
  for (const r of reports) {
    if (r.commits === null || r.commits.length === 0) continue;
    lines.push("", `## ${r.page}（基準 ${r.base}）`, "");
    for (const c of r.commits) lines.push(`- \`${c.sha}\` ${c.date} ${codeSpan(c.subject)}`);
  }
  lines.push(
    "",
    "頁を直したら、または直すところが無いと確かめたら、その頁の reviewed をそのときの commit に進める。",
  );
  return `${lines.join("\n")}\n`;
}

/**
 * A commit subject as a Markdown code span. The report goes into an issue of another repo, where a bare #12 would link
 * to that repo's own issue 12 and @name would notify a person. The fence is one backtick longer than the longest run
 * inside, with a space on each side when the text starts or ends with a backtick.
 */
export function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

const USAGE = "usage: node pages.ts --root <system tree> [--sources <path from the root>] [--label <name>] [--out <file>]";

export function main(argv: string[]): number {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (["--root", "--sources", "--label", "--out"].includes(a) && i + 1 < argv.length && !argv[i + 1].startsWith("--")) args[a.slice(2)] = argv[++i];
    else {
      console.error(`unknown or incomplete argument: ${a}\n${USAGE}`);
      return 2;
    }
  }
  if (args.root === undefined) {
    console.error(`missing: --root\n${USAGE}`);
    return 2;
  }
  const file = args.sources ?? "site/doc-sources.json";
  // Every failure inside ends with 2 and keeps its stack, so that 1 always means a wrong map
  try {
    if (!git(args.root, ["rev-parse", "--git-dir"]).ok) {
      console.error(`${args.root} is not a git tree`);
      return 2;
    }
    // A shallow clone ends its history early, so every page would be counted from that end (0 pages at --depth 1). actions/checkout is shallow by default
    if (git(args.root, ["rev-parse", "--is-shallow-repository"]).out === "true") {
      console.error(`${args.root} is a shallow clone: fetch its whole history first (actions/checkout: fetch-depth: 0)`);
      return 2;
    }
    const text = render(report(args.root, readMap(args.root, file)), args.label ?? relative(".", args.root) ?? ".");
    if (args.out !== undefined) writeFileSync(args.out, text);
    else process.stdout.write(text);
    return 0;
  } catch (e) {
    // 1 means the map is wrong; anything else (git missing or failing on a path outside the tree, an --out that cannot be written, ...) keeps its stack and ends with 2
    if (!(e instanceof MapError)) { console.error((e as Error).stack ?? String(e)); return 2; }
    console.log(`## ${file} の誤り\n\n${e.problems.map((p) => `- ${p}`).join("\n")}`);
    return 1;
  }
}

if (isMain(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
