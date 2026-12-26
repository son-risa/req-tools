import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { followMain } from "./follow.ts";
import { DataError, readRoutes, rowsOfRoutes } from "./links.ts";
import type { DriftConfig, LinksConfig } from "./types.ts";
import { STATE_ALIASES } from "./ledger.ts";
import { isMain } from "./main.ts";

// 台帳（ratchet の形の promises・tests・mutations・runners・target・unbound）が、システムの木と食い違っていないかを照らす。
// 変異は当てない。照らすもの（食い違い。1 件でもあれば 1 で終わる）:
//   (a) mutations.json の find が、file の中にちょうど 1 回在るか
//   (b) tests.json の name が、その runner の試験の一覧に完全一致で在り、回らない試験でないか
//   (c) 台帳の中の番号（TST・PRM）の指し先が在るか。引退した約束を的や試験が指していないか
//   (d) 約束の from が指す 7 覧の行の id が、7 覧に在るか
//   (e) unbound.json で外した試験・経路が在るか。target.json の synced が木の履歴に在るか
//   (f) 約束と要件詳細が 1 対 1 か: 有効な約束ごとに同じ番号の要件詳細が在り detail がそれを指し text を持たないか、
//       要件詳細ごとに有効な約束が在るか、引退した約束の番号が要件詳細に出ていないか、from（ledgerOnly を除く）が同じか、
//       約束が text_sha256 を持つなら、要件詳細の textLang の欄（既定は ja）のどれかの hash と同じか（持たない約束は照らさず、数だけ出す）
//   (g) 有効な約束ごとに、それを守る的（mutations.json の promise）が在るか、的の無い理由（no_target）を書いているか
//   (h) 有効な約束ごとに、要件の番号（from・requirement・spec のどれか、または detail）を書いているか
// 並べるもの（台帳にまだ結ばれていないもの。赤にしない）: (1) 新しい試験 (2) 約束からたどれない経路 (3) synced の後に code を変えた commit
// drift.json の links を省くと (d)・(f)・経路（(e) の経路と (2)）を見ない。code を省くと synced と (3) を見ない（PR ごとの照らしは --pr）。

type Json = Record<string, any>;

export class UsageError extends Error {}

export type Listing = { listed: Set<string>; ignored: Set<string> };

export type DriftResult = {
  drift: string[];
  /** text_sha256 を持たず、文の書き換えを照らさなかった有効な約束の数 */
  unhashed: number;
  summary: string;
  markdown: string;
};

const readJson = (file: string): any => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new DataError(`${file} が読めない（${(e as Error).message}）`);
  }
};

// 元の照らし（python）の文と同じ形で値を出す。None・list の repr を含む
const pyStr = (s: string): string => {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  const body = s
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")
    .replaceAll(q, `\\${q}`);
  return q + body + q;
};
export const py = (v: unknown): string => {
  if (v === undefined || v === null) return "None";
  if (Array.isArray(v)) return `[${v.map((x) => (typeof x === "string" ? pyStr(x) : py(x))).join(", ")}]`;
  if (typeof v === "boolean") return v ? "True" : "False";
  return String(v);
};

const sameList = (a: unknown[], b: unknown[]): boolean =>
  a.length === b.length && a.every((x, i) => JSON.stringify(x) === JSON.stringify(b[i]));

// python の str.count と同じく、重ならない出現を数える
function count(text: string, find: string): number {
  if (find === "") return [...text].length + 1;
  let n = 0;
  for (let i = text.indexOf(find); i !== -1; i = text.indexOf(find, i + find.length)) n++;
  return n;
}

// python の読み方（universal newlines）に合わせる
const readText = (path: string): string => {
  try {
    return readFileSync(path, "utf8").replace(/\r\n?/g, "\n");
  } catch (e) {
    throw new DataError(`${path} が読めない（${(e as Error).message}）`);
  }
};

function idsIn(x: unknown, out: Set<string>): Set<string> {
  if (Array.isArray(x)) {
    for (const v of x) idsIn(v, out);
  } else if (x && typeof x === "object") {
    const o = x as Json;
    if (typeof o.id === "string") out.add(o.id);
    // データモデルの表は id が表の名で、D-xxx の番号は did に在る。要件詳細の from はどちらでも指せる
    if (typeof o.did === "string") out.add(o.did);
    for (const v of Object.values(o)) idsIn(v, out);
  }
  return out;
}

function run(cmd: string[], cwd: string): { ok: boolean; stdout: string; stderr: string } {
  const r = spawnSync(cmd[0]!, cmd.slice(1), { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { ok: r.status === 0, stdout: r.stdout ?? "", stderr: (r.stderr ?? "") + (r.error ? `${r.error.message}\n` : "") };
}

function names(out: string, line: RegExp): Set<string> {
  const s = new Set<string>();
  for (const l of out.split("\n")) {
    const m = l.match(line);
    if (m && m[1] !== undefined) s.add(m[1]);
  }
  return s;
}

/** runner ごとに試験の一覧を取る。命令が落ちたか一覧が空なら UsageError（exit 2）。 */
export function listRunners(root: string, config: DriftConfig): Map<string, Listing> {
  const out = new Map<string, Listing>();
  for (const [name, r] of Object.entries(config.runners)) {
    const line = new RegExp(r.line);
    const l = run(r.list, root);
    if (!l.ok) throw new UsageError(`試験の一覧の命令（runner ${name}）が落ちた:\n${l.stderr}`);
    const listed = names(l.stdout, line);
    const i = run(r.ignored, root);
    if (!i.ok) throw new UsageError(`回らない試験の一覧の命令（runner ${name}）が落ちた:\n${i.stderr}`);
    if (!listed.size) throw new UsageError(`runner ${name} の一覧が空だった`);
    out.set(name, { listed, ignored: names(i.stdout, line) });
  }
  return out;
}

// 要件詳細の文の hash。改行を LF にそろえ、前後の空白を除いてから sha256 の 16 進で取る
export const textHash = (text: string): string =>
  createHash("sha256").update(text.replace(/\r\n?/g, "\n").trim(), "utf8").digest("hex");

const LANGS = ["ja", "en"] as const;
const textLangs = (config: Pick<DriftConfig, "textLang">): ("ja" | "en")[] => config.textLang ?? ["ja"];

/** 台帳に書く text_sha256 を、有効な約束ごとに要件詳細の textLang の先頭の欄から作る。要件詳細に無い約束・その欄を持たない約束は出さない（--hashes） */
export function textHashes(root: string, ledger: string, links: LinksConfig, config: Pick<DriftConfig, "textLang"> = {}): Record<string, string> {
  const lang = textLangs(config)[0];
  const promises: Json = readJson(join(ledger, "promises.json"));
  const rd = new Map<string, Json>();
  for (const d of readJson(join(root, links.promises.file))[links.promises.key]) rd.set(d.id, d);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(promises)) {
    if (!k.startsWith("PRM-") || v.state === "retired") continue;
    const text = rd.get(v.detail)?.[lang];
    if (typeof text === "string") out[k] = textHash(text);
  }
  return out;
}

const git = (root: string, ...args: string[]) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });

export function checkDrift(
  root: string,
  ledger: string,
  config: DriftConfig,
  links: LinksConfig | null,
  listing: Map<string, Listing>,
): DriftResult {
  const load = (n: string) => readJson(join(ledger, n));
  const only = (o: Json, prefix: string): Json => Object.fromEntries(Object.entries(o).filter(([k]) => k.startsWith(prefix)));
  const promises: Json = only(load("promises.json"), "PRM-");
  const tests: Json = only(load("tests.json"), "TST-");
  const mutations: Json[] = load("mutations.json");
  const runners = Object.keys(load("runners.json")).filter((k) => !k.startsWith("_"));

  const listed = new Map(runners.map((r) => [r, listing.get(r)?.listed] as const));
  const ignored = new Map(runners.map((r) => [r, listing.get(r)?.ignored ?? new Set<string>()] as const));
  const retired = new Set(Object.keys(promises).filter((k) => promises[k].state === "retired"));
  const testNames = new Set(Object.values(tests).map((t: Json) => t.name as string));

  const drift: string[] = [];
  const bad = (kind: string, where: string, msg: string) => drift.push(`${kind}\t${where}\t${msg}`);
  const mutWhere = (i: number, m: Json) => `的 ${i}（${Object.hasOwn(m, "promise") ? py(m.promise) : "?"}）`;

  // (a) 的の find
  mutations.forEach((m, i) => {
    const path = join(root, m.file);
    if (!existsSync(path) || !statSync(path).isFile()) {
      bad("的", mutWhere(i, m), `file が無い: ${m.file}`);
      return;
    }
    const n = count(readText(path), m.find);
    if (n !== 1) bad("的", mutWhere(i, m), `find が ${m.file} に ${n} 回（1 回でない）: ${m.find.split("\n")[0].trim()}`);
  });

  // (b) 試験の名前
  for (const [k, t] of Object.entries(tests)) {
    const r = t.runner;
    const l = listed.get(r);
    if (l === undefined) bad("試験", k, `知らない runner: ${py(r)}`);
    else if (!l.has(t.name)) bad("試験", k, `runner ${r} の一覧に無い: ${t.name}`);
    else if (ignored.get(r)!.has(t.name)) bad("試験", k, `${config.skipped} で回っていない: ${t.name}`);
  }
  // 設定にあって台帳の runners.json に無い runner は、その一覧の試験が結ばれていないと数えられないので食い違いにする
  for (const r of listing.keys()) {
    if (!runners.includes(r)) bad("試験", `runner ${r}`, "台帳の runners.json に無い（この一覧の試験は数えられない）");
  }

  // (c) 台帳の中の指し先
  for (const [k, t] of Object.entries(tests)) {
    for (const p of t.promises ?? []) {
      if (!Object.hasOwn(promises, p)) bad("指し先", k, `在らない約束を指す: ${p}`);
      else if (retired.has(p)) bad("指し先", k, `引退した約束を指す: ${p}`);
    }
  }
  mutations.forEach((m, i) => {
    const p = m.promise;
    if (typeof p !== "string" || !Object.hasOwn(promises, p)) bad("指し先", mutWhere(i, m), `在らない約束を指す: ${py(p)}`);
    else if (retired.has(p)) bad("指し先", mutWhere(i, m), `引退した約束を指す: ${p}`);
    for (const x of m.expect_red ?? []) if (!Object.hasOwn(tests, x)) bad("指し先", mutWhere(i, m), `在らない試験を待つ: ${x}`);
  });
  for (const [k, v] of Object.entries(promises)) {
    if (v.check && !testNames.has(v.check)) bad("指し先", k, `check の試験が tests.json に無い: ${v.check}`);
    for (const s of v.retirement?.successors ?? []) if (!Object.hasOwn(promises, s)) bad("指し先", k, `在らない後継を指す: ${s}`);
  }

  // (g)・(h) 有効な約束が的と要件の番号を持つか。番号の欄は系統ごとに違う（from・requirement・spec、要件詳細の形なら detail）
  const named = (v: unknown) => (Array.isArray(v) ? v.length > 0 : typeof v === "string" && v.trim() !== "");
  const guarded = new Set(mutations.map((m) => m.promise));
  for (const [k, v] of Object.entries(promises)) {
    const state = Object.hasOwn(STATE_ALIASES, v.state) ? STATE_ALIASES[v.state] : (v.state ?? "active");
    if (state !== "active") continue;
    if (!guarded.has(k) && !named(v.no_target)) bad("的", k, "的が無く、的の無い理由（no_target）も無い");
    if (!["from", "requirement", "spec", "detail"].some((f) => named(v[f]))) {
      bad("番号", k, "要件の番号（from・requirement・spec・detail のどれか）が無い");
    }
  }

  // (d) 約束の from が指す 7 覧の行。links の outside（前提など）と ledgerOnly は、ここでは見ない。links が無ければ見ない
  // 経路と、それを子に持つ 7 覧の行も links から読む
  let routes: string[] = [];
  let rowOf = new Map<string, string[]>();
  let rowsFile = "";
  if (links) {
    const sevenFiles = [...links.data.lists, ...(links.data.steps === undefined ? [] : [links.data.steps])];
    const seven = sevenFiles.map((f) => readJson(join(root, f)));
    const sevenIds = idsIn(seven, new Set());
    // 元の照らしは食い違いとして続けたが、ここでは続けても経路の行が読めずに止まるので、先に 2 で止める
    if (!sevenIds.size) throw new DataError(`7 覧（${sevenFiles.join("・")}）の id が 1 つも読めない`);
    const skipFrom = [...links.promises.outside, ...config.ledgerOnly];
    for (const [k, v] of Object.entries(promises)) {
      for (const f of v.from ?? []) {
        if (skipFrom.some((p) => f.startsWith(p))) continue;
        if (!sevenIds.has(f)) bad("7 覧", k, `from の行が 7 覧に無い: ${f}`);
      }
    }

    // 経路と、それを子に持つ 7 覧の行
    routes = readRoutes(readText(join(root, links.routes.file)), links.routes.line);
    if (!routes.length) throw new DataError(`${links.routes.file} から経路が 1 つも読めない`);
    const lists: Json = {};
    const fileOf = new Map<string, string>();
    for (const f of links.data.lists) {
      const o = readJson(join(root, f));
      Object.assign(lists, o);
      for (const k of Object.keys(o)) if (!fileOf.has(k)) fileOf.set(k, basename(f));
    }
    rowOf = rowsOfRoutes(lists, links);
    const routeList = links.lists.find((l) => l.name === links.routes.list)!;
    rowsFile = fileOf.get(routeList.items.split(/[.[]/)[0]!) ?? links.routes.list;
  }

  // (e) 外したもの・synced
  const unbound: Json = existsSync(join(ledger, "unbound.json")) ? load("unbound.json") : {};
  const skipTests: Json = unbound.tests ?? {};
  const skipRoutes: Json = unbound.routes ?? {};
  const under = (n: string, key: string) => (key.endsWith("::") ? n.startsWith(key) : n === key);
  const allListed = new Set(runners.flatMap((r) => [...(listed.get(r) ?? [])]));
  for (const key of Object.keys(skipTests)) {
    if (![...allListed].some((n) => under(n, key))) bad("外した", "unbound.json", `外した試験が runner の一覧に無い: ${key}`);
    if ([...testNames].some((n) => under(n, key))) bad("外した", "unbound.json", `外した試験が tests.json にも在る: ${key}`);
  }
  for (const key of Object.keys(skipRoutes)) {
    if (!links) bad("外した", "unbound.json", `links が無いので経路は外せない: ${key}`);
    else if (!routes.includes(key)) bad("外した", "unbound.json", `外した経路が ${links.routes.file} に無い: ${key}`);
  }

  // 綴りの違う道では (3) が黙って 0 件になるので、木に在ることを先に確かめる
  const codes = config.code === undefined ? [] : typeof config.code === "string" ? [config.code] : config.code;
  for (const c of codes) {
    if (!existsSync(join(root, c))) throw new DataError(`drift.json の code の道が ${config.name} の木に無い: ${c}`);
  }
  const codeLabel = codes.join("・");
  // 道が 1 つなら file の名前からその道を除き、複数なら木の根からの道で出す
  const shown = (f: string) => (codes.length === 1 && f.startsWith(codes[0]!) ? f.slice(codes[0]!.length) : f);
  const synced: string | undefined = load("target.json").synced?.commit;
  let commits: Array<{ sha: string; date: string; subj: string; files: string[] }> | null = null;
  if (!codes.length) {
    // code を省いたときは synced も (3) も見ない
  } else if (!synced) {
    bad("synced", "target.json", "synced.commit が無い");
  } else if (git(root, "merge-base", "--is-ancestor", synced, "HEAD").status !== 0) {
    bad("synced", "target.json", `synced の commit が ${config.name} の HEAD の履歴に無い（浅い clone なら全部の履歴を取る）: ${synced}`);
  } else {
    const log = git(root, "log", "--no-merges", "--format=%H%x09%ad%x09%s", "--date=short", `${synced}..HEAD`, "--", ...codes);
    if (log.status !== 0) throw new DataError(`git log が落ちた:\n${log.stderr}`);
    commits = log.stdout
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => {
        const [sha, date, ...rest] = l.split("\t");
        const files = git(root, "show", "--name-only", "--format=", sha!, "--", ...codes).stdout.split(/\s+/).filter(Boolean);
        return { sha: sha!, date: date!, subj: rest.join("\t"), files };
      });
  }

  // (f) 要件詳細。文の原本はシステムの側に在り、台帳は番号で引く。links が無ければ見ない（約束が自分の文と番号を持つ）
  let unhashed = 0;
  if (links) {
    const detailsFile = links.promises.file;
    const rdPrefix = `${links.promises.key}-`;
    const rd = new Map<string, Json>();
    if (!existsSync(join(root, detailsFile)) || !statSync(join(root, detailsFile)).isFile()) {
      bad("要件詳細", detailsFile, `${config.name} に要件詳細が無い`);
    } else {
      for (const d of readJson(join(root, detailsFile))[links.promises.key]) rd.set(d.id, d);
    }
    const num = (k: string) => k.slice(k.indexOf("-") + 1);
    for (const [k, v] of Object.entries(promises)) {
      const want = rdPrefix + num(k);
      if (retired.has(k)) {
        if (rd.has(want)) bad("要件詳細", k, `引退した約束の番号が ${config.name} に出ている: ${want}`);
        continue;
      }
      if (v.detail !== want) bad("要件詳細", k, `detail が ${want} でない: ${py(v.detail)}`);
      if (Object.hasOwn(v, "text")) bad("要件詳細", k, `有効な約束が text を持つ（文の原本は ${config.name} の要件詳細）`);
      if (!rd.has(want)) {
        if (rd.size) bad("要件詳細", k, `${config.name} に ${want} が無い`);
        continue;
      }
      const mine = (v.from ?? []).filter((f: string) => !config.ledgerOnly.some((p) => f.startsWith(p)));
      const theirs = rd.get(want)![links.promises.from] ?? [];
      if (!sameList(mine, theirs)) bad("要件詳細", k, `from が ${want} と違う: 台帳 ${py(mine)}・${config.name} ${py(theirs)}`);
      if (!Object.hasOwn(v, "text_sha256")) {
        unhashed++;
        continue;
      }
      const langs = textLangs(config);
      const texts = langs.map((l) => rd.get(want)![l]).filter((t): t is string => typeof t === "string");
      if (typeof v.text_sha256 !== "string" || !/^[0-9a-f]{64}$/.test(v.text_sha256)) {
        bad("文", k, `text_sha256 が sha256 の 16 進 64 字でない: ${py(v.text_sha256)}`);
      } else if (!texts.length) {
        bad("文", k, `${want} が ${langs.length > 1 ? langs.map((l) => `${l} も`).join(" ") : langs[0] + " を"}持たない`);
      } else if (!texts.some((t) => textHash(t) === v.text_sha256)) {
        bad("文", k, `${want} の ${langs.join(" か ")} が台帳の text_sha256 と違う（台帳 ${v.text_sha256.slice(0, 12)}・いま ${textHash(texts[0]).slice(0, 12)}）: ${texts[0]}`);
      }
    }
    for (const r of rd.keys()) {
      if (!Object.hasOwn(promises, `PRM-${num(r)}`)) bad("要件詳細", r, `${config.name} の ${r} に当たる約束が台帳に無い`);
    }
  }

  // (1)〜(3) 台帳にまだ結ばれていないもの
  const newTests = new Map<string, string[]>();
  for (const r of [...runners].sort()) {
    const l = listed.get(r);
    if (!l || !l.size) continue;
    newTests.set(
      r,
      [...l]
        .filter((n) => !ignored.get(r)!.has(n) && !testNames.has(n) && !Object.keys(skipTests).some((k) => under(n, k)))
        .sort(),
    );
  }
  const fromIds = new Set(Object.values(promises).filter((v: Json) => v.state !== "retired").flatMap((v: Json) => v.from ?? []));
  const newRoutes = routes
    .filter((key) => !Object.hasOwn(skipRoutes, key) && !(rowOf.get(key) ?? []).some((r) => fromIds.has(r)))
    .map((key) => ({ key, rows: rowOf.get(key) ?? [] }));
  const nTests = [...newTests.values()].reduce((a, v) => a + v.length, 0);
  // count のときは経路を並べず、結ばれていないものの合計（issue を閉じる目安）にも入れない
  const routesCounted = (config.newRoutes?.show ?? "all") === "all";
  const nTotal = nTests + (routesCounted ? newRoutes.length : 0) + (commits?.length ?? 0);

  // 上限は増やさない歯止め。超えた種類は赤、下回った種類は上限を下げる目安を出す
  const counts = { tests: nTests, routes: newRoutes.length, commits: commits?.length ?? 0 };
  const below: string[] = [];
  for (const kind of ["tests", "routes", "commits"] as const) {
    const max = config.unboundMax?.[kind];
    if (max === undefined) continue;
    if (counts[kind] > max) bad("結ばれていない", "drift.json", `unboundMax.${kind} の ${max} を超えた: ${counts[kind]}`);
    else if (counts[kind] < max) below.push(`${kind} ${counts[kind]}/${max}`);
  }
  // 上限を超えた食い違いも数に入れるため、summary はこの後で作る
  const summary0 = `# 約束 ${Object.keys(promises).length}・試験 ${Object.keys(tests).length}・的 ${mutations.length} を照らした。食い違い ${drift.length} 件`;
  const summary = below.length ? `${summary0}\n# unboundMax より少ない（drift.json の上限を下げてよい）: ${below.join("・")}` : summary0;

  const head = git(root, "rev-parse", "HEAD").stdout.trim();
  const md = [
    `<!-- unbound: ${nTotal} -->`,
    `# ${config.name} の台帳にまだ結ばれていないもの`,
    "",
    `${config.name} の \`${head.slice(0, 7)}\` に照らした。${codes.length ? `台帳の synced は \`${(synced || "?").slice(0, 7)}\`。` : ""}直し方は ${config.howto}。`,
    "",
    "| 種類 | 件数 |",
    "|---|---|",
    `| (1) 新しい試験 | ${nTests} |`,
    ...(links ? [`| (2) 約束からたどれない経路 | ${newRoutes.length}${routesCounted ? "" : "（合計に入れない）"} |`] : []),
    ...(codes.length ? [`| (3) synced の後に ${codeLabel} を変えた commit | ${commits === null ? "?（synced を読めない）" : commits.length} |`] : []),
    "",
    ...(unhashed ? [`文の hash（\`text_sha256\`）を持たない有効な約束が ${unhashed} 件ある。その約束は、要件詳細の文が書き換わっても食い違いに出ない。`, ""] : []),
    "## (1) 新しい試験",
    "",
    `runner の試験の一覧に在り、\`tests.json\` の name にも \`unbound.json\` にも無い試験（\`${config.skipped}\` は除く）。`,
    "",
  ];
  for (const [r, ns] of newTests) {
    if (!ns.length) continue;
    const groups = new Map<string, string[]>();
    for (const n of ns) {
      const at = n.lastIndexOf("::");
      const mod = at === -1 ? "" : n.slice(0, at);
      const leaf = at === -1 ? n : n.slice(at + 2);
      const g = mod || "（根）";
      groups.set(g, [...(groups.get(g) ?? []), leaf]);
    }
    md.push(`### runner \`${r}\`（${ns.length} 本）`, "", "| mod | 本数 | 試験 |", "|---|---|---|");
    for (const [mod, ts] of [...groups].sort(([a], [b]) => cmp(a, b))) {
      md.push(`| \`${mod}\` | ${ts.length} | ${ts.map((t) => `\`${t}\``).join("・")} |`);
    }
    md.push("");
  }
  if (!nTests) md.push("無し。", "");
  if (links) {
    md.push(
      "## (2) 約束からたどれない経路",
      "",
      `\`${links.routes.file}\` の経路のうち、それを子に持つ 7 覧の行（\`${rowsFile}\`）が、引退していないどの約束の from にも無いもの（\`unbound.json\` で外したものは除く）。`,
      "",
    );
    if (!routesCounted) {
      md.push(`${newRoutes.length} 件。drift.json の \`newRoutes.show\` が \`count\` なので並べない。`);
    } else if (newRoutes.length) {
      md.push("| 経路 | 7 覧の行 |", "|---|---|");
      for (const { key, rows } of newRoutes) md.push(`| \`${key}\` | ${rows.length ? rows.join("・") : "（どの行の子にも無い）"} |`);
    } else {
      md.push("無し。");
    }
  }
  if (codes.length) {
    md.push("", `## (3) synced の後に ${codeLabel} を変えた commit`, "");
    if (commits === null) {
      md.push("synced を読めないので並べていない（食い違いの側に出ている）。");
    } else if (commits.length) {
      md.push(`| commit | 日付 | 題 | 変えた ${codeLabel} |`, "|---|---|---|---|");
      for (const c of commits) {
        const files = c.files.map((x) => `\`${shown(x)}\``).join("・");
        md.push(`| \`${c.sha.slice(0, 7)}\` | ${c.date} | ${c.subj.replaceAll("|", "｜")} | ${files} |`);
      }
    } else {
      md.push("無し。");
    }
  }
  return { drift, unhashed, summary, markdown: md.join("\n") + "\n" };
}

// python の sorted と同じく code point の順に並べる
const cmp = (a: string, b: string): number => {
  const x = [...a].map((c) => c.codePointAt(0)!);
  const y = [...b].map((c) => c.codePointAt(0)!);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
};

const isStrings = (v: unknown, nonEmpty = false): boolean =>
  Array.isArray(v) && v.every((x) => typeof x === "string") && (!nonEmpty || v.length > 0);

/** drift.json の欄の型を確かめる。欠けや形の違いは DataError（exit 2）。 */
export function checkConfig(x: unknown, file: string): DriftConfig {
  const bad: string[] = [];
  const c = (x && typeof x === "object" && !Array.isArray(x) ? x : {}) as Json;
  for (const k of ["name", "skipped", "howto"]) if (typeof c[k] !== "string") bad.push(`${k}（文字列）`);
  if (c.links !== undefined && typeof c.links !== "string") bad.push("links（文字列）");
  const nonEmpty = (v: unknown) => typeof v === "string" && v !== "";
  if (c.code !== undefined && !nonEmpty(c.code) && !(Array.isArray(c.code) && c.code.length > 0 && c.code.every(nonEmpty))) {
    bad.push("code（空でない文字列か、その空でない配列）");
  }
  // links・code を省くと経路・commit は数えないので、それを縛る欄は持てない
  if (c.links === undefined && c.newRoutes !== undefined) bad.push("newRoutes は links が要る");
  const cap = c.unboundMax && typeof c.unboundMax === "object" ? (c.unboundMax as Json) : {};
  if (c.links === undefined && cap.routes !== undefined) bad.push("unboundMax.routes は links が要る");
  if (c.code === undefined && cap.commits !== undefined) bad.push("unboundMax.commits は code が要る");
  if (c.newRoutes !== undefined) {
    const nr = c.newRoutes as Json;
    if (!nr || typeof nr !== "object" || Array.isArray(nr) || !["all", "count"].includes(nr.show)) {
      bad.push("newRoutes（show が all か count の object）");
    }
  }
  if (c.unboundMax !== undefined) {
    const m = c.unboundMax as Json;
    const okNum = (v: unknown) => v === undefined || (Number.isInteger(v) && (v as number) >= 0);
    if (!m || typeof m !== "object" || Array.isArray(m) || Object.keys(m).some((k) => !["tests", "routes", "commits"].includes(k)) || !Object.values(m).every(okNum)) {
      bad.push("unboundMax（tests・routes・commits を 0 以上の整数で持つ object）");
    }
  }
  if (!isStrings(c.ledgerOnly)) bad.push("ledgerOnly（文字列の配列）");
  if (c.textLang !== undefined) {
    const t = c.textLang;
    if (!Array.isArray(t) || !t.length || !t.every((l) => (LANGS as readonly unknown[]).includes(l)) || new Set(t).size !== t.length) {
      bad.push("textLang（ja・en を重ねずに並べた、空でない配列）");
    }
  }
  const runners = c.runners;
  if (!runners || typeof runners !== "object" || Array.isArray(runners) || !Object.keys(runners).length) {
    bad.push("runners（1 つ以上の runner の object）");
  } else {
    for (const [name, r] of Object.entries(runners as Json)) {
      if (!r || typeof r !== "object") {
        bad.push(`runners.${name}（object）`);
        continue;
      }
      if (!isStrings(r.list, true)) bad.push(`runners.${name}.list（空でない文字列の配列）`);
      if (!isStrings(r.ignored, true)) bad.push(`runners.${name}.ignored（空でない文字列の配列）`);
      if (typeof r.line !== "string") bad.push(`runners.${name}.line（文字列）`);
      else {
        try {
          new RegExp(r.line);
        } catch {
          bad.push(`runners.${name}.line（正規表現）`);
        }
      }
    }
  }
  if (bad.length) throw new DataError(`${file} の欄が欠けているか形が違う: ${bad.join("・")}`);
  return c as DriftConfig;
}

const USAGE =
  "使い方: node drift.ts --config <drift.json> --root <システムの木> --ledger <台帳の dir> [--new-out <file>]\n" +
  "        node drift.ts --config <drift.json> --root <システムの木> --ledger <台帳の dir> --hashes\n" +
  "        node drift.ts --pr <比べる先の枝> --root <システムの木> [--config <木の中の道。既定は .vicara/follow.json>]\n";

export function main(argv: string[]): number {
  let values: { config?: string; root?: string; ledger?: string; "new-out"?: string; hashes?: boolean; pr?: string };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        config: { type: "string" },
        root: { type: "string" },
        ledger: { type: "string" },
        "new-out": { type: "string" },
        hashes: { type: "boolean" },
        pr: { type: "string" },
      },
    }));
  } catch {
    process.stderr.write(USAGE);
    return 2;
  }
  if (values.pr !== undefined) {
    if (!values.pr || values.root === undefined || values.ledger !== undefined || values["new-out"] !== undefined || values.hashes) {
      process.stderr.write(USAGE);
      return 2;
    }
    try {
      return followMain(resolve(values.root), values.pr, values.config ?? ".vicara/follow.json");
    } catch (e) {
      if (!(e instanceof DataError)) throw e;
      process.stderr.write(`${e.message}\n`);
      return 2;
    }
  }
  if (values.config === undefined || values.root === undefined || values.ledger === undefined) {
    process.stderr.write(USAGE);
    return 2;
  }
  let result: DriftResult;
  try {
    const config = checkConfig(readJson(values.config), values.config);
    const links = config.links === undefined ? null : (readJson(resolve(dirname(values.config), config.links)) as LinksConfig);
    const root = resolve(values.root);
    if (values.hashes) {
      if (!links) throw new DataError("--hashes は links が要る");
      process.stdout.write(JSON.stringify(textHashes(root, resolve(values.ledger), links, config), null, 1) + "\n");
      return 0;
    }
    result = checkDrift(root, resolve(values.ledger), config, links, listRunners(root, config));
  } catch (e) {
    if (!(e instanceof DataError) && !(e instanceof UsageError)) throw e;
    process.stderr.write(`${e.message}\n`);
    return 2;
  }
  const hashNote = result.unhashed ? [`# 文の hash（text_sha256）の無い約束 ${result.unhashed} 件は、文の書き換えを照らしていない`] : [];
  const out = [...result.drift, ...hashNote, result.summary].join("\n") + "\n";
  if (values["new-out"] !== undefined) {
    process.stdout.write(out);
    writeFileSync(values["new-out"], result.markdown);
  } else {
    process.stdout.write(`${out}\n${result.markdown}`);
  }
  return result.drift.length ? 1 : 0;
}

if (isMain(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
