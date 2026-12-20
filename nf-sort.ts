// Checks a system's table that sorts the items of the IPA Non-Functional Requirements Grade 2018, and builds the md to read. Exits 1 on any mismatch.
// node nf-sort.ts <system work tree> --name <name> --table <sorting table> [--data <path from the work tree>] [--out sort.md]
// The rules are "Rules of the sorting table" in rules/nonfunctional.md (in Japanese: 「振り分けの表の決まり」 in rules/nonfunctional_ja.md).
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    name: { type: "string" },
    table: { type: "string" },
    data: { type: "string", default: "site/requirements/data" },
  },
});
if (positionals.length !== 1 || values.name === undefined || values.table === undefined) {
  process.stderr.write("使い方: node nf-sort.ts <システムの作業木> --name <名> --table <振り分けの表> [--data <道>] [--out sort.md]\n");
  process.exit(2);
}
const WT = positionals[0]!;
const DATA = join(WT, values.data!);

type Item = { no: string; sort: string; name: string; body: string; why: string; links: string[] };
type Nf = { id: string; kind: string; ipa: string[] };
const items: Item[] = JSON.parse(readFileSync(values.table!, "utf8"));
const NF: Nf[] = JSON.parse(readFileSync(join(DATA, "nonfunctional.json"), "utf8")).NF;

// Row ids of the seven lists and the requirement details are collected from the id and did (data model table) in data/*.json.
const known = new Set<string>();
const walk = (o: unknown): void => {
  if (Array.isArray(o)) o.forEach(walk);
  else if (o !== null && typeof o === "object") {
    for (const [k, v] of Object.entries(o)) {
      if ((k === "id" || k === "did") && typeof v === "string") known.add(v);
      walk(v);
    }
  }
};
for (const f of readdirSync(DATA)) if (f.endsWith(".json") && f !== "nonfunctional.json") walk(JSON.parse(readFileSync(join(DATA, f), "utf8")));
// ROWS names the whole object × action × permission table (for items whose answer is the table itself, such as the number of functions).
known.add("ROWS");
const nfKind = new Map(NF.map((n) => [n.id, n.kind]));

const SORTS = ["7 覧", "水準", "一覧", "保証", "対象外"] as const;
const KIND_OF: Record<string, string> = { 水準: "level", 一覧: "list", 保証: "assurance" };
const REASONS = ["物が無い", "基盤に任せる", "製品の外", "いまは作らない", "いまは移す予定が無い"];
const IPA_NO = /^[A-F]\.[1-9][0-9]*\.[1-9][0-9]*\.[1-9][0-9]*$/;
const EXPECTED = 238;
// Forms like 2026-12-04, 2026/12/04, 2026年12月, 11 月 and 12-04. Does not match item numbers (A.1.4.1) or 「1 分」「0〜3 台」
const DATE = /[0-9]{4} ?[-/年] ?[0-9]{1,2}|[0-9]{1,2} ?月|(?<![0-9.])[0-9]{1,2}-[0-9]{2}(?![0-9])/;

const errors: string[] = [];
const fail = (m: string) => errors.push(m);
// If two NF rows share an id, the Map below overwrites the first and one of them goes unchecked
const nfSeen = new Set<string>();
for (const n of NF) {
  if (nfSeen.has(n.id)) fail(`${n.id}: 非機能要件に 2 度ある`);
  nfSeen.add(n.id);
}
const byNo = new Map<string, Item>();
for (const it of items) {
  for (const k of ["name", "body", "why"] as const)
    if (typeof it[k] !== "string") {
      fail(`項目 ${it.no}: ${k} が文字列でない`);
      it[k] = "";
    }
  if (!Array.isArray(it.links) || !it.links.every((l) => typeof l === "string")) {
    fail(`項目 ${it.no}: links が文字列の配列でない`);
    it.links = [];
  }
}
for (const it of items) {
  const w = `項目 ${it.no}`;
  if (!IPA_NO.test(it.no)) fail(`${w}: 項番の形が違う`);
  if (byNo.has(it.no)) fail(`${w}: 2 度ある`);
  byNo.set(it.no, it);
  if (!(SORTS as readonly string[]).includes(it.sort)) fail(`${w}: 振り分け ${it.sort}`);
  for (const k of ["name", "why"] as const) if (!it[k].trim()) fail(`${w}: ${k} が空`);
  // The content of level, list and assurance items is written only in the NF row (rule 2). Seven-list and out-of-scope items carry content ("-" is fine for out of scope)
  if (KIND_OF[it.sort] !== undefined) {
    if (it.body !== "") fail(`${w}: ${it.sort}の中身は空にする（値は NF に書く）`);
  } else if (!it.body.trim()) fail(`${w}: body が空`);
  for (const m of it.why.matchAll(/NF-[0-9]+/g)) if (!it.links.includes(m[0])) fail(`${w}: 理由が ${m[0]} を名指すが結びに無い`);
  if (DATE.test(it.why)) fail(`${w}: 理由に日付がある（決めた時は書かない）`);
  for (const l of it.links) {
    if (l.startsWith("NF-")) {
      if (!nfKind.has(l)) fail(`${w}: 結び ${l} が非機能要件に無い`);
    } else if (!known.has(l)) fail(`${w}: 結び ${l} が 7 覧・要件詳細に無い`);
  }
  if (it.sort === "7 覧" && !it.links.some((l) => !l.startsWith("NF-"))) fail(`${w}: 7 覧なのに 7 覧の行を結ばない`);
  const kind = KIND_OF[it.sort];
  if (kind !== undefined) {
    const first = it.links[0];
    if (first === undefined || !first.startsWith("NF-")) fail(`${w}: ${it.sort}なのに結びの最初が NF でない`);
    else if (nfKind.has(first) && nfKind.get(first) !== kind) fail(`${w}: ${it.sort}なのに ${first} の種類は ${nfKind.get(first)}`);
  }
  if (it.sort === "対象外" && !REASONS.some((r) => it.why.startsWith(r))) fail(`${w}: 対象外の理由が 4 つのどれでも始まらない`);
}
if (items.length !== EXPECTED) fail(`項目が ${items.length} 件（${EXPECTED} 件のはず）`);

// Duplicate pairs are read from 「重複（item number）」 in the reason, and checked to have the same sorting.
const pairs: [string, string][] = [];
for (const it of items) {
  for (const m of it.why.matchAll(/重複（([^）]+)）/g)) {
    for (const other of m[1]!.split(/[、,]\s*/)) {
      const o = byNo.get(other.trim());
      if (o === undefined) fail(`項目 ${it.no}: 重複の相手 ${other} が無い`);
      else {
        pairs.push([it.no, o.no]);
        if (o.sort !== it.sort) fail(`項目 ${it.no}: 重複の相手 ${o.no} と振り分けが違う（${it.sort} と ${o.sort}）`);
      }
    }
  }
}

// Every NF is linked from at least one item of the sorting table. The item numbers in an NF's ipa exist in the table.
// A table item linking an NF and that NF's ipa holding the item number agree in both directions (rule 9).
const linked = new Set(items.flatMap((it) => it.links));
for (const n of NF) {
  if (!linked.has(n.id)) fail(`${n.id}: 振り分けの表のどの項目からも結ばれない`);
  if (!Array.isArray(n.ipa)) {
    fail(`${n.id}: ipa が配列でない`);
    continue;
  }
  for (const no of n.ipa) {
    if (!byNo.has(no)) fail(`${n.id}: 項番 ${no} が表に無い`);
    else if (!byNo.get(no)!.links.includes(n.id)) fail(`${n.id}: ipa に ${no} があるが、表の ${no} は ${n.id} を結ばない`);
  }
}
const ipaOf = new Map(NF.map((n) => [n.id, new Set(Array.isArray(n.ipa) ? n.ipa : [])]));
for (const it of items)
  for (const l of it.links)
    if (ipaOf.has(l) && !ipaOf.get(l)!.has(it.no)) fail(`項目 ${it.no}: ${l} を結ぶが、${l} の ipa に ${it.no} が無い`);

if (errors.length) {
  for (const e of errors) process.stderr.write(`赤: ${e}\n`);
  process.stderr.write(`${errors.length} 件\n`);
  process.exit(1);
}

const count = (s: string) => items.filter((it) => it.sort === s).length;
const drafts = items.filter((it) => it.sort === "対象外" && /（案[。）]/.test(it.why));
const reasonCount = REASONS.map((r) => [r, items.filter((it) => it.sort === "対象外" && it.why.startsWith(r)).length] as const);
const nfCount = (k: string) => NF.filter((n) => n.kind === k).length;
const summary = [
  `項目 ${items.length}: ${SORTS.map((s) => `${s} ${count(s)}`).join("・")}`,
  `非機能要件 ${NF.length}: 水準 ${nfCount("level")}・一覧 ${nfCount("list")}・保証 ${nfCount("assurance")}`,
  `対象外の理由: ${reasonCount.map(([r, n]) => `${r} ${n}`).join("・")}`,
  `重複の照らし: ${pairs.length} 件`,
  `案の札: ${drafts.map((d) => d.no).join("・") || "無し"}`,
];
process.stdout.write(summary.map((l) => `緑: ${l}\n`).join(""));

if (values.out !== undefined) {
  const cell = (s: string) => s.replaceAll("|", "\\|");
  const bodyOf = (it: Item) =>
    KIND_OF[it.sort] === undefined ? it.body : `${it.links.filter((l) => l.startsWith("NF-")).join("・")} を見る`;
  const md = [
    `# ${values.name} の非機能の振り分け（IPA 非機能要求グレード 2018）`,
    "",
    `\`node nf-sort.ts <${values.name} の作業木> --name ${values.name} --table ${values.table} --out\` が表から作る。手で直さない。`,
    "",
    ...summary.map((l) => `- ${l}`),
    "",
    ...SORTS.flatMap((s) => [
      `## ${s}`,
      "",
      "| 項番 | 名 | 中身 | 理由 | 結び |",
      "|---|---|---|---|---|",
      ...items.filter((it) => it.sort === s).map((it) => `| ${it.no} | ${cell(it.name)} | ${cell(bodyOf(it))} | ${cell(it.why)} | ${it.links.join(" ")} |`),
      "",
    ]),
  ].join("\n");
  writeFileSync(values.out, md);
}
