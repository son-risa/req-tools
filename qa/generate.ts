// 要件 7 覧・要件詳細・約束の台帳から、問いに答えるスキル（QA の資料）を作る。
// 作ったものはシステムの repo の requirements/qa/ に置き、AMATE と Claude Code はそこをスキルとして読む。
// node qa/generate.ts --data <7 覧の folder> --out <requirements/qa> --repo <owner/name> [--ledger <.vicara/ledger>] [--check]
// 版は書かない（書くと commit ごとに中身が変わる）。source.json に元の file の sha256 を書き、版はこの folder が入った commit で決まる。
// --data の folder には config.json と lists.json が要る（lists.json を commit しないシステムは、まとめた file を --lists で渡す。, で並べると鍵を順に重ねる）。details.json・steps.json・nonfunctional.json・no_detail.json は在れば読む。
// --out の中の manual/ は人が書く場所で、触らない。ほかはすべてこの台本が書く。--check は書かずに比べ、違えば 1 を返す。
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

// ---- 文の部品 ----

/** 頁の凡例の HTML を、Markdown の平文にする。 */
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

/** file の名に使える形にする。 */
export function slug(name: string): string {
  const inner = /（([^（）]+)）\s*$/.exec(name)?.[1];
  const base = inner !== undefined && /^[\x20-\x7e]+$/.test(inner) ? inner : name;
  return base.replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "") || "_";
}

/** 文字の符号の順で比べる。localeCompare は走らせる環境の言語で順が変わるので使わない。 */
export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const byNumber = (a: string, b: string): number => {
  const na = Number(/(\d+)$/.exec(a)?.[1] ?? 0);
  const nb = Number(/(\d+)$/.exec(b)?.[1] ?? 0);
  return na - nb || cmp(a, b);
};

const list = (xs: readonly string[] | undefined): string => (xs === undefined || xs.length === 0 ? "無し" : xs.join("、"));

/** 権限のマスの見出し。relations の誰は「誰（関係）」、そうでない誰は「誰」。 */
export function cellNames(config: Config): string[] {
  const names: string[] = [];
  for (const actor of config.actors) {
    if (actor.relations) for (const r of config.relations) names.push(`${actor.label}（${r.title ?? r.k}）`);
    else names.push(actor.label);
  }
  if (names.length !== cellLayout(config).count) throw new Error("権限の列の数が cellLayout と合わない");
  return names;
}

export function cellsText(names: string[], cells: readonly string[] | undefined): string {
  if (cells === undefined) return "";
  if (cells.length !== names.length) throw new Error(`権限のマスが ${cells.length} 個で、列は ${names.length} 個`);
  return cells.map((c, i) => `${names[i]} ${c}`).join("／");
}

// ---- 結び ----

type Index = {
  /** 行の id → 結ぶ約束（有効なものだけ） */
  promisesOf: Map<string, string[]>;
  /** 行の id → 要件詳細 */
  detailsOf: Map<string, string[]>;
  detailText: Map<string, string>;
  promiseDetail: Map<string, string>;
  retired: number;
  active: number;
};

const ACTIVE = new Set(["active", "current"]);
const RETIRED = new Set(["retired"]);

/** 権限の印の意味（types.ts の Cell）。CORE_MARKS は使っていなくても凡例に出す。 */
export const MARKS: Record<string, string> = {
  可: "できる",
  条件つき: "条件を満たせばできる（条件は入口の行）",
  断: "できない（入口はあるが断る）",
  口無し: "できない（この誰には入口の道が無い）",
  該当しない: "この誰には当てはまらない",
  未確認: "まだ確かめていない。「できない」ではない",
  入口で違う: "入口ごとに値が違う。入口の行を読む",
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
    detailText.set(d.id, d.ja ?? d.en ?? "");
    for (const row of d.from ?? []) push(detailsOf, row, d.id);
  }
  let retired = 0;
  let active = 0;
  for (const [id, p] of Object.entries(input.promises ?? {}).sort(([a], [b]) => byNumber(a, b))) {
    if (id.startsWith("_")) continue;
    if (!ACTIVE.has(p.state) && !RETIRED.has(p.state)) throw new Error(`${id} の state ${p.state} を知らない（active・current・retired のどれか）`);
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
  if (ps.length === 0) return "- 約束: なし";
  return `- 約束: ${ps.map((p) => (ix.promiseDetail.has(p) ? `${p}（${ix.promiseDetail.get(p)}）` : p)).join("、")}`;
}

function detailLines(ix: Index, row: string): string[] {
  return (ix.detailsOf.get(row) ?? []).map((d) => `- 要件詳細 ${d}: ${ix.detailText.get(d) ?? ""}`);
}

// ---- 覧ごとの file ----

type Files = Map<string, string>;

/** file を 1 つ入れる。大小文字だけが違う道も同じ file とみなし、重なれば止める（macOS では同じ file になる）。 */
export function put(files: Files, path: string, text: string): void {
  const low = path.toLowerCase();
  for (const have of files.keys()) {
    if (have.toLowerCase() === low) throw new Error(`file の道が重なる: ${have} と ${path}（名を file 名に直すと同じになる）`);
  }
  files.set(path, text);
}

function opsFiles(input: Input, lists: SevenLists, ix: Index, files: Files): Map<string, string> {
  const { config } = input;
  const names = cellNames(config);
  const groups = new Map<string, Operation[]>();
  for (const row of lists.ROWS) groups.set(row.obj, [...(groups.get(row.obj) ?? []), row]);
  const fileOf = new Map<string, string>();
  const used = new Set<string>();
  for (const obj of groups.keys()) {
    let name = slug(obj);
    for (let n = 2; used.has(name); n++) name = `${slug(obj)}_${n}`;
    used.add(name);
    fileOf.set(obj, `permissions/${name}.md`);
  }
  const detailKeys = config.detail;
  for (const [obj, rows] of groups) {
    const out = [`# 物×処理×権限: ${obj}`, ""];
    for (const row of rows) {
      out.push(`## ${row.id} ${obj} × ${row.verb || row.type}`);
      out.push(`- 型: ${row.type}。処理: ${row.verb || "（無し）"}。元の名: ${row.orig || "（無し）"}。経由: ${row.via || "（無し）"}${row.mid ? `。中間: ${row.mid}` : ""}`);
      const state = row.label ?? row.status;
      if (state) out.push(`- 状態: ${state}`);
      if (row.cells !== undefined) out.push(`- 権限: ${cellsText(names, row.cells)}`);
      else out.push(`- 権限: 行なし（${row.label === undefined ? config.labels.closedMissing ?? "" : marksOf(config)[row.label]?.closed ?? config.labels.closedInternal ?? row.label}）`);
      if (row.deny) out.push(`- 断るときの見え方: ${row.deny}`);
      const scr = lists.OPSCR?.[row.id] ?? [];
      if (scr.length > 0) out.push(`- 画面: ${scr.map((s) => `${s}（${lists.SCN?.[s] ?? ""}）`).join("、")}`);
      const ext = lists.OPEXT?.[row.id] ?? [];
      if (ext.length > 0) out.push(`- 外部システム: ${ext.map((x) => `${x}（${lists.XN?.[x] ?? ""}）`).join("、")}`);
      const dm = lists.OPDM?.[row.id] ?? [];
      if (dm.length > 0) out.push(`- 記録する表: ${dm.map(([d, t, sure]) => `${d} ${t}（${sure ? "確か" : "見込み"}）`).join("、")}`);
      if (row.note) out.push(`- 注: ${row.note}`);
      out.push(promiseLine(ix, row.id), ...detailLines(ix, row.id));
      row.children.forEach((e: Entry, i) => {
        out.push(`- 入口 ${i + 1}: ${e.kind} \`${e.name}\``);
        const same = e.cells !== undefined && row.cells !== undefined && e.cells.join() === row.cells.join();
        if (e.cells !== undefined && !same) out.push(`  - 権限: ${cellsText(names, e.cells)}`);
        if (e.deny && (e.deny !== row.deny || !same)) out.push(`  - 断るときの見え方: ${e.deny}`);
        for (const d of detailKeys) {
          const v = e[d.k];
          if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) continue;
          const text = Array.isArray(v) ? v.join("、") : typeof v === "boolean" ? (d.yesNo ? d.yesNo[v ? 0 : 1] : String(v)) : String(v);
          out.push(`  - ${d.label}: ${d.code ? `\`${text}\`` : text}`);
        }
        const gates = lists.GATE?.[`${row.id}#${i + 1}`] ?? [];
        if (gates.length > 0) out.push(`  - 効く設定: ${gates.map((g) => `${g}（${lists.GN?.[g]?.n ?? ""}）`).join("、")}`);
      });
      out.push("");
    }
    put(files, fileOf.get(obj)!, out.join("\n"));
  }
  return fileOf;
}

function screenFiles(lists: SevenLists, ix: Index, files: Files): Map<string, string> {
  const groups = new Map<string, typeof lists.SCREENS>();
  for (const s of lists.SCREENS) groups.set(s.surface, [...(groups.get(s.surface) ?? []), s]);
  const fileOf = new Map<string, string>();
  for (const [surface, screens] of groups) {
    const path = `screens/${slug(surface.replace(/[（）]/g, "_"))}.md`;
    fileOf.set(surface, path);
    const out = [`# 画面: ${surface}`, ""];
    for (const s of screens) {
      out.push(`## ${s.id} ${s.name}`);
      out.push(`- 種類: ${s.kind}。親: ${s.parent ? `${s.parent}（${lists.SCN?.[s.parent] ?? ""}）` : "無し（根）"}`);
      if (s.reach) out.push(`- 開き方: ${s.reach}`);
      if (s.show_when?.length) out.push(`- 出るとき: ${s.show_when.join("、")}`);
      if (s.opens?.length) out.push(`- 開く画面: ${s.opens.map((o) => `${o}（${lists.SCN?.[o] ?? ""}）`).join("、")}`);
      if (s.ops?.length) out.push(`- できる操作: ${s.ops.map((o) => `${o}（${lists.OPN?.[o] ?? ""}）`).join("、")}`);
      if (s.dest) out.push(`- 行き先: ${s.dest.t} ${s.dest.what}${s.dest.at ? `（${s.dest.at}）` : ""}`);
      if (s.direct) out.push(`- 直に開く: ${s.direct}`);
      if (s.file) out.push(`- 根拠: \`${s.file}\``);
      out.push(promiseLine(ix, s.id), ...detailLines(ix, s.id), "");
    }
    put(files, path, out.join("\n"));
  }
  return fileOf;
}

/** 設定の file。名の頭（env: など）で分け、60 を超える頭は頭文字でさらに分ける。 */
export function settingFile(name: string, counts: Map<string, number>): string {
  const head = name.includes(":") ? name.slice(0, name.indexOf(":")) : "other";
  if ((counts.get(head) ?? 0) <= 60) return `settings/${slug(head)}.md`;
  const first = name.slice(head.length + 1).trim().charAt(0).toUpperCase() || "_";
  return `settings/${slug(head)}-${slug(first)}.md`;
}

function settingFiles(lists: SevenLists, ix: Index, files: Files): Map<string, string> {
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
    const out = [`## ${s.id} ${s.name}`];
    out.push(`- 置き場: ${s.place}。範囲: ${s.scope}。変えられる人: ${s.who}。変え方: ${s.entry}。種類: ${s.kind}`);
    if (s.default) out.push(`- 既定: ${s.default}`);
    if (s.effect) out.push(`- 効き方: ${s.effect}`);
    if (sc) out.push(`- 効き先: ${sc.c}（${sc.s}）${sc.w ? `。${sc.w}` : ""}`);
    if (gn) out.push(`- 入口への効き: ${gn.w ?? ""}${gn.b ? `。前→後: ${gn.b}` : ""}${gn.e ? `。根拠: \`${gn.e}\`` : ""}`);
    if (narrows.length > 0) out.push(`- 絞る入口: ${narrows.join("、")}`);
    if (s.parent) out.push(`- 親: ${s.parent}`);
    if (s.reader) out.push(`- 読む所: \`${s.reader}\``);
    out.push(promiseLine(ix, s.id), ...detailLines(ix, s.id), "");
    groups.set(path, [...(groups.get(path) ?? []), out.join("\n")]);
  }
  for (const [path, parts] of groups) put(files, path, [`# 設定: ${path.slice("settings/".length, -3)}`, "", ...parts].join("\n"));
  return fileOf;
}

function externalFiles(lists: SevenLists, ix: Index, files: Files, system: string): Map<string, string> {
  const fileOf = new Map<string, string>();
  for (const x of lists.XS) {
    const path = `external/${slug(x.id)}.md`;
    fileOf.set(x.id, path);
    const out = [`# 外部システム: ${x.id} ${x.name}`, ""];
    out.push(`- 種類: ${x.kind}。向き: ${x.dir}`);
    out.push(`- 使い道: ${list(x.uses)}`);
    out.push(`- 認証: ${list(x.auth)}。呼ぶのは: ${list(x.who)}`);
    out.push(`- 設定: ${list(x.settings)}`);
    out.push(`- 呼ぶ操作: ${(x.parents ?? []).length ? (x.parents ?? []).map((p) => `${p}（${lists.OPN?.[p] ?? ""}）`).join("、") : "無し"}`);
    if (x.fail) out.push(`- 落ちたとき: ${x.fail.look}。${x.fail.what}`);
    for (const e of x.exits ?? []) out.push(`- 出口: ${e.entry}（\`${e.at}\`）`);
    for (const e of x.outside ?? []) out.push(`- 一覧の外: ${e.entry}。${e.why}（\`${e.at}\`）`);
    if (x.note) out.push(`- 注: ${x.note}`);
    out.push(promiseLine(ix, x.id), ...detailLines(ix, x.id), "");
    const ops = lists.XOR.filter((o) => o.system === x.id);
    if (ops.length > 0) {
      out.push("## 外部の物×処理", "");
      for (const o of ops) {
        out.push(`### ${o.id} ${o.object} × ${o.verb}`);
        out.push(`- 呼ぶ所: \`${o.tool}\``);
        out.push(`- ${system} の関門: ${o.gate}`);
        out.push(`- 外部の関門: ${o.external_gate}`);
        out.push(`- 結果の行き先: ${o.destination}`);
        out.push(`- 引き起こす操作: ${list(o.a_ops)}。確かさ: ${o.certainty}`);
        if (o.note) out.push(`- 注: ${o.note}`);
        out.push(promiseLine(ix, o.id), ...detailLines(ix, o.id), "");
      }
    }
    put(files, path, out.join("\n"));
  }
  return fileOf;
}

function tableFiles(lists: SevenLists, ix: Index, files: Files): Map<string, string> {
  const fileOf = new Map<string, string>();
  for (const t of lists.DMR) {
    const path = `data/${slug(t.id)}.md`;
    fileOf.set(t.id, path);
    const use = lists.DMOP?.[t.id];
    const out = [`# データモデル: ${t.did} ${t.id}`, ""];
    out.push(`- 種類: ${t.kind}。欄の数: ${t.ncol}。主キー: ${list(t.pk)}`);
    if (t.ms?.length) out.push(`- 単位の注: ${t.ms.join("、")}`);
    for (const r of t.rels ?? []) out.push(`- つながり: ${r.sym} ${r.to}（${r.via}）${r.why ? `。${r.why}` : ""}${r.at ? `（\`${r.at}\`）` : ""}`);
    for (const s of t.skip ?? []) out.push(`- 結ばない欄: ${s}`);
    for (const s of t.src ?? []) out.push(`- 形: \`${s}\``);
    for (const s of t.gap ?? []) out.push(`- 食い違い: ${s}`);
    if (use) {
      if (use.o.length) out.push(`- 読み書きする操作（確か）: ${use.o.map((o) => `${o}（${lists.OPN?.[o] ?? ""}）`).join("、")}`);
      if (use.m.length) out.push(`- 読み書きする操作（見込み）: ${use.m.map((o) => `${o}（${lists.OPN?.[o] ?? ""}）`).join("、")}`);
      if (use.x) out.push(`- 横断の表（多くの操作が通る）${use.u ? `: ${use.u}` : ""}`);
    }
    out.push(promiseLine(ix, t.did), ...detailLines(ix, t.did), "");
    put(files, path, out.join("\n"));
  }
  return fileOf;
}

function stepsFile(goals: Goal[], files: Files): void {
  if (goals.length === 0) return;
  const out = ["# 手順（〜できるようにするには、誰が何を順にするか）", ""];
  for (const g of goals) {
    out.push(`## ${g.id} ${g.goal ?? ""}`);
    if (g.checked) out.push(`- 確かめ: ${g.checked}`);
    if (g.source) out.push(`- 出所: ${g.source}`);
    if (g.needs?.length) out.push(`- 先に要るもの: ${g.needs.join("、")}`);
    for (const s of g.steps) {
      const refs = (["ops", "screens", "settings", "ext", "xops", "dm"] as const).flatMap((k) => s[k] ?? []);
      out.push(`- ${s.id}（${s.stage}・${s.who}${s.provider ? `・${s.provider}` : ""}）: ${s.does ?? ""}${refs.length ? `（${refs.join("、")}）` : ""}`);
    }
    out.push("");
  }
  put(files, "steps.md", out.join("\n"));
}

function requirementFiles(input: Input, ix: Index, files: Files): void {
  const details = input.details ?? [];
  if (details.length > 0) {
    const out = ["# 要件詳細（試験で赤にできる決まり）", ""];
    const promisesOfDetail = new Map<string, string[]>();
    for (const [p, d] of ix.promiseDetail) promisesOfDetail.set(d, [...(promisesOfDetail.get(d) ?? []), p]);
    for (const d of details) {
      out.push(`## ${d.id}`);
      out.push(`- 文: ${d.ja ?? d.en ?? ""}`);
      out.push(`- 元の行: ${list(d.from)}`);
      out.push(`- 約束: ${list(promisesOfDetail.get(d.id))}`, "");
    }
    put(files, "details.md", out.join("\n"));
  }
  const nf = input.nonfunctional ?? [];
  if (nf.length > 0) {
    const out = ["# 非機能要件", ""];
    for (const n of nf) {
      out.push(`## ${n.id}${n.kind ? `（${n.kind}）` : ""}`);
      out.push(`- 文: ${n.ja ?? n.en ?? ""}`);
      out.push(promiseLine(ix, n.id), "");
    }
    put(files, "nonfunctional.md", out.join("\n"));
  }
  const nd = input.noDetail ?? [];
  if (nd.length > 0) {
    const out = ["# 要件詳細を置かない行と理由", ""];
    for (const n of nd) out.push(`- ${n.id}: ${n.ja ?? n.en ?? ""}`);
    put(files, "no-detail.md", `${out.join("\n")}\n`);
  }
}

function legendFile(input: Input, files: Files): void {
  const { config } = input;
  const out = [`# 凡例（${config.system} の 7 覧の頁の凡例の写し）`, ""];
  out.push("## 権限の列", "");
  for (const a of config.actors) out.push(`- **${a.label}**${a.relations ? "（物との関係で列を分ける）" : ""}: ${plain(a.legend)}`);
  out.push("", "## 物との関係", "");
  for (const r of config.relations) out.push(`- **${r.title ?? r.k}**（${r.k}）: ${r.name}`);
  out.push("", "## 権限の印", "");
  const used = new Set<string>();
  for (const r of input.lists.ROWS) for (const c of [...(r.cells ?? []), ...r.children.flatMap((e) => e.cells ?? [])]) used.add(c);
  for (const [mark, meaning] of Object.entries(MARKS)) if (used.has(mark) || CORE_MARKS.has(mark)) out.push(`- ${mark}: ${meaning}`);
  for (const mark of [...used].filter((m) => !Object.hasOwn(MARKS, m)).sort()) out.push(`- ${mark}: （意味を書いていない印。「確かめていません」と答える）`);
  out.push("- 権限: 行なし: 権限の表にその操作の行が無い（どの列のマスも無い）。内部のきっかけで動く、運用の道具で打つだけ、など。括弧の文と注が理由");
  out.push("", "## 入口の欄", "");
  for (const d of config.detail) out.push(`- **${d.label}**`);
  out.push("", "## 画面の語", "");
  for (const [k, v] of Object.entries(config.screens.gloss)) out.push(`- **${k}**: ${plain(v)}`);
  for (const [k, v] of Object.entries(config.text)) {
    const t = plain(v);
    if (t) out.push("", `## ${k}`, "", t);
  }
  out.push(
    "",
    "## 約束",
    "",
    "行の「元の行」や「要件詳細」に、7 覧の外の番号（たとえば P- で始まる番号）が出ることがある。それはシステムの repo の別の文書の番号で、この folder には無い。",
    "",
    "行の「約束」は、その行を元にした約束の台帳の約束（有効なものだけ）。括弧は約束が守る要件詳細の番号。約束は試験で守られる。変異試験で確かめたかどうかは、この folder には書いていない。「なし」は約束が無い行。1 つの行に、別々の振る舞いを守る約束が何本も付くことがある。",
  );
  put(files, "legend.md", `${out.join("\n")}\n`);
}

function indexFile(input: Input, lists: SevenLists, ix: Index, maps: Record<string, Map<string, string>>, files: Files): void {
  const { config } = input;
  const has = (p: string): boolean => files.has(p);
  const out = [`# ${config.system} の索引`, ""];
  out.push(
    `この file と、ここから指す道は、どれもこの folder からの相対の道。答え方の決めは SKILL.md と answering.md にある。`,
    "",
    "## どの問いで、どの file を読むか",
    "",
    `- \`permissions/<物>.md\`（操作 ${lists.ROWS.length} 行）: 物×処理×権限。「誰がこの操作をできるか」。下の「物の索引」で物を引く。権限の列は ${cellNames(config).join("・")}。`,
    `- \`screens/<面>.md\`（${lists.SCREENS.length} 行）: 画面とメニュー。「どこから操作するか」。`,
    `- \`settings/<名の頭>.md\`（${lists.ST.length} 行）: 設定。「この設定は何か」「既定値」「どの入口に効くか」。下の「設定の索引」で名を引く。`,
    `- \`external/<id>.md\`（外部システム ${lists.XS.length}・外部の物×処理 ${lists.XOR.length}）: 「どの外部とつながるか」「外部で何をするか」「落ちたときどうなるか」。`,
    `- \`data/<表>.md\`（${lists.DMR.length} 表）: 「どこに記録されるか」「どの操作がこの表を読み書きするか」。`,
  );
  if (has("steps.md")) out.push("- `steps.md`: 「〜できるようにするには、誰が何を順にするか」。書いてある目的の手順だけを答える。");
  if (has("details.md")) out.push("- `details.md`: 試験で赤にできる決まりと、それを守る約束。「この振る舞いは保証されているか」。");
  if (has("nonfunctional.md")) out.push("- `nonfunctional.md`: 非機能要件（動かす時間・速さ・守りなど）。");
  if (has("no-detail.md")) out.push("- `no-detail.md`: 要件詳細を置かないと決めた行と理由。");
  out.push("- `legend.md`: 印や欄の意味に迷ったときだけ読む。");
  for (const h of input.hand ?? []) out.push(`- \`${HAND}/${h}\`: 人が書いた文。`);
  out.push("", "## 物の索引", "", "索引で引けない語（別の言い方・道の名・設定の値など）は、この folder の file 全体を文字で探してよい。", "", "| 物 | file | 操作 | 入口 |", "|---|---|---|---|");
  const objs = new Map<string, { ops: string[]; entries: string[] }>();
  for (const r of lists.ROWS) {
    const o = objs.get(r.obj) ?? { ops: [], entries: [] };
    o.ops.push(`${r.id} ${r.verb || r.type}`);
    for (const e of r.children) o.entries.push(e.name.replaceAll("|", "\\|"));
    objs.set(r.obj, o);
  }
  for (const [obj, o] of objs) out.push(`| ${obj} | \`${maps.ops!.get(obj)}\` | ${o.ops.join("、")} | ${o.entries.map((e) => `\`${e}\``).join("、")} |`);
  out.push("", "## 画面の索引", "", "| 面 | file |", "|---|---|");
  for (const [surface, path] of maps.screens!) out.push(`| ${surface} | \`${path}\` |`);
  out.push("", "## 設定の索引", "", "| 設定 | 名 | file |", "|---|---|---|");
  for (const s of lists.ST) out.push(`| ${s.id} | ${s.name} | \`${maps.settings!.get(s.id)}\` |`);
  out.push("", "## 外部システムの索引", "", "| id | 名 | file |", "|---|---|---|");
  for (const x of lists.XS) out.push(`| ${x.id} | ${x.name} | \`${maps.external!.get(x.id)}\` |`);
  out.push("", "## データモデルの索引", "", "| id | 表 | file |", "|---|---|---|");
  for (const t of lists.DMR) out.push(`| ${t.did} | ${t.id} | \`${maps.tables!.get(t.id)}\` |`);
  out.push("", "## 元", "", `- repo: ${input.source.repo}（版は、この folder が入った commit）`, `- 7 覧の folder: ${input.source.data}`, `- 約束: 有効 ${ix.active}（引退 ${ix.retired}、計 ${ix.active + ix.retired}）`, "- 詳しくは `source.json`。");
  put(files, "index.md", `${out.join("\n")}\n`);
}

/**
 * スキルの名を repo の名から作る。システムの名（config.system）は repo の間で重なりうる（amate と amate-apple はどちらも「amate」）。
 * スキルの名に使える小文字・数字・1 つずつの「-」だけにし、64 字に収める。英数字が残らなければ止める。
 */
export function skillName(repo: string): string {
  const base = (repo.split("/").pop() as string)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (base === "") throw new Error(`repo の名 ${repo} から、スキルの名に使える文字（英小文字・数字）が残らない`);
  return `spec-qa-${base}`.slice(0, 64).replace(/-+$/, "");
}

function skillFile(input: Input, files: Files): void {
  const { config } = input;
  const name = skillName(input.source.repo);
  const template = readFileSync(SKILL_TEMPLATE, "utf8");
  const own = input.handRules?.trim() ? input.handRules.trim() : "（このシステムだけの決めは無い）";
  const hand = (input.hand ?? []).length ? (input.hand ?? []).map((h) => `- \`${HAND}/${h}\``).join("\n") : "（無い）";
  const text = template
    .replaceAll("{{name}}", name)
    .replaceAll("{{system}}", config.system)
    .replaceAll("{{repo}}", input.source.repo)
    .replaceAll("{{own_rules}}", own)
    .replaceAll("{{hand}}", hand);
  put(files, "SKILL.md", text);
  put(files, "answering.md", readFileSync(RULES, "utf8").replaceAll("{{system}}", config.system));
}

// ---- 全体 ----

export function generate(input: Input): Files {
  const lists = complete(input.lists, input.config);
  const ix = indexLinks(input);
  const files: Files = new Map();
  const maps = {
    ops: opsFiles(input, lists, ix, files),
    screens: screenFiles(lists, ix, files),
    settings: settingFiles(lists, ix, files),
    external: externalFiles(lists, ix, files, input.config.system),
    tables: tableFiles(lists, ix, files),
  };
  stepsFile(input.goals ?? lists.TJ ?? [], files);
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
    // 道具の側が変わったときに、システムの CI が赤になった理由を辿れるように、道具の file の sha256 も書く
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

/** file が無ければ undefined。在るのに鍵が配列でなければ止める（形の違いを黙って読み飛ばさない）。 */
export function arrayIn<T>(path: string, key: string): T[] | undefined {
  const raw = readJson<Record<string, unknown>>(path);
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw[key])) throw new Error(`${path} に配列の ${key} が無い`);
  return raw[key] as T[];
}

export function loadInput(args: { data: string; ledger?: string; out: string; repo: string; root?: string; lists?: string[] }): Input {
  // The QA names became English on 2026-12-16. A hand-written folder left under its old name would be dropped silently, so stop.
  for (const old of [join(args.out, "手書き"), join(args.out, HAND, "決め.md")]) {
    if (existsSync(old)) throw new Error(`hand-written file under its old name: ${old} (git mv it to manual/rules.md as README says)`);
  }
  const config = readJson<Config>(join(args.data, "config.json"));
  if (config === undefined) throw new Error(`${args.data} に config.json が要る`);
  const parts = args.lists ?? [join(args.data, "lists.json")];
  if (parts.length === 0) throw new Error("--lists に file が 1 つも無い");
  const merged: Record<string, unknown> = {};
  for (const part of parts) {
    const one = readJson<Record<string, unknown>>(part);
    if (one === undefined) throw new Error(`${part} が無い`);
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
    if (Object.hasOwn(inputs, key)) throw new Error(`source.json の inputs の鍵が重なる: ${key}`);
    inputs[key] = createHash("sha256").update(readFileSync(path)).digest("hex");
  };
  for (const f of ["config.json", "details.json", "steps.json", "nonfunctional.json", "no_detail.json"]) hashOf(join(args.data, f));
  // 木の外の file（CI の一時置き場など）は道でなく --lists の何番目かで書く。手元と CI で同じ中身にするため
  parts.forEach((part, i) => hashOf(part, outsideTree(part) ? `（木の外）lists[${i}]` : rel(part)));
  if (args.ledger !== undefined) hashOf(join(args.ledger, "promises.json"));
  for (const f of hand) hashOf(join(handDir, f));
  const promises = args.ledger === undefined ? undefined : readJson<Record<string, LedgerPromise>>(join(args.ledger, "promises.json"));
  if (args.ledger !== undefined && promises === undefined) throw new Error(`${args.ledger} に promises.json が無い`);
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

/** out の中の、manual/ を除く file を相対の道で並べる。 */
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

/** 書く。check なら書かずに違いを返す。 */
export function sync(out: string, files: Files, check: boolean): string[] {
  const diffs: string[] = [];
  const have = new Set(ownedFiles(out));
  for (const [rel, text] of files) {
    const path = join(out, rel);
    const old = existsSync(path) ? readFileSync(path, "utf8") : undefined;
    if (old !== text) diffs.push(old === undefined ? `無い: ${rel}` : `違う: ${rel}`);
    if (!check && old !== text) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    have.delete(rel);
  }
  for (const rel of have) {
    diffs.push(`余分: ${rel}`);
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
      "usage: node qa/generate.ts --data <7 覧の folder> --out <requirements/qa> --repo <owner/name> [--ledger <.vicara/ledger>] [--root <システムの木>] [--lists <まとめた 7 覧の file,...>] [--check]\n",
    );
    return 2;
  }
  const input = loadInput({ data: values.data, ledger: values.ledger, out: values.out, repo: values.repo, root: values.root, lists: values.lists?.split(",").filter(Boolean) });
  const files = generate(input);
  const diffs = sync(values.out, files, values.check);
  for (const d of diffs) process.stdout.write(`${d}\n`);
  process.stdout.write(`# ${files.size} file。違い ${diffs.length} 件${values.check ? "（書いていない）" : ""}\n`);
  return values.check && diffs.length > 0 ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
