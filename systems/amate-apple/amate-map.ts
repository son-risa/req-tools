import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

// Maps the requests (method and path) that amate-apple sends to the AMATE portal onto rows (A-xxx) of amate's six lists.
// Input is the public son-risa/amate (the six lists' base.json and browser-session.ts). Moved from req-tools-private to the public req-tools on 2026-12-19.
// Path rewriting follows API_ALIASES in amate's src/api/browser-session.ts (portal /api/* to core /v1/*).
//   node systems/amate-apple/amate-map.ts --apple <amate-apple tree> --base <base.json of amate's six lists>
//     --aliases <amate's browser-session.ts> --calls systems/amate-apple/ios-calls.txt --out systems/amate-apple/amate-map

type Json = Record<string, any>;

const { values: a } = parseArgs({
  options: {
    apple: { type: "string" },
    base: { type: "string" },
    aliases: { type: "string" },
    calls: { type: "string" },
    out: { type: "string" },
    "base-from": { type: "string", default: "" },
    "aliases-from": { type: "string", default: "" },
  },
});
if (!a.apple || !a.base || !a.aliases || !a.calls || !a.out) {
  process.stderr.write("使い方: node amate-map.ts --apple <木> --base <base.json> --aliases <browser-session.ts> --calls <ios-calls.txt> --out <出力の頭>\n");
  process.exit(2);
}

const norm = (p: string) => p.replace(/:[A-Za-z_][A-Za-z0-9_]*/g, ":id");

const aliasText = readFileSync(a.aliases, "utf8");
const block = aliasText.slice(aliasText.indexOf("API_ALIASES"), aliasText.indexOf("]);", aliasText.indexOf("API_ALIASES")));
const aliases = new Map<string, string>();
for (const m of block.matchAll(/^\s*\["([A-Z]+) (\S+)", "(\S+)"\],?$/gm)) aliases.set(`${m[1]} ${norm(m[2]!)}`, norm(m[3]!));
if (!aliases.size) throw new Error(`${a.aliases} から API_ALIASES の行が読めない`);
// The tail of API_ALIASES adds the browser-tagged /v1/admin/* as /api/admin/*
const aliasOf = (method: string, path: string): string | undefined =>
  aliases.get(`${method} ${path}`) ?? (path.startsWith("/api/admin/") ? `/v1/admin/${path.slice("/api/admin/".length)}` : undefined);

const base: Json = JSON.parse(readFileSync(a.base, "utf8"));
const rowsOf = new Map<string, Set<string>>();
for (const row of base.ROWS as Json[]) {
  for (const c of row.children ?? []) {
    if (c.kind !== "API の道") continue;
    const m = String(c.name).match(/^((?:[A-Z]+・)*[A-Z]+) (\/\S*)/);
    if (!m) continue;
    for (const method of m[1]!.split("・")) {
      const k = `${method} ${norm(m[2]!)}`;
      rowsOf.set(k, (rowsOf.get(k) ?? new Set()).add(row.id));
    }
  }
}

const xops: Json = JSON.parse(readFileSync(join(a.apple, "site/requirements/data/xops.json"), "utf8"));
const xoOf = new Map<string, string[]>();
for (const r of xops.XOR as Json[]) for (const x of r.routes ?? []) xoOf.set(x.path, [...(xoOf.get(x.path) ?? []), r.id]);

const calls = readFileSync(a.calls, "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => /^[A-Z]+ \//.test(l))
  .map((l) => {
    const [method, path] = l.split(" ") as [string, string];
    // In the survey copy, words that hit the secrets gate were masked with capitals and _ (e.g. one word under keychain). Lower-case them and drop the _
    const unmasked = path.split("/").map((s) => (/^[A-Z][A-Z_]+$/.test(s) ? s.toLowerCase().replaceAll("_", "") : s)).join("/");
    return { method, path: norm(unmasked) };
  });

const out = calls.map(({ method, path }) => {
  const alias = aliasOf(method, path);
  const core = alias ?? path;
  const rows = [...(rowsOf.get(`${method} ${core}`) ?? [])].sort();
  return { method, path, xo: xoOf.get(path) ?? [], core, via: alias ? "API_ALIASES" : "そのまま", amate: rows };
});

// If the paths in the catalog (routes.md) and in ios-calls disagree, one of them is stale
const listed = new Set(xoOf.keys());
const called = new Set(out.map((r) => r.path));
const onlyListed = [...listed].filter((p) => !called.has(p)).sort();
const onlyCalled = [...called].filter((p) => !listed.has(p)).sort();

const head = git(a.apple);
const json = {
  _why: [
    "amate-apple が AMATE の portal に出す要求を、amate の 6 覧の行（A-xxx）に対応づけた表（systems/amate-apple/amate-map.ts の出力。手で直さない）",
    "入力は公開の son-risa/amate。amate の 7 覧ができたら、作り直すのはこの表だけで、amate-apple の 7 覧は動かない",
    "core は amate の core の道。via は API_ALIASES で読み替えたか、そのままか。amate が空の行は、amate の 6 覧に当たる行が無いもの。道の :param は :id にそろえた",
  ],
  sources: { "amate-apple": head, base: a["base-from"], aliases: a["aliases-from"], calls: "systems/amate-apple/ios-calls.txt" },
  counts: { calls: out.length, matched: out.filter((r) => r.amate.length).length, unmatched: out.filter((r) => !r.amate.length).length },
  routesOnlyInList: onlyListed,
  routesOnlyInCalls: onlyCalled,
  calls: out,
};
writeFileSync(`${a.out}.json`, JSON.stringify(json, null, 1) + "\n");

const md = [
  "# amate-apple の要求と amate の 6 覧の行の対応",
  "",
  "`systems/amate-apple/amate-map.ts` の出力（手で直さない）。入力は公開の son-risa/amate。",
  "",
  `amate-apple \`${head.slice(0, 7)}\`・amate の 6 覧 ${a["base-from"] || "?"}・API_ALIASES ${a["aliases-from"] || "?"}。要求 ${json.counts.calls} 本のうち、amate の行に当たった ${json.counts.matched} 本、当たらない ${json.counts.unmatched} 本。`,
  "",
];
if (onlyListed.length || onlyCalled.length) {
  md.push(`目録（routes.md）にだけ在る道: ${onlyListed.map((p) => `\`${p}\``).join("・") || "無し"}。ios-calls にだけ在る道: ${onlyCalled.map((p) => `\`${p}\``).join("・") || "無し"}。`, "");
}
md.push("## 当たらない要求", "", "| method | 道 | 外部の物×処理 | core の道 | 読み替え |", "|---|---|---|---|---|");
for (const r of out.filter((r) => !r.amate.length)) md.push(`| ${r.method} | \`${r.path}\` | ${r.xo.join("・")} | \`${r.core}\` | ${r.via} |`);
md.push("", "## 全体", "", "| method | 道 | 外部の物×処理 | core の道 | amate の行 |", "|---|---|---|---|---|");
for (const r of out) md.push(`| ${r.method} | \`${r.path}\` | ${r.xo.join("・")} | \`${r.core}\` | ${r.amate.join("・") || "（無し）"} |`);
writeFileSync(`${a.out}.md`, md.join("\n") + "\n");
process.stdout.write(`要求 ${json.counts.calls}・当たった ${json.counts.matched}・当たらない ${json.counts.unmatched}・目録にだけ ${onlyListed.length}・ios-calls にだけ ${onlyCalled.length}\n`);

function git(root: string): string {
  try {
    const h = readFileSync(join(root, ".git/HEAD"), "utf8").trim();
    if (!h.startsWith("ref: ")) return h;
    return readFileSync(join(root, ".git", h.slice(5)), "utf8").trim();
  } catch {
    return "?";
  }
}
