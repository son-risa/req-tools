// 7 覧の file の目印（<欄>_mark）を、実装の在処（<欄> の file:行）に直す。在処は手で書かない。
// node requirements/places.ts [--check]
//   --check: 書き出さずに、今の file と同じかだけを見る（違えば 1）
// 目印は { file, find }（file の中にちょうど 1 回在る文字列）か、その配列。配列なら在処も配列にする。
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

type Mark = { file: string; find: string };

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "requirements/data");
const SOURCES = ["rows.json", "settings.json", "external.json", "xops.json", "dmodel.json"];

class Stop extends Error {}

function resolveMark(m: Mark, where: string): string {
  let text: string;
  try {
    text = readFileSync(join(ROOT, m.file), "utf8");
  } catch {
    throw new Stop(`${where}: ${m.file} が無い`);
  }
  const at = text.indexOf(m.find);
  if (at === -1 || text.indexOf(m.find, at + 1) !== -1) {
    throw new Stop(`${where}: ${m.file} に ${JSON.stringify(m.find)} がちょうど 1 回でない`);
  }
  return `${m.file}:${text.slice(0, at).split("\n").length}`;
}

function fill(x: unknown, where: string): void {
  if (Array.isArray(x)) {
    x.forEach((v, i) => fill(v, `${where}[${i}]`));
    return;
  }
  if (!x || typeof x !== "object") return;
  const o = x as Record<string, unknown>;
  const w = typeof o.id === "string" ? `${where} ${o.id}` : where;
  for (const key of Object.keys(o)) {
    if (!key.endsWith("_mark")) {
      fill(o[key], `${w}.${key}`);
      continue;
    }
    const mark = o[key] as Mark | Mark[];
    o[key.slice(0, -"_mark".length)] = Array.isArray(mark)
      ? mark.map((m) => resolveMark(m, `${w}.${key}`))
      : resolveMark(mark, `${w}.${key}`);
  }
}

function main(): number {
  const { values } = parseArgs({ options: { check: { type: "boolean", default: false } } });
  const outs: Array<[string, string, string]> = [];
  try {
    for (const f of SOURCES) {
      const path = join(DATA, f);
      const before = readFileSync(path, "utf8");
      const data = JSON.parse(before);
      fill(data, f);
      outs.push([f, before, `${JSON.stringify(data, null, 1)}\n`]);
    }
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    process.stderr.write(`赤: ${e.message}\n`);
    return 1;
  }
  const stale = outs.filter(([, before, after]) => before !== after);
  if (values.check) {
    for (const [f] of stale) process.stderr.write(`赤: requirements/data/${f} の在処が目印と合わない（node requirements/places.ts で直す）\n`);
    if (stale.length) return 1;
    process.stdout.write("緑: 在処は目印と合う\n");
    return 0;
  }
  for (const [f, , after] of stale) writeFileSync(join(DATA, f), after);
  process.stdout.write(`在処を直した file: ${stale.length}\n`);
  return 0;
}

process.exit(main());
