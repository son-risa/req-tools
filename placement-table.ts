// Writes the placement table in placement.md (en) and placement_ja.md (ja) from placement.json.
// node placement-table.ts [--root <dir>] [--check]
//   The table goes between <!-- gen:placement --> and <!-- /gen:placement -->.
//   --check: writes nothing; exits 1 if a document differs from what this tool would write.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export type Lang = "en" | "ja";
export type Text = Record<Lang, string>;
export type Check = { repo: string; visibility: "public" | "private"; paths?: string[] };
export type Row = { what: Text; where: Text; public: Text; checks?: Check[] };
export type Placement = { rows: Row[] };

export const START = "<!-- gen:placement -->";
export const END = "<!-- /gen:placement -->";
const HEAD: Record<Lang, string> = {
  en: "| What | Where | Public |\n|---|---|---|",
  ja: "| 置くもの | 置き場 | 公開 |\n|---|---|---|",
};

function cell(s: string): string {
  if (s.includes("|") || s.includes("\n")) throw new Error(`a cell holds | or a line break: ${s}`);
  return s;
}

export function table(p: Placement, lang: Lang): string {
  if (!Array.isArray(p.rows) || p.rows.length === 0) throw new Error("placement.json has no rows");
  const rows = p.rows.map((r, i) => {
    for (const k of ["what", "where", "public"] as const) {
      if (typeof r[k]?.[lang] !== "string" || r[k][lang] === "") throw new Error(`row ${i + 1}: ${k}.${lang} is missing`);
    }
    return `| ${cell(r.what[lang])} | ${cell(r.where[lang])} | ${cell(r.public[lang])} |`;
  });
  return `${HEAD[lang]}\n${rows.join("\n")}`;
}

export function splice(doc: string, body: string, name: string): string {
  const a = doc.indexOf(START);
  const b = doc.indexOf(END);
  if (a === -1 || b === -1 || b < a || doc.indexOf(START, a + 1) !== -1 || doc.indexOf(END, b + 1) !== -1) {
    throw new Error(`${name}: needs exactly one ${START} … ${END}`);
  }
  return `${doc.slice(0, a + START.length)}\n${body}\n${doc.slice(b)}`;
}

function main(): number {
  const { values } = parseArgs({ options: { root: { type: "string", default: "." }, check: { type: "boolean", default: false } } });
  const root = values.root!;
  const p = JSON.parse(readFileSync(join(root, "placement.json"), "utf8")) as Placement;
  let bad = 0;
  for (const [file, lang] of [["placement.md", "en"], ["placement_ja.md", "ja"]] as const) {
    const path = join(root, file);
    const before = readFileSync(path, "utf8");
    const after = splice(before, table(p, lang), file);
    if (after === before) continue;
    if (values.check) {
      console.log(`would change: ${file}`);
      bad++;
    } else {
      writeFileSync(path, after);
      console.log(`wrote: ${file}`);
    }
  }
  if (values.check && bad === 0) console.log("placement tables match placement.json");
  return bad ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main());
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
