// 要件 7 覧の頁を雛形 page.html とデータから作る。
// node build.ts --config <config.json> --lists <lists.json> [--steps <steps.json>] [--promises <promises.json>] --out <dir>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Config, Goal, Label, Promises, SettingClassDef, SevenLists, StepRefs, Summary } from "./types.ts";

export const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "page.html");

export type SyncCounts = {
  retired_refs_removed: number;
  operations: Record<string, number>;
};

const SUPPORTED = "あり";
const DIRECT = "あり（直）";
const NONE = "なし";

const byNumber = (a: string, b: string): number => Number(a.split("-")[1]) - Number(b.split("-")[1]);

function tally(values: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
}

export function readPromises(file: string): Promises {
  const raw = JSON.parse(readFileSync(file, "utf8")) as Promises;
  return Object.fromEntries(Object.entries(raw).filter(([key]) => !key.startsWith("_")));
}

function heldBy(promises: Promises, field: "operations" | "settings"): Map<string, string[]> {
  const held = new Map<string, string[]>();
  for (const [id, promise] of Object.entries(promises).sort(([a], [b]) => byNumber(a, b))) {
    if (promise.state !== "current") continue;
    for (const row of promise[field] ?? []) held.set(row, [...(held.get(row) ?? []), id]);
  }
  return held;
}

function fromLedger(lists: SevenLists, promises: Promises): void {
  const PA = (lists.PA ??= {});
  const PV = (lists.PV ??= {});
  const operations = heldBy(promises, "operations");
  for (const [row, mark] of Object.entries(PA)) {
    if (mark.s.length > 0) throw new Error(`the lists name promises for ${row}; the ledger's operations hold them`);
    mark.s = operations.get(row) ?? [];
    if (mark.s.length > 0) mark.t = SUPPORTED;
  }
  const settings = heldBy(promises, "settings");
  for (const { id: row } of lists.ST) {
    const mark = PV[row];
    if (mark === undefined) throw new Error(`PV has no mark for the setting ${row}`);
    if (mark.p.length > 0) throw new Error(`the lists name promises for ${row}; the ledger's settings hold them`);
    mark.p = settings.get(row) ?? [];
    if (mark.p.length > 0) mark.t = DIRECT;
  }
}

function dropRetired(lists: SevenLists, promises: Promises): number {
  let removed = 0;
  for (const mark of [...Object.values(lists.PV ?? {}), ...Object.values(lists.XPV ?? {})]) {
    const had = mark.p.length;
    mark.p = mark.p.filter((id) => {
      const promise = promises[id];
      if (promise === undefined) throw new Error(`the lists name ${id}, which the ledger does not hold`);
      return promise.state === "current";
    });
    removed += had - mark.p.length;
    if (mark.t.startsWith(SUPPORTED) && had > 0 && mark.p.length === 0) mark.t = NONE;
  }
  return removed;
}

/** 権限のマスの並び。誰ごとの最初のマスの位置と、マスの数。 */
export function cellLayout(config: Config): { start: Record<string, number>; count: number } {
  const start: Record<string, number> = {};
  let count = 0;
  for (const actor of config.actors) {
    start[actor.key] = count;
    count += actor.relations ? config.relations.length : 1;
  }
  return { start, count };
}

const ALLOWS = new Set(["可", "条件つき"]);

const ids = (rows: Array<Record<string, unknown>>, key: string): Set<string> =>
  new Set(rows.map((row) => row[key] as string));

function checkSteps(lists: SevenLists, goals: Goal[], config: Config): void {
  const known: Record<keyof StepRefs, Set<string>> = {
    ops: new Set(lists.ROWS.map((row) => row.id)),
    screens: ids(lists.SCREENS, "id"),
    settings: ids(lists.ST, "id"),
    ext: ids(lists.XS, "id"),
    xops: ids(lists.XOR, "id"),
    dm: ids(lists.DMR, "did"),
  };
  const proofs = new Set(Object.keys(config.steps.proofs));
  const stages = new Set(config.steps.stages);
  const rels = config.relations.map((r) => r.k);
  const actors = new Map(config.actors.map((a) => [a.key, a]));
  const { start, count } = cellLayout(config);
  const cells = new Map(lists.ROWS.map((row) => [row.id, row.cells]));
  const setter = new Map(lists.ST.map((row) => [row.id, row.who ?? ""]));
  const goalIds = new Set(goals.map((goal) => goal.id));
  const seen = new Set<string>();
  for (const goal of goals) {
    for (const need of goal.needs ?? []) {
      if (!goalIds.has(need)) throw new Error(`${goal.id} needs ${need}, which the steps do not hold`);
    }
    for (const step of goal.steps) {
      if (seen.has(step.id)) throw new Error(`the steps use ${step.id} twice`);
      seen.add(step.id);
      if (!proofs.has(step.proof)) throw new Error(`${step.id} has proof ${step.proof}`);
      if (!stages.has(step.stage)) throw new Error(`${step.id} has stage ${step.stage}`);
      if (!Object.hasOwn(config.steps.who, step.who)) throw new Error(`${step.id} has who ${step.who}`);
      if (step.rel !== undefined && !rels.includes(step.rel)) throw new Error(`${step.id} has rel ${step.rel}`);
      for (const list of Object.keys(known) as Array<keyof StepRefs>) {
        for (const ref of step[list]) {
          if (!known[list].has(ref)) throw new Error(`${step.id} names ${ref}, which the lists' ${list} do not hold`);
        }
      }
      const key = config.steps.who[step.who]!;
      if (key === null && step.ops.length > 0)
        throw new Error(
          `${step.id} is the operator's step but names ${step.ops[0]}, which the permission table has no column for`,
        );
      const actor = key === null ? undefined : actors.get(key);
      if (key !== null && actor === undefined)
        throw new Error(`the config maps ${step.who} to ${key}, which no actor holds`);
      // 関係で割らない誰（列を持たない運用者・1 列の運用者や仕組み）は、自分が変える設定だけを名指せる。
      // 変えられる誰が複数の列にまたがる設定は、誰を「・」で並べて書く（rules.md 設定の決まり 5）。どれかに当たれば通す
      if (actor === undefined || !actor.relations) {
        for (const ref of step.settings) {
          if (!setter.get(ref)!.split("・").some((name) => name.startsWith(step.who)))
            throw new Error(`${step.id} is ${step.who}'s step but ${ref} is set by ${setter.get(ref)}`);
        }
      }
      if (actor === undefined) continue;
      if (step.ops.length > 0 && actor.relations && step.rel === undefined)
        throw new Error(`${step.id} names ${step.ops[0]} without rel`);
      for (const op of step.ops) {
        const row = cells.get(op);
        if (row === undefined) throw new Error(`${step.id} names ${op}, which has no permission row`);
        if (row.length !== count) throw new Error(`${op} has ${row.length} permission cells, not ${count}`);
        const at = start[key]! + (actor.relations ? rels.indexOf(step.rel!) : 0);
        if (!ALLOWS.has(row[at]!)) throw new Error(`${step.id} names ${op}, which does not allow ${step.who}`);
      }
    }
  }
}

function summarize(lists: SevenLists): Summary {
  const entries = lists.ROWS.flatMap((row) => row.children);
  return {
    parents: lists.ROWS.length,
    labels: tally(lists.ROWS.flatMap((row) => row.label ?? [])),
    entries: entries.length,
    kinds: tally(entries.map((entry) => entry.kind)),
    cells: tally(entries.flatMap((entry) => entry.cells ?? [])),
    diff_parents: lists.ROWS.filter((row) => row.cells?.includes("入口で違う")).length,
  };
}

export function marksOf(config: Config): Record<string, Label> {
  return (
    config.marks ?? {
      "実装なし（機能の欠け）": { tone: "ng", closed: config.labels.closedMissing },
      内部のきっかけで動く: { tone: "cond", closed: config.labels.closedInternal },
    }
  );
}

export function settingClassesOf(config: Config): SettingClassDef[] {
  return (
    config.settingClasses ?? [
      {
        name: "①入口",
        note: "物×処理×権限の表の道を通すか断るかを変える",
        style: "background:var(--cond-bg);color:var(--cond)",
      },
      {
        name: "②結果",
        note: "道は通したまま、動いた結果（大きさ・待ち時間・中身など）を変える",
        style: "background:var(--ok-bg);color:var(--ok)",
      },
      { name: "③つなぎ先", note: "外部システムの宛先・鍵・資格情報", style: "background:var(--unk-bg);color:var(--unk)" },
      {
        name: "④土台",
        note: `${config.system} を動かす土台（URL の道・中継先・起動の仕方など）`,
        style: "background:var(--hover);color:var(--muted)",
      },
    ]
  );
}

function markRows(lists: SevenLists, config: Config): void {
  const marks = marksOf(config);
  for (const row of lists.ROWS) {
    if (row.label === undefined && Object.hasOwn(marks, row.status)) {
      row.label = row.status;
      row.status = "";
    }
    if (row.label !== undefined && !Object.hasOwn(marks, row.label))
      throw new Error(`${row.id} has label ${row.label}, which the config's marks do not hold`);
    if (row.cells === undefined && row.label === undefined && row.status !== "")
      throw new Error(`${row.id} has no permission cells and no label, only status ${row.status}`);
    const closed = row.label === undefined ? config.labels.closedMissing : marks[row.label]!.closed;
    if (row.cells === undefined && closed === undefined)
      throw new Error(`${row.id} has no permission cells, and label ${row.label} has no words for such a row`);
  }
}

/** 省いてよい覧を埋める。補助の覧は主の覧から作り、結びと突き合わせは空にする。 */
export function complete(base: SevenLists, config: Config): SevenLists {
  const lists = structuredClone(base);
  markRows(lists, config);
  const opscr: Record<string, string[]> = {};
  for (const screen of lists.SCREENS) {
    for (const op of screen.ops ?? []) (opscr[op] ??= []).push(screen.id);
  }
  lists.SUM ??= summarize(lists);
  lists.OPSCR ??= opscr;
  lists.SCN ??= Object.fromEntries(lists.SCREENS.map((s) => [s.id, s.name]));
  lists.XN ??= Object.fromEntries(lists.XS.map((x) => [x.id, x.name]));
  lists.OPN ??= Object.fromEntries(lists.ROWS.map((r) => [r.id, `${r.obj} / ${r.verb || r.type}`]));
  lists.PA ??= {};
  lists.PV ??= {};
  lists.XPV ??= {};
  lists.TJ ??= [];
  lists.GATE ??= {};
  lists.GN ??= {};
  lists.GPID ??= {};
  lists.OPEXT ??= {};
  lists.OPDM ??= {};
  lists.DMOP ??= {};
  lists.CHECK ??= {};
  lists.OV ??= [];
  lists.SP ??= [];
  lists.UR ??= [];
  lists.XO ??= {};
  return lists;
}

export function syncLists(
  base: SevenLists,
  config: Config,
  promises?: Promises,
): { lists: SevenLists; counts: SyncCounts } {
  const lists = complete(base, config);
  checkSteps(lists, lists.TJ!, config);
  const removed = promises === undefined ? 0 : (fromLedger(lists, promises), dropRetired(lists, promises));
  return {
    lists,
    counts: {
      retired_refs_removed: removed,
      operations: tally(Object.values(lists.PA!).map((m) => m.t)),
    },
  };
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const options = (values: string[]): string => values.map((v) => `<option>${escapeHtml(v)}</option>`).join("");
const legend = (notes: Array<[string, string]>): string =>
  notes.map(([term, note]) => `<li><b>${escapeHtml(term)}</b>: ${escapeHtml(note)}</li>`).join("");
const legendButton = (label: string, keys: string): string =>
  `<button type="button" class="lgb" data-lg="${keys}" data-title="${label}の列" aria-label="${label}の列の凡例を開く" title="凡例">?</button>`;

function permLayout(config: Config): { firsts: number[]; human: [number, number] } {
  const { start } = cellLayout(config);
  const people = config.actors.find((a) => a.key === (config.peopleActor ?? config.actors[0]!.key));
  if (people === undefined) throw new Error(`the config's peopleActor ${config.peopleActor} is no actor`);
  const from = start[people.key]!;
  return {
    firsts: config.actors.map((a) => start[a.key]!),
    human: [from, from + (people.relations ? config.relations.length : 1)],
  };
}

function htmlSlots(config: Config, lists: SevenLists): Record<string, string> {
  const R = config.relations.length;
  const heads = config.actors.map((a) => {
    const label = escapeHtml(a.label);
    return `<th colspan="${a.relations ? R : 1}">${label} ${legendButton(label, a.relations ? `perm rel sym who-${a.key}` : `perm sym who-${a.key}`)}</th>`;
  });
  const columns = config.actors.map((a) =>
    a.relations
      ? config.relations
          .map((r, i) => `<th class="c${i === 0 ? " first" : ""}" title="${escapeHtml(r.title ?? r.name)}">${escapeHtml(r.k)}</th>`)
          .join("")
      : `<th class="c first">–</th>`,
  );
  const people = config.actors.find((a) => a.key === (config.peopleActor ?? config.actors[0]!.key))!;
  const marks = Object.entries(marksOf(config));
  const classes = settingClassesOf(config);
  const notes = Object.entries(config.promises?.notes ?? {});
  return {
    system: escapeHtml(config.system),
    title: escapeHtml(config.title),
    people_actor: escapeHtml(people.label),
    lead_cols: String(config.promises ? 8 : 7),
    rel_items: legend(config.relations.map((r) => [r.k, r.name])),
    actor_heads: heads.join(""),
    perm_columns: columns.join(""),
    actor_legends: config.actors
      .map((a) => `<p class="lgk" data-k="who-${a.key}">${escapeHtml(a.legend)}</p>`)
      .join(""),
    ent_head: config.text.ent_legend ? `<th>入口・札 ${legendButton("入口・札", "ent")}</th>` : "<th>入口・札</th>",
    no_path_legend: lists.SUM?.cells["口無し"]
      ? '<li><span class="chip v-口無し">⊘</span> 口無し（操作に意味はあるが、その誰が呼べる道が無い）</li>'
      : "",
    label_styles: marks
      .flatMap(([label, { tone }]) =>
        tone === undefined ? [] : [`.st-${label}{color:var(--${tone});background:var(--${tone}-bg)}`],
      )
      .join(""),
    label_options: options(Object.keys(lists.SUM?.labels ?? {}).sort()),
    class_styles: classes.map(({ style }, i) => `.cl-${i + 1}{${style}}`).join(""),
    class_legend: legend(classes.map(({ name, note }) => [name, note])),
    class_options: options(classes.map(({ name }) => name)),
    promise_legend: legend(notes),
    promise_options: options(["あり", ...notes.map(([value]) => value).filter((value) => !value.startsWith("あり"))]),
    dm_column: escapeHtml(config.labels.dmColumn),
    dm_kind_options: options(config.dmKinds),
  };
}

function promiseText(config: Config, key: keyof NonNullable<Config["promises"]>["text"]): string {
  const value = config.promises?.text?.[key];
  if (value === undefined) throw new Error(`the config's promises.text.${key} is missing`);
  return value;
}

function pageConfig(config: Config): unknown {
  return {
    system: config.system,
    actors: config.actors,
    relations: config.relations,
    // 約束を使わない頁の台本に、約束の語も設定の鍵の名も残さないよう、鍵は badge にして中身は約束を使うときだけ置く
    badge: config.promises === undefined ? false : { label: "約束", source: promiseText(config, "screens"), notes: config.promises.notes ?? {} },
    detail: config.detail,
    labels: config.labels,
    screens: { gloss: config.screens.gloss },
    steps: { proofs: config.steps.proofs },
  };
}

// JSON を <script> に入れるので、文字列の中の </script> で script が閉じないよう </ を <\/ にする
const scriptJson = (value: unknown): string => JSON.stringify(value).replace(/<\//g, "<\\/");

/** promises を渡したときは、頁が名指す約束がすべて台帳に在ることを確かめる。渡さなければ約束の名を空にする。 */
export function renderPage(template: string, lists: SevenLists, config: Config, promises?: Promises): string {
  const slots = htmlSlots(config, lists);
  const page: Record<string, unknown> = {
    CFG: pageConfig(config),
    PERM: permLayout(config),
    LABELS: marksOf(config),
    CLS: settingClassesOf(config).map(({ name }) => name),
  };
  const idPattern = config.promises ? new RegExp(config.promises.idPattern, "g") : undefined;
  // 約束の台帳を使わない頁には、約束の列・絞り込み・語を出さない（台本の中の印も消す）
  const dropPrm = (part: string): string =>
    part.replace(/<!--prm-->([\s\S]*?)<!--\/prm-->/g, (_, inner: string) => (config.promises ? inner : ""));
  const fillHtml = (part: string): string =>
    dropPrm(part)
      .replace(/<!--\?([a-z_]+)-->([\s\S]*?)<!--\/\?\1-->/g, (_, key: string, inner: string) => (config.text[key] ? inner : ""))
      .replace(/\{\{(text\.|promises\.)?([A-Za-z_]+)\}\}/g, (_, from: string | undefined, key: string) => {
        const value =
          from === "text."
            ? config.text[key]
            : from === "promises."
              ? (config.promises?.text as Record<string, string> | undefined)?.[key]
              : slots[key];
        if (value === undefined) throw new Error(`the page asks for {{${from ?? ""}${key}}}, which the config does not hold`);
        return value;
      });
  const fillScript = (block: string): string => {
    const used = new Set<string>();
    const filled = dropPrm(block).replace(/__([A-Z_]+)__/g, (whole, key: string) => {
      if (key === "PN") return whole;
      if (key in page) return scriptJson(page[key]);
      if (!(key in lists)) throw new Error(`the page asks for ${key}, which the lists do not hold`);
      const json = scriptJson(lists[key as keyof SevenLists]);
      if (idPattern) for (const id of json.match(idPattern) ?? []) used.add(id);
      return json;
    });
    const names = Object.fromEntries(
      [...used].sort(byNumber).map((id) => {
        if (promises === undefined) return [id, ""];
        const promise = promises[id];
        if (promise === undefined) throw new Error(`the lists name ${id}, which the ledger does not hold`);
        return [id, promise.ja ?? promise.name];
      }),
    );
    return filled.replace("__PN__", () => JSON.stringify(names));
  };
  return template
    .split(/(<script>[\s\S]*?<\/script>)/)
    .map((part, i) => (i % 2 === 1 ? fillScript(part) : fillHtml(part)))
    .join("");
}

function main(): number {
  const { values } = parseArgs({
    options: {
      config: { type: "string" },
      lists: { type: "string" },
      steps: { type: "string" },
      promises: { type: "string" },
      out: { type: "string" },
    },
  });
  if (values.config === undefined || values.lists === undefined || values.out === undefined) {
    process.stderr.write(
      "usage: node build.ts --config <config.json> --lists <lists.json> [--steps <steps.json>] [--promises <promises.json>] --out <dir>\n",
    );
    return 2;
  }
  const config = JSON.parse(readFileSync(values.config, "utf8")) as Config;
  const base = JSON.parse(readFileSync(values.lists, "utf8")) as SevenLists;
  if (values.steps !== undefined) base.TJ = JSON.parse(readFileSync(values.steps, "utf8")) as Goal[];
  const promises = values.promises === undefined ? undefined : readPromises(values.promises);
  const { lists, counts } = syncLists(base, config, promises);
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "index.html"), renderPage(readFileSync(TEMPLATE, "utf8"), lists, config, promises));
  process.stdout.write(`${JSON.stringify(counts, null, 1)}\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
