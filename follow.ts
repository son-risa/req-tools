// Did the promise, the requirement and the page change with the code? Looks at what one branch changed (`drift.ts --pr <base>`).
// コードが変わった枝で、約束・要件・頁も一緒に変わったかを見る。drift.ts のほかの口は木の今を照らし、これは枝の差分だけを見る。
//
// The settings are the system's own (`.vicara/follow.json`; the fields are described at FollowConfig in types.ts and in README.md).
// It does not read whether the new text is right: that is the reviewer's to judge.
// 設定はシステムの repo が持つ。書いた中身が正しいかは読まない（査読の仕事）。
import { execFileSync } from "node:child_process";
import { DataError } from "./links.ts";
import type { FollowConfig, FollowNeeds, FollowUnit } from "./types.ts";

type Json = Record<string, any>;
export type Side = "base" | "head";
/** The text of a file on one side of the branch, or null when it is not there / 枝の片側の file の中身。無ければ null */
export type ReadSide = (side: Side, path: string) => string | null;
export type Finding = { name: string; files: string[]; needs: string[] };
/** untied: promises the branch added or changed that no target ties to a file; only when a promise did not follow by target
 *  unwritten: for each unit that did not follow by the named file, that file and the changed promises it does not name
 *  untied: 枝で足したか変えた約束のうち、どの file とも的で結ばれていないもの。的で見て約束の抜けがあるときだけ挙げる
 *  unwritten: 名指しの file で見て抜けた組ごとの、その file と、枝で変わったのにそこに番号の無い約束 */
/** One field of a promise, or of its requirement detail row, that the branch changed; for the reviewer to read, never a failure
 *  約束か、その要件詳細の行の、枝で変わった欄 1 つ。査読する人が読むためで、抜けにはしない */
/** `many`: the id has more than one row on a side, so before and after list each row's value in file order / 片側に同じ番号の行が 2 つ以上あるとき、前と後は行ごとの値を file の順に並べる */
export type Change = { id: string; field: string; in?: string; of?: string[]; many?: true; before: unknown; after: unknown };
export type FollowResult = { missing: Finding[]; excused: string[]; looked: number; untied: string[]; unwritten: { name: string; in: string; ids: string[] }[]; changes: Change[] };

const NEEDS = ["promise", "requirement", "page"] as const;
// Within one line: a pattern that crosses the line break takes the next line (a trailer) for the reason
// 1 行の中だけ。改行を越えると、次の行（末尾の署名）を理由と読む
const NOTE = /^No-Change:[ \t]*(\S+?)(?:[ \t]+(promise|requirement|page|all))?[ \t]*:[ \t]+(\S.{9,})$/gmu;

const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isRegExp = (v: unknown): boolean => {
  if (!isText(v)) return false;
  try {
    new RegExp(v, "u");
    return true;
  } catch {
    return false;
  }
};

/** Checks the fields of follow.json. A missing, malformed or unknown field is a DataError (exit 2). */
export function checkFollowConfig(x: unknown, file: string): FollowConfig {
  const bad: string[] = [];
  const known = (o: Json, keys: string[], at: string) => {
    for (const k of Object.keys(o)) if (!k.startsWith("_") && !keys.includes(k)) bad.push(`${at}${k}（知らない欄）`);
  };
  const c = isObject(x) ? x : {};
  known(c, ["mode", "ledger", "units"], "");
  if (!["fail", "list"].includes(c.mode)) bad.push("mode（fail か list）");
  if (c.ledger !== undefined && !isText(c.ledger)) bad.push("ledger（空でない文字列）");
  if (!Array.isArray(c.units) || !c.units.length) bad.push("units（空でない配列）");
  else
    c.units.forEach((u: unknown, i: number) => {
      const at = `units[${i}].`;
      if (!isObject(u)) return void bad.push(`units[${i}]（object）`);
      known(u, ["code", "name", "ifFile", "testFrom", "needs"], at);
      if (!isRegExp(u.code)) bad.push(`${at}code（正規表現）`);
      if (!isText(u.name)) bad.push(`${at}name（空でない文字列）`);
      if (u.ifFile !== undefined && !isText(u.ifFile)) bad.push(`${at}ifFile（空でない文字列）`);
      if (u.testFrom !== undefined && !isRegExp(u.testFrom)) bad.push(`${at}testFrom（正規表現）`);
      const n = u.needs;
      if (!isObject(n) || !NEEDS.some((k) => n[k] !== undefined)) return void bad.push(`${at}needs（promise・requirement・page の 1 つ以上）`);
      known(n, [...NEEDS], `${at}needs.`);
      if (n.promise !== undefined) {
        const p = n.promise;
        const named = isObject(p) && p.by === "named";
        if (!isObject(p) || (named ? !isText(p.in) : !["any", "targets"].includes(p.by) || (p.part !== undefined && !isText(p.part)))) {
          bad.push(`${at}needs.promise（by が any か targets か named の object。part は約束の欄の名。named には in が要る）`);
        } else known(p, named ? ["by", "in"] : ["by", "part"], `${at}needs.promise.`);
      }
      if (n.requirement !== undefined) {
        const ok = (r: unknown) => isObject(r) && isText(r.file) && isText(r.at) &&
          (r.where === undefined || (isObject(r.where) && Object.values(r.where).every(isText)));
        if (!Array.isArray(n.requirement) || !n.requirement.length || !n.requirement.every(ok)) {
          bad.push(`${at}needs.requirement（file・at と、あれば where を持つ object の、空でない配列）`);
        } else n.requirement.forEach((r, j) => known(r, ["file", "at", "where"], `${at}needs.requirement[${j}].`));
      }
      if (n.page !== undefined && (!Array.isArray(n.page) || !n.page.length || !n.page.every(isRegExp))) {
        bad.push(`${at}needs.page（正規表現の、空でない配列）`);
      }
    });
  if (bad.length) throw new DataError(`${file} の欄が欠けているか形が違う: ${bad.join("・")}`);
  return c as FollowConfig;
}

// $0 is the file's path, $1 and on the groups of `code` / $0 は file の道、$1 からは code の組
const fill = (s: string, m: RegExpExecArray, quote = false): string =>
  s.replace(/\$(\d)/gu, (_, d) => {
    const v = (+d ? m[+d] : m.input) ?? "";
    return quote ? v.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&") : v;
  });

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const numbers = (text: string): string[] => text.match(/PRM-\d+/gu) ?? [];

type Ledger = { promises: Json; targets: Json[] };

export function follow(config: FollowConfig, changed: string[], read: ReadSide, messages: string): FollowResult {
  const json = (side: Side, path: string): any => {
    const text = read(side, path);
    if (text === null) {
      // The branch may be the one that adds the file; the file missing now is a wrong setting
      // 分かれ目に無いのは、この枝で足した file。いま無いのは設定の間違い
      if (side === "base") return null;
      throw new DataError(`${path} が枝の先に無い`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new DataError(`${path} を JSON として読めない（${side}）`);
    }
  };
  const dir = config.ledger ?? ".vicara/ledger";
  let ledgers: [Ledger, Ledger] | undefined;
  const bothLedgers = (): [Ledger, Ledger] =>
    (ledgers ??= (["base", "head"] as const).map((side) => {
      const t = json(side, `${dir}/mutations.json`) ?? [], targets = Array.isArray(t) ? t : t.targets;
      const promises = json(side, `${dir}/promises.json`) ?? {};
      // Read as no targets, any promise would do for every file / 的 0 本と読むと、どの file もどの約束でもよいことになる
      if (!Array.isArray(targets)) throw new DataError(`${dir}/mutations.json が的の配列でない（${side}）`);
      if (!isObject(promises)) throw new DataError(`${dir}/promises.json が object でない（${side}）`);
      return { promises, targets };
    }) as [Ledger, Ledger]);

  // Only what a promise says and whether it holds: a new date or check name keeps nothing up to date
  // 約束の文と、有効かどうかだけを比べる。日付や試験の名を直しても、約束を直したことにはならない
  const says = (c: Json | undefined, part?: string): string =>
    c && ["active", "current"].includes(c.state)
      ? JSON.stringify([c.text, c.name, c.ja, c.detail, c.text_sha256, c.requirement, part ? c[part] : undefined])
      : "";
  // The promises whose words or state the branch changed / 枝で文か有効かが変わった約束
  const movedIds = (part?: string): string[] => {
    const [base, head] = bothLedgers();
    return [...new Set([...Object.keys(base.promises), ...Object.keys(head.promises)])]
      .filter((id) => id.startsWith("PRM-") && says(base.promises[id], part) !== says(head.promises[id], part));
  };
  const promiseMoved = (need: NonNullable<FollowNeeds["promise"]>, file: string, m: RegExpExecArray): boolean => {
    if (need.by === "named") {
      // For text no target can break (a skill, an agent): the file that tests it names its promises
      // 的で壊せない文（スキル・係の本文）のため。その文を試す file に、約束の番号が書いてある
      const at = fill(need.in, m);
      const texts = [read("base", at), read("head", at)];
      if (texts[1] === null) throw new DataError(`${at} が枝の先に無い（needs.promise.in）`);
      const own = new Set(texts.flatMap((t) => numbers(t ?? "")));
      // Taking any promise here would hide that the setting points at the wrong file / どの約束でもよいと読むと、設定の間違いが隠れる
      if (!own.size) throw new DataError(`${at} に約束の番号が 1 つも無い（needs.promise.in）`);
      return movedIds().some((id) => own.has(id));
    }
    const [base, head] = bothLedgers();
    const { part } = need;
    // The part a promise belongs to; with no `part` each promise stands alone / 約束の属する部品。part が無ければ約束 1 つずつ
    const keys = (id: string): string[] =>
      [base.promises[id], head.promises[id]].filter(isObject).map((c) => (part ? c[part] : id)).filter(isText);
    const moved = new Set<string>();
    for (const id of movedIds(part)) for (const k of keys(id)) moved.add(k);
    if (need.by === "any") return moved.size > 0;
    const own = new Set([base, head].flatMap((l) => l.targets.filter((t) => t.file === file && isText(t.promise)).flatMap((t) => keys(t.promise))));
    // A file with no target cannot be tied to a promise, so any promise will do / 的の無い file は約束へたどれないので、どの約束でもよい
    return own.size ? [...own].some((k) => moved.has(k)) : moved.size > 0;
  };
  const rowsMoved = (need: NonNullable<FollowNeeds["requirement"]>, m: RegExpExecArray): boolean =>
    need.some((r) => {
      const rows = (side: Side): Json[] => {
        const list = json(side, r.file)?.[r.at];
        if (list === undefined && side === "base") return [];
        if (!Array.isArray(list)) throw new DataError(`${r.file} の ${r.at} が配列でない（${side}）`);
        return list.filter((row) => Object.entries(r.where ?? {}).every(([k, v]) => [row?.[k]].flat().includes(fill(v, m))));
      };
      return !same(rows("base"), rows("head"));
    });

  type Group = { files: string[]; first: Map<string, string[]>; named: Set<string>; byTarget: boolean };
  const groups = new Map<string, Group>();
  let looked = 0;
  const compiled: [FollowUnit, RegExp][] = config.units.map((u) => [u, new RegExp(u.code, "u")]);
  // The file without its test items; null when the file is not there or an item has no end.
  // An item starts at a testFrom line and runs to the line where the braces it opened close again,
  // or, when it opens none, to the first line ending in ";". Code after it is still code.
  // 試験の項目を除いた file。file が無い・項目の終わりが無ければ null（全部をコードとみる）。
  // 項目は testFrom の行から、開いた "{" がすべて閉じる行まで。"{" を開かないなら ";" で終わる最初の行まで。その後ろはコード
  const codePart = (side: Side, file: string, from: RegExp): string | null => {
    const lines = read(side, file)?.split("\n");
    if (!lines) return null;
    const code: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (!from.test(lines[i]!)) {
        code.push(lines[i]!);
        continue;
      }
      // The item ends where its braces close again, or, if it opens none, at a line ending in ";".
      // Braces in "strings", in '{' or '}' and after // are not counted.
      let j = i;
      let depth = 0;
      let opened = false;
      let inString = false;
      for (; j < lines.length; j++) {
        const l = lines[j]!;
        for (let k = 0; k < l.length; k++) {
          const c = l[k];
          if (inString) {
            if (c === "\\") k++;
            else if (c === '"') inString = false;
          } else if (c === '"') inString = true;
          else if (c === "/" && l[k + 1] === "/") break;
          else if (c === "'" && l[k + 2] === "'") k += 2;
          else if (c === "{") (depth++, (opened = true));
          else if (c === "}") depth--;
        }
        if (opened ? depth <= 0 : l.trimEnd().endsWith(";")) break;
      }
      if (j >= lines.length) return null;
      i = j;
    }
    return code.join("\n");
  };
  for (const file of changed) {
    for (const [unit, code] of compiled) {
      const m = code.exec(file);
      if (!m || (unit.ifFile !== undefined && read("head", fill(unit.ifFile, m)) === null)) continue;
      if (unit.testFrom !== undefined) {
        const from = new RegExp(unit.testFrom, "u");
        const before = codePart("base", file, from);
        // Only the test part changed: nothing to follow / 試験の部分だけが変わった。追うものは無い
        if (before !== null && before === codePart("head", file, from)) break;
      }
      looked++;
      const name = fill(unit.name, m);
      const g = groups.get(name) ?? { files: [], first: new Map(), named: new Set(), byTarget: false };
      groups.set(name, g);
      g.files.push(file);
      const { promise, requirement, page } = unit.needs;
      const failed: string[] = [
        promise && !promiseMoved(promise, file, m) && "promise",
        requirement && !rowsMoved(requirement, m) && "requirement",
        page && !page.every((p) => { const re = new RegExp(fill(p, m, true), "u"); return changed.some((f) => re.test(f)); }) && "page",
      ].filter((n): n is string => !!n);
      if (promise && failed.includes("promise")) {
        if (promise.by === "named") g.named.add(fill(promise.in, m));
        else g.byTarget = true;
      }
      for (const n of failed) g.first.set(n, [...(g.first.get(n) ?? []), file]);
      break; // the first unit that fits / 最初に当てはまった組だけ
    }
  }
  const notes = [...messages.matchAll(NOTE)].map((m) => ({ name: m[1]!, need: m[2] ?? "all", reason: m[3]! }));
  const missing: Finding[] = [];
  const excused: string[] = [];
  for (const [name, g] of groups) {
    const left: string[] = [];
    for (const need of NEEDS) {
      if (!g.first.has(need)) continue;
      const note = notes.find((n) => n.name === name && (n.need === need || n.need === "all"));
      if (note) excused.push(`${name} ${need}: ${note.reason}`);
      else left.push(need);
    }
    if (left.length) missing.push({ name, needs: left, files: [...new Set(left.flatMap((n) => g.first.get(n)!))] });
  }
  let untied: string[] = [];
  const lost = missing.filter((f) => f.needs.includes("promise")).map((f) => ({ name: f.name, ...groups.get(f.name)! }));
  if (lost.some((g) => g.byTarget)) {
    const head = bothLedgers()[1];
    const tied = new Set(head.targets.map((t) => t.promise));
    untied = movedIds().filter((id) => isObject(head.promises[id]) && ["active", "current"].includes(head.promises[id].state) && !tied.has(id));
  }
  const active = (id: string): boolean => ["active", "current"].includes(bothLedgers()[1].promises[id]?.state);
  // Had one of them been written in the file, the unit would have followed / 1 つでもその file に在れば、抜けにならなかった
  const ids = lost.some((g) => g.named.size) ? movedIds().filter(active) : [];
  const unwritten = lost.flatMap((g) => [...g.named].map((at) => ({ name: g.name, in: at, ids })));
  return { missing, excused, looked, untied, unwritten, changes: changes(read, dir, changed, says) };
}

// The ledger fields that say what a promise is; a check name or a date is left out / 約束が何かを言う欄。試験の名や日付は出さない
const SAYS = ["state", "text", "name", "ja", "detail", "text_sha256", "requirement"];
// The text fields of a requirement detail row / 要件詳細の行の文の欄
const ROW = ["ja", "en", "text"];

/** Before and after of what the changed promises say, so a reviewer reads the words and not only the numbers.
 *  A ledger that is not there or not JSON shows nothing here; the checks that need it still stop on it.
 *  変わった約束の前と後の文。番号だけでなく文を査読で読めるようにする。台帳が無い・読めないときはここに何も出さない（要る確かめは別に止まる） */
function changes(read: ReadSide, dir: string, changed: string[], says: (c: Json | undefined) => string): Change[] {
  // A file git cannot give (too big, a submodule) or that is not JSON shows as not there; these lines only inform
  // git が出せない file（大きすぎる・submodule）や JSON でない file は無いものとして出す。ここの行は知らせるだけ
  const parse = (side: Side, path: string): any => {
    try {
      const text = read(side, path);
      return text === null ? undefined : JSON.parse(text);
    } catch {
      return undefined;
    }
  };
  // Infinity and -0 come back from JSON.parse but JSON.stringify writes them as null and 0, so plain values compare by Object.is
  // JSON.parse が返す Infinity と -0 は JSON.stringify では null と 0 になるので、値どうしは Object.is で比べる
  const eq = (a: unknown, b: unknown): boolean => (typeof a === "object" && a !== null) || (typeof b === "object" && b !== null) ? same(a, b) : Object.is(a, b);
  const ledger = { base: parse("base", `${dir}/promises.json`), head: parse("head", `${dir}/promises.json`) };
  if (!isObject(ledger.head)) return [];
  const card = (side: Side, id: string): Json | undefined => (isObject(ledger[side]) && isObject(ledger[side][id]) ? ledger[side][id] : undefined);
  const out: Change[] = [];
  const ids = new Set([...Object.keys(isObject(ledger.base) ? ledger.base : {}), ...Object.keys(ledger.head)]);
  for (const id of ids) {
    const [b, h] = [card("base", id), card("head", id)];
    // A promise that holds on neither side says nothing now / どちらの側でも有効でない約束は、いま何も言っていない
    if (!id.startsWith("PRM-") || (says(b) === "" && says(h) === "")) continue;
    for (const field of SAYS) if (!eq(b?.[field], h?.[field])) out.push({ id, field, before: b?.[field], after: h?.[field] });
  }
  // The rows that hold the words of a promise kept outside the ledger, by its detail number / 台帳の外に文を置く約束の、detail の番号の行
  const of = new Map<string, Set<string>>();
  for (const side of ["base", "head"] as const) {
    if (!isObject(ledger[side])) continue;
    for (const [id, c] of Object.entries(ledger[side] as Json)) {
      if (id.startsWith("PRM-") && isObject(c) && ["active", "current"].includes(c.state) && isText(c.detail)) {
        of.set(c.detail, (of.get(c.detail) ?? new Set()).add(id));
      }
    }
  }
  if (!of.size) return out;
  // Every row with the number, in file order, rows inside rows too; a list and not a call per level, so deep JSON cannot overflow the stack
  // 番号の行を file の順にすべて、行の中の行も拾う。段ごとに呼ばず並びで歩くので、深い JSON でも stack があふれない
  const rows = (v: unknown): Map<string, Json[]> => {
    const found = new Map<string, Json[]>();
    const todo: unknown[] = [v];
    while (todo.length) {
      const x = todo.pop();
      const next = Array.isArray(x) ? x : isObject(x) ? Object.values(x) : [];
      if (isObject(x) && isText(x.id) && of.has(x.id)) {
        const list = found.get(x.id);
        if (list) list.push(x);
        else found.set(x.id, [x]);
      }
      for (let i = next.length - 1; i >= 0; i--) todo.push(next[i]);
    }
    return found;
  };
  for (const file of changed) {
    if (!file.endsWith(".json") || file.startsWith(`${dir}/`)) continue;
    const [b, h] = [rows(parse("base", file)), rows(parse("head", file))];
    for (const id of new Set([...b.keys(), ...h.keys()])) {
      const [rb, rh] = [b.get(id) ?? [], h.get(id) ?? []];
      const many = rb.length > 1 || rh.length > 1;
      for (const field of ROW) {
        const [vb, vh] = [rb.map((r) => r[field]), rh.map((r) => r[field])];
        // a row missing on one side counts as a field that is not there / 片側に無い行は、欄が無いのと同じに数える
        if (Array.from({ length: Math.max(vb.length, vh.length) }, (_, i) => eq(vb[i], vh[i])).every(Boolean)) continue;
        const of_ = [...of.get(id)!].sort();
        out.push(many ? { id, field, in: file, of: of_, many: true, before: vb, after: vh } : { id, field, in: file, of: of_, before: vb[0], after: vh[0] });
      }
    }
  }
  return out;
}

/** The lines `drift.ts --pr` prints / drift.ts --pr が出す行 */
export function followLines(r: FollowResult): string {
  const out = r.missing.map((m) => `✗ ${m.name}: ${m.needs.join(", ")} did not change with the code / コードと一緒に変わっていない（${m.files.join("・")}）`);
  out.push(...r.excused.map((e) => `- No-Change ${e}`));
  if (r.untied.length) {
    out.push(`  ${r.untied.join(", ")}: added or changed here, but no target ties it to a file; a target to the file above counts it / この枝で足したか変えたが、的でどの file とも結ばれていない。上の file と的で結べば数える`);
  }
  for (const u of r.unwritten) {
    out.push(`  ${u.name}: only the promises whose numbers are written in ${u.in} count${u.ids.length ? `; ${u.ids.join(", ")} changed here but is not written there` : ""} / 数えるのは、${u.in} に番号の書いてある約束だけ${u.ids.length ? `。${u.ids.join("・")} はこの枝で変わったが、そこに番号が無い` : ""}`);
  }
  if (r.missing.length) {
    out.push(
      "Change them in this pull request, or say why the behaviour is the same in a commit message / この PR で直すか、動きが同じ理由を commit 文に書く:",
      "  No-Change: <name> [promise|requirement|page|all]: <reason, 10 characters or more / 理由を 10 字以上>",
    );
  }
  if (r.changes.length) {
    // Infinity and -0 as JavaScript writes them; JSON would show null and 0 / Infinity と -0 は JSON では null と 0 になるので JavaScript の書き方で
    const one = (v: unknown) => (v === undefined ? "(none / 無し)" : typeof v === "number" && (!Number.isFinite(v) || Object.is(v, -0)) ? (Object.is(v, -0) ? "-0" : String(v)) : JSON.stringify(v));
    const shown = (v: unknown, many?: true) => (many ? `[${(v as unknown[]).map((x) => one(x)).join(", ")}]` : one(v));
    out.push("Promises changed here, before → after; read the words / この枝で変わった約束の、前 → 後。文を読む:");
    for (const c of r.changes) out.push(`  ${c.id} ${c.field}${c.in ? ` (${c.in}; ${c.of!.join(", ")}${c.many ? "; every row with the number, in file order / 番号の行すべて、file の順" : ""})` : ""}: ${shown(c.before, c.many)} → ${shown(c.after, c.many)}`);
  }
  out.push(`# code files ${r.looked}, not followed ${r.missing.length}, No-Change ${r.excused.length} / 見たコード ${r.looked} 本・抜け ${r.missing.length} 件・理由つき ${r.excused.length} 件`);
  return out.join("\n") + "\n";
}

/** `drift.ts --pr <base>`: 0 all followed (or mode is list), 1 something did not, 2 could not look (DataError). */
export function followMain(root: string, ref: string, configPath: string): number {
  const git = (...a: string[]): string =>
    execFileSync("git", ["-C", root, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 << 20 });
  let base: string, changed: string[], messages: string, tree: Record<Side, Set<string>>, inside: string;
  try {
    inside = git("rev-parse", "--show-prefix").trim();
    base = git("merge-base", ref, "HEAD").trim();
    changed = git("diff", "--name-only", "--no-renames", "-z", base, "HEAD").split("\0").filter(Boolean);
    messages = git("log", "--format=%B", `${base}..HEAD`);
    const files = (rev: string) => new Set(git("ls-tree", "-r", "--name-only", "-z", rev).split("\0").filter(Boolean));
    tree = { base: files(base), head: files("HEAD") };
  } catch {
    // Not looking is not a pass (a shallow clone has no merge base) / 見られないことを、そろっていると読まない
    throw new DataError(`${ref} と比べられない（浅い clone か、名が違う） / cannot compare with ${ref} (a shallow clone, or a wrong name)`);
  }
  if (inside) throw new DataError(`--root は git の木の根を指す（${inside} の中を指している） / --root must be the top of the git tree`);
  const read: ReadSide = (side, path) => (tree[side].has(path) ? git("show", `${side === "base" ? base : "HEAD"}:${path}`) : null);
  const text = read("head", configPath);
  if (text === null) throw new DataError(`${configPath} が枝の先に無い / ${configPath} is not in HEAD`);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new DataError(`${configPath} を JSON として読めない`);
  }
  const config = checkFollowConfig(raw, configPath);
  // A unit that fits no file looks at nothing for ever / どの file にも当てはまらない組は、ずっと何も見ない
  const idle = config.units.filter((u) => {
    const re = new RegExp(u.code, "u");
    return ![...tree.head, ...tree.base].some((f) => { const m = re.exec(f); return m && (u.ifFile === undefined || tree.head.has(fill(u.ifFile, m))); });
  });
  if (idle.length) throw new DataError(`${configPath} の code（と ifFile）がどの file にも当たらない: ${idle.map((u) => [u.code, u.ifFile].filter(Boolean).join(" + ")).join("・")}`);

  const r = follow(config, changed, read, messages);
  process.stdout.write(followLines(r));
  return r.missing.length && config.mode === "fail" ? 1 : 0;
}
