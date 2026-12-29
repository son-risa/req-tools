import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { LinkList, LinksConfig, OpsSource } from "./types.ts";
import { isMain } from "./main.ts";

type Json = Record<string, unknown>;
type Picked = { value: unknown; where: string };

export type LinksInput = {
  lists: Json;
  promises: Array<{ id: string; from: string[] }>;
  nonfunctional: Array<{ id: string; links?: string[]; verify?: Array<{ how: string }> }>;
  routes: string[];
  settled: Array<{ id: string; reason: string }>;
  upstream?: { source: string; routes: Array<{ method: string; path: string; promises: string[] }> };
};

export type ListCoverage = {
  name: string;
  total: number;
  direct: number;
  viaOps: number;
  viaNf: number;
  settled: number;
  /** Only with config.upstream: rows of the route list covered by the other system's promises */
  viaUpstream?: number;
  without: string[];
};

export type LinksReport = {
  promises: number;
  routes: number;
  nonfunctional: number;
  holes: {
    rows: ListCoverage[];
    routesWithoutRow: string[];
    routesWithoutPromise: Array<{ route: string; rows: string[] }>;
    nfWithoutVerify: string[];
    nfManualOnly: string[];
  };
  settled: Array<{ list: string; id: string; reason: string }>;
  /** Only with config.upstream: what the other system's promises cover. These are not holes */
  upstream?: { source: string; rows: string[]; routes: string[] };
};

export class DataError extends Error {}

const idOf = (v: unknown): string | undefined =>
  v && typeof v === "object" && typeof (v as Json).id === "string" ? ((v as Json).id as string) : undefined;

export function pick(root: unknown, path: string): Picked[] {
  let cur: Picked[] = [{ value: root, where: idOf(root) ?? "" }];
  for (const seg of path.split(".")) {
    const open = seg.endsWith("[]");
    const key = open ? seg.slice(0, -2) : seg;
    if (key !== "") {
      cur = cur.flatMap(({ value, where }) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return [];
        const o = value as Json;
        if (key === "*") return Object.entries(o).map(([k, v]) => ({ value: v, where: k }));
        return o[key] === undefined || o[key] === null ? [] : [{ value: o[key], where }];
      });
    }
    if (open) {
      cur = cur.flatMap(({ value, where }) =>
        Array.isArray(value) ? value.map((v) => ({ value: v, where: idOf(v) ?? where })) : [],
      );
    }
  }
  return cur;
}

const strings = (picked: Picked[]): string[] =>
  picked.flatMap(({ value }) => [value].flat()).filter((v): v is string => typeof v === "string");

const opOf = (id: string): string => id.split("#")[0]!;

function opsOf(lists: Json, item: unknown, id: string, source: OpsSource): string[] {
  if ("field" in source && !("map" in source)) return strings(pick(item, source.field));
  if ("map" in source) {
    const entry = (lists[source.map] as Json | undefined)?.[id];
    return source.field === undefined ? strings([{ value: entry, where: id }]) : strings(pick(entry, source.field));
  }
  return Object.entries((lists[source.inverse] ?? {}) as Record<string, unknown>)
    .filter(([, v]) => Array.isArray(v) && v.includes(id))
    .map(([k]) => k);
}

const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

const unread = (what: string, path: string): DataError =>
  new DataError(`設定の${what} ${path} が台帳から 1 件も読めない`);

function checkSources(lists: Json, list: LinkList, items: Array<{ id: string; item: unknown }>): void {
  const reads = (field: string, of: (i: { id: string; item: unknown }) => unknown): boolean =>
    items.some((i) => pick(of(i), field).length > 0);
  for (const source of list.ops) {
    if ("map" in source) {
      const map = lists[source.map];
      if (!isObject(map) || !items.some((i) => map[i.id] !== undefined)) {
        throw unread(`${list.name}の操作の欄`, source.map);
      }
      if (source.field !== undefined && !reads(source.field, (i) => map[i.id])) {
        throw unread(`${list.name}の操作の欄`, `${source.map}.*.${source.field}`);
      }
    } else if ("inverse" in source) {
      const inverse = lists[source.inverse];
      const ids = new Set(items.map((i) => i.id));
      if (!isObject(inverse) || !Object.values(inverse).some((v) => Array.isArray(v) && v.some((x) => ids.has(x)))) {
        throw unread(`${list.name}の操作の欄`, source.inverse);
      }
    } else if (!reads(source.field, (i) => i.item)) {
      throw unread(`${list.name}の操作の欄`, source.field);
    }
  }
  if (list.alias !== undefined && !reads(list.alias, (i) => i.item)) throw unread(`${list.name}の alias`, list.alias);
}

function itemsOf(lists: Json, list: LinkList): Array<{ id: string; item: unknown }> {
  return pick(lists, list.items).map(({ value }) => {
    const id = idOf(value);
    if (id === undefined) throw new DataError(`${list.name}: id の無い行がある`);
    return { id, item: value };
  });
}

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new DataError(`${file} が読めない（${(e as Error).message}）`);
  }
};

const readText = (file: string): string => {
  try {
    return readFileSync(file, "utf8");
  } catch (e) {
    throw new DataError(`${file} が読めない（${(e as Error).message}）`);
  }
};

const arrayAt = <T>(file: string, key: string): T[] => {
  const value = (readJson(file) as Json)[key];
  if (!Array.isArray(value)) throw new DataError(`${file} の ${key} が配列でない`);
  return value as T[];
};

export function rowsOfRoutes(lists: Json, config: LinksConfig): Map<string, string[]> {
  const list = config.lists.find((l) => l.name === config.routes.list);
  if (list === undefined) throw new DataError(`経路の一覧 ${config.routes.list} が設定の lists に無い`);
  const out = new Map<string, string[]>();
  for (const { id, item } of itemsOf(lists, list)) {
    for (const { value } of pick(item, config.routes.field)) {
      if (!isObject(value)) continue;
      const k = config.routes.parts.map((p) => String((value as Json)[p])).join(" ");
      out.set(k, [...(out.get(k) ?? []), id]);
    }
  }
  if (!out.size) throw unread("経路の欄", config.routes.field);
  return out;
}

export function readRoutes(text: string, line: string): string[] {
  const re = new RegExp(line);
  return text
    .split("\n")
    .map((l) => l.match(re))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => m.slice(1).join(" "));
}

export function loadLinks(root: string, config: LinksConfig): LinksInput {
  const lists: Json = {};
  for (const f of config.data.lists) Object.assign(lists, readJson(join(root, f)));
  if (config.data.steps !== undefined) lists.TJ = readJson(join(root, config.data.steps));
  const promises = arrayAt<Json>(join(root, config.promises.file), config.promises.key).map((p) => ({
    id: String(p.id),
    from: (p[config.promises.from] ?? []) as string[],
  }));
  const nonfunctional = arrayAt<LinksInput["nonfunctional"][number]>(
    join(root, config.nonfunctional.file),
    config.nonfunctional.key,
  );
  // 配列でない verify は「確かめ方なし」と同じに数えられ、結んだ行が黙って穴になるので、読む所で止める
  const badVerify = nonfunctional
    .filter((n) => n.verify !== undefined && !(Array.isArray(n.verify) && n.verify.every((v) => isObject(v) && typeof v.how === "string")))
    .map((n) => n.id);
  if (badVerify.length) throw new DataError(`${config.nonfunctional.file} の verify が {how, ref} の配列でない: ${badVerify.join("・")}`);
  const routes = readRoutes(readText(join(root, config.routes.file)), config.routes.line);
  if (!routes.length) throw new DataError(`${config.routes.file} から経路が 1 つも読めない`);
  const settled =
    config.settled === undefined
      ? []
      : arrayAt<Json>(join(root, config.settled.file), config.settled.key).map((x) => ({
          id: String(x.id),
          reason: String(x[config.settled!.reason] ?? ""),
        }));
  const upstream = config.upstream === undefined ? undefined : readUpstream(join(root, config.upstream.file));
  return { lists, promises, nonfunctional, routes, settled, ...(upstream ? { upstream } : {}) };
}

export function readUpstream(file: string): NonNullable<LinksInput["upstream"]> {
  const j = readJson(file);
  const src = isObject(j) && isObject(j.source) ? j.source : undefined;
  if (!isObject(j) || !src || typeof src.repo !== "string" || typeof src.commit !== "string" || !isObject(j.routes)) {
    throw new DataError(`${file} が {source: {repo, commit}, routes: {...}} の形でない`);
  }
  const routes = Object.entries(j.routes).map(([key, v]) => {
    const m = key.match(/^([A-Z]+) (\S+)$/);
    const ps = isObject(v) ? v.promises : undefined;
    if (!m || !Array.isArray(ps) || !ps.every((x) => typeof x === "string")) {
      throw new DataError(`${file} の経路 ${key} が "<METHOD> <path>": {promises: [...]} の形でない`);
    }
    return { method: m[1]!, path: m[2]!, promises: ps as string[] };
  });
  if (!routes.length) throw new DataError(`${file} から経路が 1 つも読めない`);
  return { source: `${src.repo}@${src.commit}`, routes };
}

/** A whole ":name" segment compares equal whatever its name; a segment with a second colon ("/:id:cancel") is compared as written */
const shapeOf = (path: string): string =>
  path
    .split("/")
    .map((s) => (/^:[^:]+$/.test(s) ? ":" : s))
    .join("/");

export function deriveLinks(input: LinksInput, config: LinksConfig): LinksReport {
  const { lists, promises, nonfunctional, routes } = input;
  const alias = new Map<string, string>();
  const rows = config.lists.map((list) => {
    const picked = itemsOf(lists, list);
    if (picked.length) checkSources(lists, list, picked);
    const items = picked.map(({ id, item }) => {
      if (list.alias !== undefined) for (const a of strings(pick(item, list.alias))) alias.set(a, id);
      return { id, ops: list.ops.flatMap((s) => opsOf(lists, item, id, s)).map(opOf) };
    });
    return { name: list.name, items };
  });
  const empty = rows.filter((l) => !l.items.length).map((l) => l.name);
  if (empty.length) throw new DataError(`7 覧の一覧が空: ${empty.join("・")}`);
  const rowKey = (id: string): string => alias.get(id) ?? id;

  const promisesOf = new Map<string, string[]>();
  for (const p of promises) {
    for (const f of p.from) {
      if (config.promises.outside.some((prefix) => f.startsWith(prefix))) continue;
      promisesOf.set(rowKey(f), [...(promisesOf.get(rowKey(f)) ?? []), p.id]);
    }
  }
  const rowIds = new Set(rows.flatMap((l) => l.items.map((i) => i.id)));
  const unknown = [...promisesOf.keys()].filter((id) => !rowIds.has(id));
  if (unknown.length) {
    throw new DataError(`${config.words.promise}の from に、どの一覧にも無い行がある: ${unknown.join("・")}`);
  }

  const targets = new Set([...promises.map((p) => p.id), ...nonfunctional.map((n) => n.id)]);
  const unknownLinks = nonfunctional.flatMap((n) =>
    (n.links ?? []).filter((l) => !rowIds.has(rowKey(l)) && !targets.has(l)).map((l) => `${n.id}→${l}`),
  );
  if (unknownLinks.length) {
    throw new DataError(
      `${config.words.nonfunctional}の links に、7 覧の行・${config.words.promise}・${config.words.nonfunctional}のどれにも無い id がある: ${unknownLinks.join("・")}`,
    );
  }

  const nfIds = new Set(nonfunctional.map((n) => n.id));
  const settledIds = new Set(input.settled.map((x) => rowKey(x.id)));
  const unknownSettled = input.settled.filter((x) => !rowIds.has(rowKey(x.id)) && !nfIds.has(x.id)).map((x) => x.id);
  if (unknownSettled.length) {
    throw new DataError(`${config.words.promise}を付けないと決めた行に、7 覧の行にも${config.words.nonfunctional}にも無い id がある: ${unknownSettled.join("・")}`);
  }
  const promisedSettled = input.settled.filter((x) => promisesOf.has(rowKey(x.id))).map((x) => x.id);
  if (promisedSettled.length) {
    throw new DataError(`${config.words.promise}を付けないと決めた行に、${config.words.promise}がある: ${promisedSettled.join("・")}`);
  }
  const listOf = new Map(rows.flatMap((l) => l.items.map((i) => [i.id, l.name] as const)));

  const nfOf = new Map<string, string[]>();
  for (const n of nonfunctional) {
    if (!(n.verify ?? []).length) continue;
    for (const l of n.links ?? []) nfOf.set(rowKey(l), [...(nfOf.get(rowKey(l)) ?? []), n.id]);
  }

  const direct = (id: string): boolean => promisesOf.has(id);
  const viaOps = (ops: string[]): boolean => ops.some((op) => promisesOf.has(op));
  const covered = (i: { id: string; ops: string[] }): boolean => direct(i.id) || viaOps(i.ops) || nfOf.has(i.id);
  const routeRows = rowsOfRoutes(lists, config);
  const up = config.upstream;
  const upHeld = new Set<string>();
  if (up !== undefined && input.upstream !== undefined) {
    const at = (name: string): number => {
      const i = config.routes.parts.indexOf(name);
      if (i < 0) throw new DataError(`upstream の ${name} が routes.parts に無い`);
      return i;
    };
    const pi = at(up.path);
    const mi = up.method === undefined ? undefined : at(up.method);
    const held = new Set(
      input.upstream.routes.filter((r) => r.promises.length).map((r) => (mi === undefined ? "" : r.method) + " " + shapeOf(r.path)),
    );
    for (const k of new Set([...routes, ...routeRows.keys()])) {
      const parts = k.split(" ");
      if (held.has((mi === undefined ? "" : parts[mi]) + " " + shapeOf(parts[pi] ?? ""))) upHeld.add(k);
    }
  }
  const routesOfRow = new Map<string, string[]>();
  for (const [k, ids] of routeRows) for (const id of ids) routesOfRow.set(id, [...(routesOfRow.get(id) ?? []), k]);
  const viaUp = (id: string): boolean => {
    const rs = routesOfRow.get(id);
    return upHeld.size > 0 && rs !== undefined && rs.every((k) => upHeld.has(k));
  };
  const coveredAll = (i: { id: string; ops: string[] }): boolean => covered(i) || viaUp(i.id);
  return {
    promises: promises.length,
    routes: routes.length,
    nonfunctional: nonfunctional.length,
    holes: {
      rows: rows.map(({ name, items }) => ({
        name,
        total: items.length,
        direct: items.filter((i) => direct(i.id)).length,
        viaOps: items.filter((i) => !direct(i.id) && viaOps(i.ops)).length,
        viaNf: items.filter((i) => !direct(i.id) && !viaOps(i.ops) && nfOf.has(i.id)).length,
        ...(up === undefined ? {} : { viaUpstream: items.filter((i) => !covered(i) && viaUp(i.id)).length }),
        settled: items.filter((i) => !coveredAll(i) && settledIds.has(i.id)).length,
        without: items.filter((i) => !coveredAll(i) && !settledIds.has(i.id)).map((i) => i.id),
      })),
      routesWithoutRow: routes.filter((k) => !routeRows.has(k)),
      routesWithoutPromise: routes
        .filter(
          (k) =>
            routeRows.has(k) &&
            !routeRows.get(k)!.some(direct) &&
            !upHeld.has(k) &&
            !routeRows.get(k)!.every((id) => settledIds.has(rowKey(id))),
        )
        .map((k) => ({ route: k, rows: routeRows.get(k)! })),
      nfWithoutVerify: nonfunctional.filter((n) => !settledIds.has(n.id) && !(n.verify ?? []).length).map((n) => n.id),
      nfManualOnly: nonfunctional
        .filter(
          (n) =>
            !settledIds.has(n.id) &&
            (n.verify ?? []).length &&
            n.verify!.every((v) => v.how === config.nonfunctional.manual),
        )
        .map((n) => n.id),
    },
    settled: input.settled.map((x) => ({
      list: listOf.get(rowKey(x.id)) ?? config.words.nonfunctional,
      id: x.id,
      reason: x.reason,
    })),
    ...(input.upstream === undefined
      ? {}
      : {
          upstream: {
            source: input.upstream.source,
            rows: rows.flatMap((l) => l.items.filter((i) => !covered(i) && viaUp(i.id)).map((i) => i.id)),
            routes: routes.filter((k) => upHeld.has(k) && !(routeRows.get(k) ?? []).some(direct)),
          },
        }),
  };
}

/** The holes --holes counts against holesMax: rows without a promise, routes without a row or a promise, and nonfunctional rows without a check. Nonfunctional rows with only manual checks are listed by the report but not counted. */
export function countHoles(r: LinksReport): number {
  const h = r.holes;
  return (
    h.rows.reduce((n, l) => n + l.without.length, 0) +
    h.routesWithoutRow.length +
    h.routesWithoutPromise.length +
    h.nfWithoutVerify.length
  );
}

export function renderLinks(r: LinksReport, config: LinksConfig): string {
  const { promise, nonfunctional } = config.words;
  const h = r.holes;
  const up = r.upstream;
  const out = [
    "# 要件の結びの穴",
    "",
    `${promise} ${r.promises} 件の from から導いた。経路 ${r.routes}・${nonfunctional} ${r.nonfunctional}。`,
    "",
    `| 7 覧 | 行 | ${promise}が直接指す | 結ぶ操作を通して | ${nonfunctional}を通して |${up ? " 上流の約束を通して |" : ""} 付けないと決めた | 無し（穴） |`,
    `|---|---|---|---|---|${up ? "---|" : ""}---|---|`,
    ...h.rows.map(
      (l) =>
        `| ${l.name} | ${l.total} | ${l.direct} | ${l.viaOps} | ${l.viaNf} |${up ? ` ${l.viaUpstream ?? 0} |` : ""} ${l.settled} | ${l.without.length} |`,
    ),
    "",
    "| 穴 | 件数 |",
    "|---|---|",
    `| 7 覧に行の無い経路 | ${h.routesWithoutRow.length} / ${r.routes} |`,
    `| 行はあるが、その行に${promise}の無い経路 | ${h.routesWithoutPromise.length} / ${r.routes} |`,
    `| 確かめ方の無い${nonfunctional} | ${h.nfWithoutVerify.length} / ${r.nonfunctional} |`,
    `| 確かめ方が手だけの${nonfunctional} | ${h.nfManualOnly.length} / ${r.nonfunctional} |`,
    ...(up ? [`| 上流（${up.source}）の約束だけが守る経路（穴に数えない） | ${up.routes.length} / ${r.routes} |`] : []),
    "",
  ];
  for (const l of h.rows) if (l.without.length) out.push(`- ${promise}の無い行（${l.name}）: ${l.without.join("・")}`);
  if (h.routesWithoutRow.length) out.push(`- 行の無い経路: ${h.routesWithoutRow.map((k) => `\`${k}\``).join("・")}`);
  if (h.routesWithoutPromise.length) {
    out.push(
      `- ${promise}の無い経路: ${h.routesWithoutPromise.map((x) => `\`${x.route}\`（${x.rows.join("・")}）`).join("・")}`,
    );
  }
  if (h.nfWithoutVerify.length) out.push(`- 確かめ方の無い${nonfunctional}: ${h.nfWithoutVerify.join("・")}`);
  if (h.nfManualOnly.length) out.push(`- 確かめ方が手だけの${nonfunctional}: ${h.nfManualOnly.join("・")}`);
  if (r.settled.length) {
    out.push(
      "",
      `## ${promise}を付けないと決めた行（${r.settled.length}）`,
      "",
      "| 一覧 | id | 理由 |",
      "|---|---|---|",
      ...r.settled.map((x) => `| ${x.list} | ${x.id} | ${x.reason.replace(/\|/g, "\\|")} |`),
    );
  }
  return out.join("\n");
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function placePattern(config: LinksConfig): RegExp {
  const names = [
    `[\\w-]+\\.(?:${config.places.extensions.map(escapeRe).join("|")})`,
    ...config.places.names.map(escapeRe),
  ];
  return new RegExp(
    `(?<![\\w./{}-])((?:[\\w.-]+\\/)*(?:${names.join("|")}))(?![\\w.-])(?::(\\d+(?:-\\d+)?(?:, ?\\d+(?:-\\d+)?)*))?`,
    "g",
  );
}

export function checkPlaces(
  lists: Json,
  config: LinksConfig,
  linesOf: (path: string) => number | null,
): { places: number; errors: string[] } {
  const re = placePattern(config);
  const errors: string[] = [];
  let places = 0;
  for (const list of config.lists) {
    for (const path of list.places) {
      const key = path.split(".").at(-1)!.replace(/\[\]$/, "");
      let texts = 0;
      for (const { value, where } of pick(lists, path)) {
        for (const text of [value].flat()) {
          if (typeof text !== "string") continue;
          texts++;
          for (const [ref, file, lines] of text.matchAll(re)) {
            places++;
            const at = `${list.name} ${where}.${key}`;
            const n = linesOf(file!);
            if (n === null) {
              errors.push(`${at}: 在処 ${ref} の file が無い`);
              continue;
            }
            for (const span of lines ? lines.split(/, ?/) : []) {
              const [from, to = from] = span.split("-").map(Number);
              if (from! < 1 || to! < from! || to! > n) {
                errors.push(`${at}: 在処 ${ref} の行 ${span} が file（${n} 行）に収まらない`);
              }
            }
          }
        }
      }
      if (texts === 0) errors.push(`設定の在処の欄 ${path} が台帳から 1 件も読めない`);
    }
  }
  if (places === 0) errors.push("在処の欄から在処が 1 つも読めない");
  return { places, errors };
}

export function fileLines(root: string): (path: string) => number | null {
  const cache = new Map<string, number | null>();
  return (path) => {
    if (!cache.has(path)) {
      try {
        cache.set(path, readFileSync(join(root, path), "utf8").replace(/\n$/, "").split("\n").length);
      } catch {
        cache.set(path, null);
      }
    }
    return cache.get(path)!;
  };
}

export function main(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: {
      config: { type: "string" },
      root: { type: "string" },
      json: { type: "boolean", default: false },
      places: { type: "boolean", default: false },
      holes: { type: "boolean", default: false },
    },
  });
  if (values.config === undefined || values.root === undefined) {
    process.stderr.write(
      "usage: node links.ts --config <links.json> --root <システムの木> [--json] [--places] [--holes]\n",
    );
    return 2;
  }
  let input: LinksInput;
  let config: LinksConfig;
  let report: LinksReport;
  try {
    config = readJson(values.config) as LinksConfig;
    input = loadLinks(values.root, config);
    report = deriveLinks(input, config);
  } catch (e) {
    if (!(e instanceof DataError)) throw e;
    process.stderr.write(`${e.message}\n`);
    return 1;
  }
  if (values.places) {
    const { places, errors } = checkPlaces(input.lists, config, fileLines(values.root));
    for (const e of errors) process.stderr.write(`赤: ${e}\n`);
    if (errors.length) {
      process.stderr.write(`${errors.length} 件\n`);
      return 1;
    }
    process.stdout.write(`緑: 実装の在処 ${places}\n`);
    return 0;
  }
  if (values.holes) {
    const max = config.holesMax;
    if (typeof max !== "number" || !Number.isInteger(max) || max < 0) {
      process.stderr.write("赤: links.json に holesMax（0 以上の整数）が無い\n");
      return 1;
    }
    const n = countHoles(report);
    if (n > max) {
      process.stderr.write(`赤: 穴 ${n} が上限 ${max} を超えた（約束を足すか、付けない理由を settled に書く）\n`);
      return 1;
    }
    process.stdout.write(`緑: 穴 ${n}（上限 ${max}）${n < max ? `。上限を ${n} に下げてよい` : ""}\n`);
    return 0;
  }
  process.stdout.write(`${values.json ? JSON.stringify(report, null, 2) : renderLinks(report, config)}\n`);
  return 0;
}

if (isMain(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
