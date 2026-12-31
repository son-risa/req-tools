// Did the promise, the requirement and the page change with the code? Looks at what one branch changed (`drift.ts --pr <base>`).
// コードが変わった枝で、約束・要件・頁も一緒に変わったかを見る。drift.ts のほかの口は木の今を照らし、これは枝の差分だけを見る。
//
// The settings are the system's own (`.vicara/follow.json`; the fields are described at FollowConfig in types.ts and in README.md).
// It does not read whether the new text is right: that is the reviewer's to judge.
// 設定はシステムの repo が持つ。書いた中身が正しいかは読まない（査読の仕事）。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { DataError } from "./links.ts";
import type { FollowConfig, FollowNeeds, FollowUnit } from "./types.ts";

type Json = Record<string, any>;
export type Side = "base" | "head";
/** The text of a file on one side of the branch, or null when it is not there / 枝の片側の file の中身。無ければ null */
export type ReadSide = (side: Side, path: string) => string | null;
/** rows: for a promise found by textNeedsCode only because the rows with its detail number changed, the files those rows are in
 *  rows: textNeedsCode が、detail の番号の行が変わったことだけで挙げた約束の、その行のある file */
export type Finding = { name: string; files: string[]; needs: string[]; rows?: string[] };
/** untied: promises the branch added or changed that no target ties to a file; only when a promise did not follow by target
 *  unwritten: for each unit that did not follow by the named file, that file and the changed promises it does not name
 *  untied: 枝で足したか変えた約束のうち、どの file とも的で結ばれていないもの。的で見て約束の抜けがあるときだけ挙げる
 *  unwritten: 名指しの file で見て抜けた組ごとの、その file と、枝で変わったのにそこに番号の無い約束
 *  pageIds: with textNeedsPage, how many promises active in the head some page writes the number of; 0 means the page check had nothing to look at
 *  pageIds: textNeedsPage があるとき、先で有効な約束のうち、番号をどれかの頁が書いている数。0 なら頁の確かめは何も見ていない */
/** One field of a promise, or of its requirement detail row, that the branch changed; for the reviewer to read, never a failure
 *  約束か、その要件詳細の行の、枝で変わった欄 1 つ。査読する人が読むためで、抜けにはしない */
/** `before` and `after` are the values as shown, cut when long; `many`: the id has more than one row on a side, so they list each row's value in the order written
 *  before・after は出す形の値（長ければ切る）。many: 片側に同じ番号の行が 2 つ以上あるとき、行ごとの値を書いた順に並べる */
export type Change = { id: string; field: string; in?: string; of?: string[]; many?: true; before: string; after: string };
export type FollowResult = { missing: Finding[]; excused: string[]; looked: number; untied: string[]; unwritten: { name: string; in: string; ids: string[] }[]; changes: Change[]; changesError?: string; pageIds?: number };

const NEEDS = ["promise", "requirement", "page"] as const;
// Within one line: a pattern that crosses the line break takes the next line (a trailer) for the reason
// 1 行の中だけ。改行を越えると、次の行（末尾の署名）を理由と読む
const NOTE = /^No-Change:[ \t]*(\S+?)(?:[ \t]+(promise|requirement|page|code|lang|target|all))?[ \t]*:[ \t]+(\S.{9,})$/gmu;

// python の str.count と同じく、重ならない出現を数える
export function count(text: string, find: string): number {
  if (find === "") return [...text].length + 1;
  let n = 0;
  for (let i = text.indexOf(find); i !== -1; i = text.indexOf(find, i + find.length)) n++;
  return n;
}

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
  known(c, ["mode", "ledger", "textNeedsCode", "textNeedsTarget", "textNeedsPage", "targetsFindOnce", "testsStillRun", "units"], "");
  if (!["fail", "list"].includes(c.mode)) bad.push("mode（fail か list）");
  if (c.textNeedsCode !== undefined && typeof c.textNeedsCode !== "boolean") bad.push("textNeedsCode（true か false）");
  if (c.textNeedsTarget !== undefined && typeof c.textNeedsTarget !== "boolean") bad.push("textNeedsTarget（true か false）");
  if (c.textNeedsPage !== undefined && (!Array.isArray(c.textNeedsPage) || !c.textNeedsPage.length || !c.textNeedsPage.every(isRegExp))) {
    bad.push("textNeedsPage（正規表現の、空でない配列）");
  }
  if (c.targetsFindOnce !== undefined && typeof c.targetsFindOnce !== "boolean") bad.push("targetsFindOnce（true か false）");
  if (c.testsStillRun !== undefined) {
    const t = c.testsStillRun;
    const ok = isObject(t) && Object.keys(t).length > 0 && Object.values(t).every((r) => {
      if (!isObject(r) || Object.keys(r).some((k) => !["name", "file", "declared", "skip"].includes(k))) return false;
      return isRegExp(r.name) && /\(\?<title>/u.test(r.name) && isText(r.file) && isRegExp(r.skip) && isText(r.declared) && r.declared.includes("{{title}}") && isRegExp(r.declared.replaceAll("{{title}}", "x"));
    });
    if (!ok) bad.push("testsStillRun（runner の名ごとに name（(?<title>…) の組を持つ正規表現）・file（文字列）・declared（{{title}} を含む正規表現）・skip（正規表現）を持つ、空でない object）");
  }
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

/** files: the paths in the head of the branch; only textNeedsPage reads them / 枝の先の file の道。textNeedsPage だけが読む */
export function follow(config: FollowConfig, changed: string[], read: ReadSide, messages: string, files: string[] = []): FollowResult {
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
      ? canon([c.text, c.en, c.name, c.ja, c.detail, c.text_sha256, c.requirement, part ? c[part] : undefined])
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
  // A target whose file is missing or whose find is not there exactly once is broken, and a broken target is always wrong.
  // 的の file が無いか find が 1 回でないのは壊れた的。壊れた的はいつも誤りなので、No-Change では通さない
  if (config.targetsFindOnce) {
    const [, head] = bothLedgers();
    const all = changed.includes(`${dir}/mutations.json`);
    for (const t of head.targets) {
      if (!isObject(t) || !isText(t.file) || typeof t.find !== "string" || !(all || changed.includes(t.file))) continue;
      const text = read("head", t.file)?.replace(/\r\n?/gu, "\n");
      if (text === undefined || text === null || count(text, t.find) !== 1) missing.push({ name: String(t.promise), needs: ["find"], files: [t.file] });
    }
  }
  // A test that tests.json binds must still be declared in its file, and not skipped there. Only the text of the file is read.
  // tests.json が結んだ試験は、その file に宣言があり、飛ばされていないこと。見るのは file の文だけ
  if (config.testsStillRun) {
    const tests = json("head", `${dir}/tests.json`) ?? {};
    const lit = (v: string) => v.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&");
    for (const [id, t] of Object.entries<Json>(isObject(tests) ? tests : {})) {
      const r = id.startsWith("TST-") && isObject(t) && typeof t.runner === "string" && Object.hasOwn(config.testsStillRun, t.runner) ? config.testsStillRun[t.runner]! : undefined;
      const m = r && typeof t.name === "string" ? new RegExp(r.name, "u").exec(t.name) : null;
      if (!r || !m) continue;
      const file = fill(r.file, m);
      if (!changed.includes(file)) continue;
      const title = m.groups!.title!;
      // The title as written in a string literal may carry escapes / 文字列の中では、題の " や \ が逃がしてあることがある
      const re = new RegExp(r.declared.replaceAll("{{title}}", `(?:${lit(title)}|${lit(JSON.stringify(title).slice(1, -1))})`), "u");
      const skip = new RegExp(r.skip, "u");
      const lines = read("head", file)?.replace(/\r\n?/gu, "\n").split("\n") ?? [];
      // The line above counts only when it is not itself a declaration: a marker there belongs to that test
      // 1 行上は、それ自体が宣言でなければ数える（宣言の行の印は、その試験のもの）
      const any = new RegExp(r.declared.replaceAll("{{title}}", ".*"), "u");
      const live = lines.some((l, i) => re.test(l) && !skip.test(l) && !(i > 0 && !any.test(lines[i - 1]!) && skip.test(lines[i - 1]!)));
      if (!live) missing.push({ name: id, needs: ["test"], files: [file] });
    }
  }
  // The other way: what an active promise says changed, but no file a target ties to it did.
  // An added or retired promise is left to the check above; a promise no target ties is not looked at here.
  // 逆向き: 有効な約束の文が変わったのに、的で結ばれた file が 1 つも変わっていない。
  // 足した・引退した約束は上の確かめに任せる。的の無い約束はここでは見ない
  let pageIds: number | undefined;
  if (config.textNeedsCode || config.textNeedsTarget || config.textNeedsPage) {
    const [base, head] = bothLedgers();
    const inLedger = new Set(movedIds());
    // A promise whose words live in a requirement detail row (its `detail`) keeps only an English hash in the ledger,
    // so a change to the row's ja alone leaves the ledger as it was: look at the rows too.
    // 文を要件詳細の行（detail）に置く約束は、台帳には英語の hash しか持たない。行の ja だけが変わっても台帳は変わらないので、行も見る
    const { moved: byRows, stale } = detailRowsMoved(dir, changed, read, base.promises, head.promises);
    const spoke = [...new Set([...inLedger, ...byRows.keys()])].sort().filter((id) => says(base.promises[id]) && says(head.promises[id]));
    const where = (id: string) => (inLedger.has(id) ? {} : { rows: byRows.get(id)! });
    for (const id of config.textNeedsCode ? spoke : []) {
      const files = [...new Set([base, head].flatMap((l) => l.targets.filter((t) => t.promise === id && isText(t.file)).map((t) => t.file as string)))];
      if (!files.length || files.some((f) => changed.includes(f))) continue;
      const note = notes.find((n) => n.name === id && (n.need === "code" || n.need === "all"));
      if (note) excused.push(`${id} code: ${note.reason}`);
      else missing.push({ name: id, needs: ["code"], files, ...where(id) });
    }
    // The words changed but the targets that check them stayed the same: a mutant written for the old words may no longer
    // tell the new behaviour apart. The order of the targets in the file does not count.
    // 文が変わったのに、それを確かめる的が同じまま: 前の文のために書いた変異は、新しい動きを見分けないかもしれない。file の中の的の順は数えない
    if (config.textNeedsTarget) {
      const mine = (l: Ledger, id: string) => [...new Set(l.targets.filter((t) => isObject(t) && t.promise === id).map((t) => canon([t])))].sort().join("\n");
      for (const id of spoke) {
        const before = mine(base, id);
        if (!before || before !== mine(head, id)) continue;
        const note = notes.find((n) => n.name === id && (n.need === "target" || n.need === "all"));
        if (note) excused.push(`${id} target: ${note.reason}`);
        else missing.push({ name: id, needs: ["target"], files: [`${dir}/mutations.json`], ...where(id) });
      }
    }
    // The words changed but no page that writes the number did: the page may still say the old words. One changed page
    // is enough; a translation left behind is for the translation check. A page that does not write the number is not looked at.
    // 文が変わったのに、その番号を書いた頁が 1 つも変わっていない: 頁は前の文のままかもしれない。変わった頁は 1 つでよい
    // （訳の遅れは訳の確かめに任せる）。番号を書いていない頁は見ない
    if (config.textNeedsPage) {
      const res = config.textNeedsPage.map((p) => new RegExp(p, "u"));
      const pages = files.filter((f) => res.some((re) => re.test(f))).sort();
      const texts = new Map<string, string>();
      const text = (f: string) => texts.get(f) ?? (texts.set(f, read("head", f) ?? ""), texts.get(f)!);
      // another repo's promise is written `<repo>:PRM-n` (ledger.md) / ほかの repo の約束は `<repo>:PRM-n` と書く
      const writes = (id: string) => new RegExp(`(?<![\\w:-])${id}(?!\\d)`, "u");
      // How many active promises some page names: 0 means a green run here looked at nothing / 番号を頁が書いている有効な約束の数。0 なら緑でも何も見ていない
      pageIds = Object.keys(head.promises).filter((id) => says(head.promises[id]) && pages.some((f) => writes(id).test(text(f)))).length;
      for (const id of spoke) {
        const named = writes(id);
        const at = pages.filter((f) => named.test(text(f)));
        if (!at.length || at.some((f) => changed.includes(f))) continue;
        const note = notes.find((n) => n.name === id && (n.need === "page" || n.need === "all"));
        if (note) excused.push(`${id} page: ${note.reason}`);
        else missing.push({ name: id, needs: ["page"], files: at, ...where(id) });
      }
    }
    // The English is the source: a row whose en changed while its ja stayed has a stale translation /
    // 英語が元。en が変わり ja が同じままの行は、訳が古い
    for (const [id, rows] of [...(config.textNeedsCode ? stale : [])].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const note = notes.find((n) => n.name === id && (n.need === "lang" || n.need === "all"));
      if (note) excused.push(`${id} lang: ${note.reason}`);
      else missing.push({ name: id, needs: ["lang"], files: rows, rows });
    }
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
  // The before → after lines only inform: if making them fails, say so and keep the result / 前 → 後の行は知らせるだけ。作れなくても結果は変えず、そう書く
  try {
    return { missing, excused, looked, untied, unwritten, changes: changes(read, dir, changed, says), ...(pageIds === undefined ? {} : { pageIds }) };
  } catch (e) {
    return { missing, excused, looked, untied, unwritten, changes: [], changesError: e instanceof Error ? e.message : String(e), ...(pageIds === undefined ? {} : { pageIds }) };
  }
}

/** The promises, active on both sides with the same detail number, whose rows with that number changed a text field
 *  (ja, en, text) in a changed JSON file outside the ledger, with those files. Only a file that holds rows of the number on both
 *  sides counts, so a row copied into a file, moved to another or removed is no change here. A file that is not JSON on a side has no rows there.
 *  両側で有効で detail の番号が同じ約束のうち、台帳の外の変わった JSON の file で、その番号の行の文の欄（ja・en・text）が変わったものと、その file。
 *  両側にその番号の行を持つ file だけを数え、写した・よそへ移した・消した行はここでは変化とみない。片側で JSON でない file は、その側に行が無いとみる */
/** stale: of those, the promises with a row held once on each side of a file whose en changed while its ja (both text) stayed, with those files
 *  stale: そのうち、file の両側に 1 行ずつ在り、en が変わって ja（両側とも文字列）が同じままの行を持つ約束と、その file */
function detailRowsMoved(dir: string, changed: string[], read: ReadSide, base: Json, head: Json): { moved: Map<string, string[]>; stale: Map<string, string[]> } {
  const holds = (c: unknown): c is Json => isObject(c) && isText(c.detail) && ["active", "current"].includes(c.state);
  const of = new Map<string, string[]>();
  for (const [id, c] of Object.entries(head)) {
    if (id.startsWith("PRM-") && holds(c) && holds(base[id]) && base[id].detail === c.detail) of.set(c.detail, [...(of.get(c.detail) ?? []), id]);
  }
  const out = new Map<string, string[]>();
  const stale = new Map<string, string[]>();
  if (!of.size) return { moved: out, stale };
  // Every row with one of the numbers, at any depth, in the order written / 番号の行を、深さを問わず書いた順に
  const rows = (side: Side, file: string): Map<string, unknown[]> => {
    const found = new Map<string, unknown[]>();
    let v: unknown;
    try {
      const text = read(side, file);
      if (text === null) return found;
      v = JSON.parse(text);
    } catch {
      return found;
    }
    const todo: unknown[] = [v];
    while (todo.length) {
      const x = todo.pop();
      if (Array.isArray(x)) for (let i = x.length - 1; i >= 0; i--) todo.push(x[i]);
      else if (isObject(x)) {
        if (isText(x.id) && of.has(x.id)) found.set(x.id, [...(found.get(x.id) ?? []), ROW.map((f) => x[f])]);
        for (const w of Object.values(x).reverse()) todo.push(w);
      }
    }
    return found;
  };
  for (const file of changed) {
    if (!file.endsWith(".json") || file.startsWith(`${dir}/`)) continue;
    const [b, h] = [rows("base", file), rows("head", file)];
    // The distinct words of the rows, in a fixed order, so the order of rows that repeat a number is no change /
    // 行の文の違うものだけを決まった順に並べる。同じ番号の行の並びが変わっても変化とみない
    const kinds = (l: unknown[]): string => [...new Set(l.map((r) => canon([r])))].sort().join("\n");
    for (const detail of new Set([...b.keys(), ...h.keys()])) {
      const [bb, hh] = [b.get(detail), h.get(detail)];
      // Only a row held on both sides of this file was edited; a row copied in, moved away or removed is left to the other checks /
      // この file の両側に在る行だけを直したとみる。写した・よそへ移した・消した行は、ほかの確かめに任せる
      if (bb === undefined || hh === undefined) continue;
      if (kinds(bb) === kinds(hh)) continue;
      for (const id of of.get(detail)!) out.set(id, [...(out.get(id) ?? []), file]);
      // ROW is [ja, en, text] / ROW の並びは ja・en・text
      const [[bj, be]] = bb as unknown[][];
      const [[hj, he]] = hh as unknown[][];
      if (bb.length === 1 && hh.length === 1 && isText(bj) && isText(hj) && isText(be) && isText(he) && bj === hj && be !== he) {
        for (const id of of.get(detail)!) stale.set(id, [...(stale.get(id) ?? []), file]);
      }
    }
  }
  return { moved: out, stale };
}

// The ledger fields that say what a promise is; a check name or a date is left out / 約束が何かを言う欄。試験の名や日付は出さない
const SAYS = ["state", "text", "en", "name", "ja", "detail", "text_sha256", "requirement"];
// The text fields of a requirement detail row / 要件詳細の行の文の欄
const ROW = ["ja", "en", "text"];

// JSON read keeping what JSON.parse loses: the order of keys as written (JSON.parse puts keys like "2" first), -0 and Infinity
// JSON.parse がなくすものを残して読む: 書いた順の鍵（JSON.parse は "2" のような鍵を先にする）、-0、Infinity
type Node = null | boolean | number | string | Node[] | Obj;
type Obj = { o: [string, Node][] };
const isObj = (n: unknown): n is Obj => !!n && typeof n === "object" && !Array.isArray(n);
// The value of a key as JSON.parse reads it: the last one written / JSON.parse と同じく、同じ鍵は後に書いた値
const get = (n: Node | undefined, key: string): Node | undefined => {
  if (!isObj(n)) return undefined;
  for (let i = n.o.length - 1; i >= 0; i--) if (n.o[i][0] === key) return n.o[i][1];
  return undefined;
};
// The entries JSON.parse keeps (the last of a repeated key), in the order written / JSON.parse が残す組（同じ鍵は最後）を書いた順に
const entries = (n: Obj): [string, Node][] => {
  const last = new Map<string, number>();
  n.o.forEach(([k], i) => last.set(k, i));
  return last.size === n.o.length ? n.o : n.o.filter(([k], i) => last.get(k) === i);
};

/** Text that is not JSON throws, as JSON.parse does; one level at a time in a list, so deep JSON cannot overflow the stack
 *  JSON でなければ JSON.parse と同じく投げる。段ごとに呼ばず並びで読むので、深い JSON でも stack があふれない */
export function ordered(text: string): Node {
  JSON.parse(text);
  let i = 0;
  const ws = () => { while (" \t\n\r".includes(text[i] ?? "x")) i++; };
  const str = (): string => {
    const s = i++;
    while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    return JSON.parse(text.slice(s, ++i));
  };
  const SCALAR = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
  const open: { n: Node[] | Obj; key?: string }[] = [];
  let root: Node = null;
  const put = (v: Node) => {
    const top = open.at(-1);
    if (!top) root = v;
    else if (Array.isArray(top.n)) top.n.push(v);
    else { top.n.o.push([top.key!, v]); top.key = undefined; }
  };
  for (;;) {
    ws();
    const c = text[i];
    const top = open.at(-1);
    if (c === ",") { i++; continue; }
    if (c === "]" || c === "}") { i++; open.pop(); if (!open.length) return root; continue; }
    if (top && !Array.isArray(top.n) && top.key === undefined) { top.key = str(); ws(); i++; continue; }
    if (c === "[" || c === "{") { i++; const n: Node[] | Obj = c === "[" ? [] : { o: [] }; put(n); open.push({ n }); continue; }
    if (c === '"') put(str());
    else {
      SCALAR.lastIndex = i;
      const t = SCALAR.exec(text)![0];
      i += t.length;
      put(t === "true" ? true : t === "false" ? false : t === "null" ? null : Number(t));
    }
    if (!open.length) return root;
  }
}

const num = (n: number): string => (Object.is(n, -0) ? "-0" : Number.isFinite(n) ? String(n) : n > 0 ? "Infinity" : "-Infinity");
const leaf = (n: Node | undefined): string =>
  n === undefined ? "(none / 無し)" : typeof n === "number" ? num(n) : JSON.stringify(n);

/** A key for each value that is equal when the values are: -0 and Infinity kept, the order of keys ignored. Every container
 *  is keyed once, from the inside out, so rows inside rows cost no more than the file.
 *  値が等しいときに等しい鍵。-0 と Infinity は区別し、鍵の順は見ない。入れ物ごとに内から 1 回だけ作るので、行の中の行があっても file の大きさで済む */
function keys(root: Node): (n: Node | undefined) => string {
  const memo = new WeakMap<object, string>();
  const key = (n: Node | undefined): string => (n !== null && typeof n === "object" ? memo.get(n)! : n === undefined ? "u" : `${typeof n}:${leaf(n)}`);
  const todo: [Node, boolean][] = [[root, false]];
  while (todo.length) {
    const [n, done] = todo.pop()!;
    if (n === null || typeof n !== "object" || memo.has(n)) continue;
    const kids = Array.isArray(n) ? n : entries(n).map(([, v]) => v);
    if (!done) {
      todo.push([n, true]);
      for (const k of kids) todo.push([k, false]);
      continue;
    }
    const body = Array.isArray(n)
      ? `[${n.map(key).join(",")}]`
      : `{${entries(n).map(([k, v]) => `${JSON.stringify(k)}:${key(v)}`).sort().join(",")}}`;
    memo.set(n, createHash("sha256").update(body).digest("hex"));
  }
  return key;
}

/** One key for a list of values: the text JSON.stringify writes, with the keys inside each object sorted, so it is equal
 *  when the values are and the order of keys is ignored. The text is written from a list, not by recursion, and
 *  JSON.stringify sees only single values, so deep JSON overflows no stack on any Node (a nested stringify can).
 *  値の並びの鍵。JSON.stringify が書く文を、オブジェクトの中の鍵を並べて書く。値が等しいときに等しく、鍵の順は見ない。
 *  再帰でなく並びで書き、JSON.stringify には 1 つの値しか渡さないので、どの Node でも深い JSON で stack があふれない */
function canon(v: unknown[]): string {
  let out = "";
  // [text to write, or null and a value to write] / [書く字、または null と書く値]
  const todo: [string | null, unknown][] = [[null, v]];
  while (todo.length) {
    const [t, x] = todo.pop()!;
    if (t !== null) out += t;
    else if (Array.isArray(x)) {
      todo.push(["]", 0]);
      for (let k = x.length - 1; k >= 0; k--) { todo.push([null, x[k] === undefined ? null : x[k]]); if (k) todo.push([",", 0]); }
      todo.push(["[", 0]);
    } else if (x !== null && typeof x === "object") {
      const e = Object.entries(x).filter(([, y]) => y !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      todo.push(["}", 0]);
      for (let k = e.length - 1; k >= 0; k--) { todo.push([null, e[k][1]]); todo.push([`${JSON.stringify(e[k][0])}:`, 0]); if (k) todo.push([",", 0]); }
      todo.push(["{", 0]);
    } else out += JSON.stringify(x);
  }
  return out;
}

// The most characters shown for one value, and for one line of rows / 1 つの値、1 行の行の並びで出す字の上限
const CUT = 2000;
const CUT_LINE = 8000;
const CUT_NOTE = " … (cut / 以下略)";

/** A value as written, -0 and Infinity as JavaScript writes them, cut at `cut` characters / 値を書いたとおりに。-0 と Infinity は JavaScript の書き方で。cut 字で切る */
function shown(n: Node | undefined, cut = CUT): string {
  if (n === null || typeof n !== "object") { const t = leaf(n); return t.length > cut ? t.slice(0, cut) + CUT_NOTE : t; }
  let out = "";
  const todo: (Node | { t: string })[] = [n];
  const isTok = (x: unknown): x is { t: string } => isObj(x) && !("o" in x);
  while (todo.length && out.length <= cut) {
    const x = todo.pop()!;
    if (isTok(x)) out += x.t;
    else if (Array.isArray(x)) {
      todo.push({ t: "]" });
      for (let k = x.length - 1; k >= 0; k--) { todo.push(x[k]); if (k) todo.push({ t: "," }); }
      todo.push({ t: "[" });
    } else if (isObj(x)) {
      const e = entries(x);
      todo.push({ t: "}" });
      for (let k = e.length - 1; k >= 0; k--) { todo.push(e[k][1]); todo.push({ t: `${JSON.stringify(e[k][0])}:` }); if (k) todo.push({ t: "," }); }
      todo.push({ t: "{" });
    } else out += leaf(x);
  }
  return out.length > cut || todo.length ? out.slice(0, cut) + CUT_NOTE : out;
}

/** Before and after of what the changed promises say, so a reviewer reads the words and not only the numbers.
 *  A ledger that is not there or not JSON shows nothing here; the checks that need it still stop on it.
 *  変わった約束の前と後の文。番号だけでなく文を査読で読めるようにする。台帳が無い・読めないときはここに何も出さない（要る確かめは別に止まる） */
function changes(read: ReadSide, dir: string, changed: string[], says: (c: Json | undefined) => string): Change[] {
  // A file git cannot give (too big, a submodule) or that is not JSON shows as not there; these lines only inform
  // git が出せない file（大きすぎる・submodule）や JSON でない file は無いものとして出す。ここの行は知らせるだけ
  const parse = (side: Side, path: string): { plain: any; tree: Node } | undefined => {
    try {
      const text = read(side, path);
      return text === null ? undefined : { plain: JSON.parse(text), tree: ordered(text) };
    } catch {
      return undefined;
    }
  };
  const ledger = { base: parse("base", `${dir}/promises.json`), head: parse("head", `${dir}/promises.json`) };
  if (!isObject(ledger.head?.plain)) return [];
  const key = { base: keys(ledger.base?.tree ?? null), head: keys(ledger.head.tree) };
  const card = (side: Side, id: string): Json | undefined => {
    const p = ledger[side]?.plain;
    return isObject(p) && isObject(p[id]) ? p[id] : undefined;
  };
  const out: Change[] = [];
  const ids = new Set([...Object.keys(isObject(ledger.base?.plain) ? ledger.base!.plain : {}), ...Object.keys(ledger.head.plain)]);
  for (const id of ids) {
    // A promise that holds on neither side says nothing now / どちらの側でも有効でない約束は、いま何も言っていない
    if (!id.startsWith("PRM-") || (says(card("base", id)) === "" && says(card("head", id)) === "")) continue;
    const [b, h] = [card("base", id) && get(ledger.base!.tree, id), card("head", id) && get(ledger.head.tree, id)];
    for (const field of SAYS) {
      const [vb, vh] = [get(b, field), get(h, field)];
      if (key.base(vb) !== key.head(vh)) out.push({ id, field, before: shown(vb), after: shown(vh) });
    }
  }
  // The rows that hold the words of a promise kept outside the ledger, by its detail number / 台帳の外に文を置く約束の、detail の番号の行
  const of = new Map<string, Set<string>>();
  for (const side of ["base", "head"] as const) {
    const p = ledger[side]?.plain;
    if (!isObject(p)) continue;
    for (const [id, c] of Object.entries(p as Json)) {
      if (id.startsWith("PRM-") && isObject(c) && ["active", "current"].includes(c.state) && isText(c.detail)) {
        of.set(c.detail, (of.get(c.detail) ?? new Set()).add(id));
      }
    }
  }
  if (!of.size) return out;
  // Every row with the number, in the order written, rows inside rows too / 番号の行を書いた順にすべて、行の中の行も拾う
  const rows = (v: Node): Map<string, Obj[]> => {
    const found = new Map<string, Obj[]>();
    const todo: Node[] = [v];
    while (todo.length) {
      const x = todo.pop()!;
      const next = Array.isArray(x) ? x : isObj(x) ? entries(x).map(([, w]) => w) : [];
      const id = get(x, "id");
      if (isObj(x) && isText(id) && of.has(id)) {
        const list = found.get(id);
        if (list) list.push(x);
        else found.set(id, [x]);
      }
      for (let i = next.length - 1; i >= 0; i--) todo.push(next[i]);
    }
    return found;
  };
  for (const file of changed) {
    if (!file.endsWith(".json") || file.startsWith(`${dir}/`)) continue;
    const [pb, ph] = [parse("base", file), parse("head", file)];
    const [kb, kh] = [keys(pb?.tree ?? null), keys(ph?.tree ?? null)];
    const [b, h] = [pb ? rows(pb.tree) : new Map<string, Obj[]>(), ph ? rows(ph.tree) : new Map<string, Obj[]>()];
    for (const id of new Set([...b.keys(), ...h.keys()])) {
      const [rb, rh] = [b.get(id) ?? [], h.get(id) ?? []];
      const many = rb.length > 1 || rh.length > 1;
      for (const field of ROW) {
        const [vb, vh] = [rb.map((r) => get(r, field)), rh.map((r) => get(r, field))];
        // a row missing on one side counts as a field that is not there / 片側に無い行は、欄が無いのと同じに数える
        if (Array.from({ length: Math.max(vb.length, vh.length) }, (_, i) => kb(vb[i]) === kh(vh[i])).every(Boolean)) continue;
        const of_ = [...of.get(id)!].sort();
        const list = (vs: (Node | undefined)[]): string => {
          let s = "[";
          for (const [i, x] of vs.entries()) {
            if (s.length > CUT_LINE) return `${s}${CUT_NOTE} (${vs.length} rows / 行)]`;
            s += (i ? ", " : "") + shown(x);
          }
          return s + "]";
        };
        out.push(many ? { id, field, in: file, of: of_, many: true, before: list(vb), after: list(vh) } : { id, field, in: file, of: of_, before: shown(vb[0]), after: shown(vh[0]) });
      }
    }
  }
  return out;
}

/** At most this many before → after lines are printed / 前 → 後の行は、これだけまで出す */
const CUT_CHANGES = 500;

/** A name from the branch, with control characters, quotes and backslashes escaped so it cannot start a line of its own / 枝から来た名。制御文字・引用符・逆斜線を書き換え、自分で行を始められないようにする */
function plain(s: string): string {
  return JSON.stringify(s).slice(1, -1);
}

/** The promise numbers that share a row, cut at CUT characters / 行を共にする約束の番号。CUT 字で切る */
function ids(of: string[]): string {
  let s = "";
  for (const [i, id] of of.entries()) {
    if (s.length > CUT) return `${s}${CUT_NOTE} (${of.length} promises / 約束)`;
    s += (i ? ", " : "") + plain(id);
  }
  return s;
}

/** The lines `drift.ts --pr` prints / drift.ts --pr が出す行 */
export function followLines(r: FollowResult): string {
  const out = r.missing.map((m) =>
    m.needs[0] === "lang"
      ? `✗ ${m.name}: the en of the row with its detail number changed but its ja did not (${m.files.join(", ")}) / detail の番号の行の en が変わったのに ja が同じまま（${m.files.join("・")}）。` +
        `Update the ja, or if the ja already says the same: No-Change: ${m.name} lang: <reason> / ja を直すか、ja がすでに同じ意味なら No-Change: ${m.name} lang: <理由>`
      : m.needs[0] === "test"
      ? `✗ ${m.name}: its test is no longer declared in ${m.files.join(", ")}, or is skipped there, so it would stop running / 試験が ${m.files.join("・")} にもう宣言されていないか、飛ばす印が付いている。回らなくなる。` +
        `Fix the test or tests.json; No-Change does not excuse it / 試験か tests.json を直す。No-Change では通らない`
      : m.needs[0] === "find"
      ? `✗ ${m.name}: a target's find is not in its file exactly once (${m.files.join(", ")}), or the file is missing / 的の find が ${m.files.join("・")} にちょうど 1 回でない（か file が無い）。` +
        `Fix the target; No-Change does not excuse it / 的を直す。No-Change では通らない`
      : m.needs[0] === "target"
      ? `✗ ${m.name}: the promise changed${m.rows ? ` (the rows with its detail number in ${m.rows.join(", ")}; ja counts too)` : ""}, but its targets in ${m.files.join(", ")} did not; a target written for the old words may miss the new behaviour / 約束が変わったのに${m.rows ? `（${m.rows.join("・")} の detail の番号の行。ja も数える）` : ""}、${m.files.join("・")} のその約束の的が同じまま。前の文の的は、新しい動きを見逃すかもしれない。` +
        `If the targets already tell the new behaviour apart: No-Change: ${m.name} target: <reason> / 的がすでに新しい動きを見分けるなら No-Change: ${m.name} target: <理由>`
      : m.needs[0] === "code"
      ? `✗ ${m.name}: the promise changed${m.rows ? ` (the rows with its detail number in ${m.rows.join(", ")}; ja counts too)` : ""}, but no file a target ties to it did / 約束が変わったのに${m.rows ? `（${m.rows.join("・")} の detail の番号の行。ja も数える）` : ""}、的で結ばれた file が 1 つも変わっていない（${m.files.join("・")}）。` +
        `If only the wording or a translation was fixed and the behaviour is the same: No-Change: ${m.name} code: <reason> / 文か訳を直しただけで動きが同じなら No-Change: ${m.name} code: <理由>`
      : m.needs[0] === "page" && /^PRM-\d+$/u.test(m.name)
      ? `✗ ${m.name}: the promise changed${m.rows ? ` (the rows with its detail number in ${m.rows.join(", ")}; ja counts too)` : ""}, but no page that writes its number did (${m.files.join(", ")}) / 約束が変わったのに${m.rows ? `（${m.rows.join("・")} の detail の番号の行。ja も数える）` : ""}、その番号を書いた頁が 1 つも変わっていない（${m.files.join("・")}）。` +
        `If the pages already say the same: No-Change: ${m.name} page: <reason> / 頁がすでに同じことを言っているなら No-Change: ${m.name} page: <理由>`
      : `✗ ${m.name}: ${m.needs.join(", ")} did not change with the code / コードと一緒に変わっていない（${m.files.join("・")}）`);
  out.push(...r.excused.map((e) => `- No-Change ${e}`));
  if (r.untied.length) {
    out.push(`  ${r.untied.join(", ")}: added or changed here, but no target ties it to a file; a target to the file above counts it / この枝で足したか変えたが、的でどの file とも結ばれていない。上の file と的で結べば数える`);
  }
  for (const u of r.unwritten) {
    out.push(`  ${u.name}: only the promises whose numbers are written in ${u.in} count${u.ids.length ? `; ${u.ids.join(", ")} changed here but is not written there` : ""} / 数えるのは、${u.in} に番号の書いてある約束だけ${u.ids.length ? `。${u.ids.join("・")} はこの枝で変わったが、そこに番号が無い` : ""}`);
  }
  if (r.pageIds === 0) {
    out.push("  No page that fits textNeedsPage writes the number of an active promise, so the page check looked at nothing / textNeedsPage に当たる頁に、有効な約束の番号が 1 つも無い。頁の確かめは何も見ていない");
  }
  if (r.missing.length) {
    out.push(
      "Change them in this pull request, or say why the behaviour is the same in a commit message / この PR で直すか、動きが同じ理由を commit 文に書く:",
      "  No-Change: <name> [promise|requirement|page|code|lang|target|all]: <reason, 10 characters or more / 理由を 10 字以上>",
    );
  }
  if (r.changes.length) {
    out.push("Promises changed here, before → after; read the words / この枝で変わった約束の、前 → 後。文を読む:");
    for (const c of r.changes.slice(0, CUT_CHANGES)) out.push(`  ${plain(c.id)} ${c.field}${c.in ? ` (${plain(c.in)}; ${ids(c.of!)}${c.many ? "; every row with the number, in file order / 番号の行すべて、file の順" : ""})` : ""}: ${c.before} → ${c.after}`);
    if (r.changes.length > CUT_CHANGES) out.push(`  … ${r.changes.length - CUT_CHANGES} more lines not shown (cut / 以下略)`);
  }
  if (r.changesError) {
    out.push(`  (the before → after lines could not be made: ${r.changesError} / 前 → 後の行を作れなかった)`);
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

  // A page pattern that fits no file looks at nothing for ever / どの file にも当てはまらない頁の型は、ずっと何も見ない
  const idlePages = (config.textNeedsPage ?? []).filter((p) => ![...tree.head].some((f) => new RegExp(p, "u").test(f)));
  if (idlePages.length) throw new DataError(`${configPath} の textNeedsPage がどの file にも当たらない: ${idlePages.join("・")}`);

  const r = follow(config, changed, read, messages, [...tree.head]);
  process.stdout.write(followLines(r));
  return r.missing.length && config.mode === "fail" ? 1 : 0;
}
