// Which mutation targets need a run today (2026-12-28): all of them, only the ones that changed, or none. Asked for every repository that
// has a ledger, so nothing about one repository is written here; the ledger, the kept results and git say everything.
// 変異試験の的を今日走らせるか（2026-12-28）: 全部・変わった的だけ・走らせない。台帳の在るどの repo にも使うので、どれか 1 つの repo の
// 事情はここに書かない。台帳・残した結果・git だけから決める。

/** `key` is the ledger's own key (what `run-mutation.ts --only-keys` takes); `kept` is the key made from the content (what the results use)
 *  `key` は台帳の鍵（`run-mutation.ts --only-keys` が受ける）、`kept` は中身から作った鍵（結果の file が使う） */
export interface DueTarget { key: string; kept: string; files: string[]; anyTest: boolean }
export interface Since { files: Set<string>; known: Set<string> }
export interface Due { mode: "full" | "partial" | "none"; why: "no_full" | "share" | "days" | "changed" | "since" | "nothing"; keys: string[]; changed: number; total: number; days: number }

/** All targets run when this many percent changed, or after this many days with at least one change
 *  全部を走らせるのは、この % 以上が変わったとき、または、1 本でも変わっていてこの日数がたったとき */
export const LIMITS = { percent: 10, days: 7 };

const CODE = /\.(m?[jt]sx?|cjs|rs|swift|py|sh)$/;
export const isTestFile = (f: string): boolean => CODE.test(f) && /(^|\/)(tests?|\w*Tests?|__tests__)\/|(^|\/)test[_-]|[._-]tests?\.\w+$|Tests?\.swift$/.test(f);
/** Quotes and backquotes are written with a backslash in the source, not in the ledger / 引用符は、元の file では \ が付き、台帳では付かない */
const plain = (s: string): string => s.replace(/\\(.)/gs, "$1");

/**
 * The files that hold a test, found from its ledger row. Empty when none is found.
 * 試験の在る file を、台帳の行から探す。見つからなければ空。
 * In order: the row's own `file`; the name of a test file written in the test's name; the module path of a Rust test, with the file that
 * holds the function when that is another one (a macro puts shared tests into several modules); the function's name;
 * the test's name in a test file, whole or else its longest part (a name can be put together from parts when the tests run).
 * 順に: 行の `file`・試験の名に書いてある試験の file の名・Rust の試験の module の道（関数が別の file に在れば、その file も。共有の試験は
 * macro が複数の module に展開する）・関数の名・試験の file の中の試験の名（全体、無ければいちばん長い部分。名は、走るときに部分から
 * 組み立てられることがある）。
 */
export function testFiles(row: { name?: string; file?: string }, files: string[], read: (f: string) => string): string[] {
  if (row.file) return [row.file];
  const name = row.name ?? "";
  const words = name.match(/[\w.-]+\.(?:m?[jt]sx?|cjs|py|sh)\b/g) ?? [];
  const named = files.filter((f) => isTestFile(f) && words.some((w) => f === w || f.endsWith("/" + w)));
  if (named.length) return named;
  if (/^\w+(?:(?:::|\/)\w+)*$/.test(name)) {
    const parts = name.split(/::|\//), fn = parts.pop() as string;
    const def = new RegExp(`\\b(?:fn|func|def|function)\\s+${fn}\\b`), holds = (f: string): boolean => CODE.test(f) && def.test(read(f));
    for (let n = name.includes("::") ? parts.length : 0; n >= 1; n--) {
      const p = parts.slice(0, n).join("/");
      const at = files.filter((f) => [`src/${p}.rs`, `src/${p}/mod.rs`, `tests/${p}.rs`].some((x) => f === x || f.endsWith("/" + x)));
      if (at.length) return at.some(holds) ? at : [...at, ...files.filter(holds)];
    }
    const at = files.filter(holds);
    if (at.length) return at;
  }
  const whole = plain(name);
  const pieces = [whole, ...whole.split(/: | > /).sort((a, b) => b.length - a.length)].filter((s) => s.length >= 4);
  for (const s of pieces) {
    const at = files.filter((f) => isTestFile(f) && plain(read(f)).includes(s));
    if (at.length) return at;
  }
  return [];
}

/** The targets that changed: see `decide` / 変わった的。数え方は `decide` に書いた */
const changedTargets = (targets: DueTarget[], s: Since): DueTarget[] => {
  const anyTest = [...s.files].some(isTestFile);
  return targets.filter((t) => !s.known.has(t.kept) || t.files.some((f) => s.files.has(f)) || (t.anyTest && anyTest));
};

/** For a pull request: only what changed since its base, however many, with no full run to compare with
 *  PR のため: 元の版から変わった的だけ。何本でも全部には広げず、通しの走行とも比べない */
export function decideSince(targets: DueTarget[], since: Since): Due {
  const keys = changedTargets(targets, since).map((t) => t.key);
  return { mode: keys.length ? "partial" : "none", why: "since", keys, changed: keys.length, total: targets.length, days: 0 };
}

/**
 * The rule. `full` is what changed since the last full run (null: no full run to compare with), `last` since the version judged last.
 * 決まり。`full` は最後の通しの走行からの変わり（null は比べる通しが無い）、`last` は前に判じた版からの変わり。
 * A target changed when its file changed, a file of a test it names changed, or the target itself is not among the known ones. A target
 * whose test file was not found counts as changed when any test file changed.
 * 的が変わったと数えるのは、的の file・的が名指す試験の file が変わったときと、的そのものが知っている的の中に無いとき。試験の file が
 * 見つからなかった的は、試験の file が 1 つでも変わったら変わったと数える。
 */
export function decide(targets: DueTarget[], full: Since | null, last: Since, days: number): Due {
  const touched = (s: Since): DueTarget[] => changedTargets(targets, s);
  const total = targets.length, changed = full ? touched(full).length : total;
  const due = (mode: Due["mode"], why: Due["why"], ts: DueTarget[]): Due => ({ mode, why, keys: ts.map((t) => t.key), changed, total, days });
  if (total === 0) return due("none", "nothing", []);
  if (!full) return due("full", "no_full", targets);
  if (changed * 100 >= total * LIMITS.percent) return due("full", "share", targets);
  if (days >= LIMITS.days && changed > 0) return due("full", "days", targets);
  const now = touched(last);
  return now.length ? due("partial", "changed", now) : due("none", "nothing", []);
}
