// 7 覧の file の目印（<欄>_mark）を、実装の在処（<欄> の file:行）に直す。在処は手で書かない。
// node places.ts --config <links.json> --root <システムの木> [--check]
//   直すのは links.json の data.lists の file（木の根からの道）。
//   --check: 書き出さずに、今の file と同じかだけを見る（違えば 1）
// 目印は { file, find }（file の中にちょうど 1 回在る文字列。file は木の根からの道）か、その配列。配列なら在処も配列にする。
import { readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

type Mark = { file: string; find: string };

class Stop extends Error {}

// 木の根の外を指す道（../ など）は読まない
function inside(root: string, f: string, where: string): string {
  const abs = resolve(root, f);
  const rel = relative(resolve(root), abs);
  if (rel === "" || rel.startsWith("..") || resolve(rel) === rel) throw new Stop(`${where}: ${f} は木の根の外を指す`);
  return abs;
}

function resolveMark(root: string, m: Mark, where: string): string {
  if (!m || typeof m.file !== "string" || typeof m.find !== "string" || m.find === "") {
    throw new Stop(`${where}: 目印は空でない file と find を持つ`);
  }
  let text: string;
  try {
    text = readFileSync(inside(root, m.file, where), "utf8");
  } catch (e) {
    if (e instanceof Stop) throw e;
    throw new Stop(`${where}: ${m.file} が無い`);
  }
  const at = text.indexOf(m.find);
  if (at === -1 || text.indexOf(m.find, at + 1) !== -1) {
    throw new Stop(`${where}: ${m.file} に ${JSON.stringify(m.find)} がちょうど 1 回でない`);
  }
  return `${m.file}:${text.slice(0, at).split("\n").length}`;
}

function fill(root: string, x: unknown, where: string): void {
  if (Array.isArray(x)) {
    x.forEach((v, i) => fill(root, v, `${where}[${i}]`));
    return;
  }
  if (!x || typeof x !== "object") return;
  const o = x as Record<string, unknown>;
  const w = typeof o.id === "string" ? `${where} ${o.id}` : where;
  for (const key of Object.keys(o)) {
    if (!key.endsWith("_mark")) {
      fill(root, o[key], `${w}.${key}`);
      continue;
    }
    const mark = o[key] as Mark | Mark[];
    if (key === "_mark") throw new Stop(`${w}._mark: 目印の欄に名が無い`);
    if (Array.isArray(mark) && mark.length === 0) throw new Stop(`${w}.${key}: 目印の配列が空`);
    o[key.slice(0, -"_mark".length)] = Array.isArray(mark)
      ? mark.map((m) => resolveMark(root, m, `${w}.${key}`))
      : resolveMark(root, mark, `${w}.${key}`);
  }
}

const USAGE = "使い方: node places.ts --config <links.json> --root <システムの木> [--check]\n";

export function main(argv: string[]): number {
  let values: { config?: string; root?: string; check?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { config: { type: "string" }, root: { type: "string" }, check: { type: "boolean", default: false } },
    }));
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n${USAGE}`);
    return 2;
  }
  if (values.config === undefined || values.root === undefined) {
    process.stderr.write(USAGE);
    return 2;
  }
  const root = values.root;
  let lists: unknown;
  try {
    lists = JSON.parse(readFileSync(values.config, "utf8"))?.data?.lists;
  } catch (e) {
    process.stderr.write(`${values.config} が読めない: ${(e as Error).message}\n`);
    return 2;
  }
  if (!Array.isArray(lists) || lists.length === 0 || !lists.every((f) => typeof f === "string")) {
    process.stderr.write(`${values.config} の data.lists が file の道の配列でない\n`);
    return 2;
  }
  const outs: Array<[string, string, string]> = [];
  try {
    for (const f of lists as string[]) {
      let before: string;
      try {
        before = readFileSync(inside(root, f, "data.lists"), "utf8");
      } catch (e) {
        if (e instanceof Stop) throw e;
        throw new Stop(`${f} が無い`);
      }
      let data: unknown;
      try {
        data = JSON.parse(before);
      } catch (e) {
        throw new Stop(`${f} が JSON として読めない: ${(e as Error).message}`);
      }
      fill(root, data, f);
      outs.push([f, before, `${JSON.stringify(data, null, 1)}\n`]);
    }
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    process.stderr.write(`赤: ${(e as Error).message}\n`);
    return 1;
  }
  const stale = outs.filter(([, before, after]) => before !== after);
  if (values.check) {
    for (const [f] of stale) process.stderr.write(`赤: ${f} の在処か書き方（字下げ 1・末尾の改行）が、目印から作ったものと違う（--check を外して流すと直る）\n`);
    if (stale.length) return 1;
    process.stdout.write("緑: 在処は目印と合う\n");
    return 0;
  }
  for (const [f, , after] of stale) writeFileSync(resolve(root, f), after);
  process.stdout.write(`在処を直した file: ${stale.length}\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
