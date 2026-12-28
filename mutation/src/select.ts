// Choosing which targets to apply (P1 of the plan to retire the Python harness, 2026-10-05). The Python harness's `--changed`, `-k` and `--list`.
// 当てる的を選ぶ（Python の器を退かせる計画の P1、2026-10-05）。Python の器の `--changed`・`-k`・`--list` にあたる。
//
// Narrowing by the diff has two layers:
// 差分で絞るのは 2 層:
//   generic   targets whose file the diff touched, and targets new since the ref's ledger (when the old ledger cannot be read, every target is new:
//             never fall to the side that drops checks)
//   汎用      差分が触った file を狙う的と、ref の版の台帳に無い（新しく足した・書き換えた）的。古い台帳が読めなければ全部を新しいとみなす
//             （見張りを減らす側に倒さない）
//   declared  the target repo's own narrowing (`target.json` `narrow.cmd`), which may read its tests in their own language (ratchet's contract
//             tests are Python, and a TypeScript core with no dependencies cannot parse Python). When declared it replaces the generic layer.
//             If it fails or names a key the ledger does not have, everything is applied (do not narrow by guessing)
//   宣言      対象の repo 自身の絞り（`target.json` の `narrow.cmd`）。試験をその試験の言語で読んでよい（ratchet の契約試験は Python で、
//             依存なしの TypeScript の芯は Python を読めない）。宣言があれば汎用の層の代わりに使う。
//             落ちたり、台帳に無い鍵を出したりしたら、全件を当てる（推測で絞らない）
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { keptKey, type Row as KeptRow } from "./mutation-results.ts";
import { loadLedger } from "./runner.ts";

type Row = { file: string; key?: string; expect_red: string[] };

/** Files the diff `ref...HEAD` touched, or null when git cannot tell (the caller applies everything)
 *  差分 `ref...HEAD` が触った file。git が答えられなければ null（呼ぶ側は全件を当てる） */
export function touchedFiles(repo: string, ref: string): string[] | null {
  const r = spawnSync("git", ["-C", repo, "diff", "--name-only", `${ref}...HEAD`], { encoding: "utf-8", maxBuffer: 1 << 28 });
  if (r.status !== 0) return null;
  return r.stdout.split("\n").filter((x) => x.trim());
}

/** The targets the ledger held at `ref`, read by the same reader as today's (`loadLedger`): amate's rows are translated (their key is
 *  called `id`), and a row without a key gets one from its content. Null when that version has no readable ledger there
 *  `ref` の版の台帳の的。いまの台帳と同じ読み手（`loadLedger`）で読む: amate の行は訳され（鍵の名は `id`）、鍵の無い行は中身から鍵が
 *  付く。その版のそこに読める台帳が無ければ null */
export function rowsAt(repo: string, ref: string, ledgerDir: string): KeptRow[] | null {
  const tmp = mkdtempSync(join(tmpdir(), "ratchet-ledger-at-"));
  try {
    const dir = relative(repo, resolve(repo, ledgerDir)).split(sep).join("/");
    const m = spawnSync("git", ["-C", repo, "show", `${ref}:./${dir}/mutations.json`], { encoding: "utf-8", maxBuffer: 1 << 28 });
    if (m.status !== 0) return null;
    writeFileSync(join(tmp, "mutations.json"), m.stdout);
    for (const f of ["target.json", "runners.json", "tests.json"]) {   // an older version may lack one / 古い版には無いことがある
      const r = spawnSync("git", ["-C", repo, "show", `${ref}:./${dir}/${f}`], { encoding: "utf-8", maxBuffer: 1 << 28 });
      if (r.status === 0) writeFileSync(join(tmp, f), r.stdout);
    }
    return loadLedger(repo, tmp).mutations as unknown as KeptRow[];
  } catch { return null; } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** Keys of the ledger at `ref`, or null when it cannot be read. A key kept by hand can stay while its target is rewritten: with `now`
 *  (today's rows), a key whose content differs is left out, so the rewritten target counts as new
 *  `ref` の版の台帳の鍵。読めなければ null。手で付けた鍵は、的を書き換えても同じままのことがある: `now`（いまの行）を渡すと、中身の違う
 *  鍵は外すので、書き換えた的は新しい的と数える */
export function keysAt(repo: string, ref: string, ledgerDir: string, now: { key?: string }[] = []): Set<string> | null {
  const old = rowsAt(repo, ref, ledgerDir);
  if (!old) return null;
  const is = new Map(now.map((m) => [m.key, keptKey(m as KeptRow)]));
  return new Set(old.filter((m) => !is.has(m.key as string) || is.get(m.key as string) === keptKey(m)).map((m) => m.key as string));
}

/** The generic layer: indices of targets on touched files or new since the old ledger (null old ledger: all new)
 *  汎用の層: 触った file を狙う的と、古い台帳に無い的の番号（古い台帳が null なら全部新しい） */
export function selectChanged(muts: Row[], touched: string[], oldKeys: Set<string> | null): { indices: number[]; onTouched: number; fresh: number } {
  const t = new Set(touched);
  let onTouched = 0, fresh = 0;
  const indices: number[] = [];
  muts.forEach((m, i) => {
    const a = t.has(m.file), b = !oldKeys || !m.key || !oldKeys.has(m.key);
    if (a) onTouched++;
    if (b) fresh++;
    if (a || b) indices.push(i);
  });
  return { indices, onTouched, fresh };
}

/** Indices whose ledger key is in `keys`, and the keys the ledger does not have
 *  台帳の鍵が `keys` に在る的の番号と、台帳に無い鍵 */
export function selectByKeys(muts: Row[], keys: string[]): { indices: number[]; unknown: string[] } {
  const want = new Set(keys);
  const indices: number[] = [];
  const seen = new Set<string>();
  muts.forEach((m, i) => {
    //   A row without a key cannot be named by the narrowing, so it is never selected by key ／ 鍵の無い行は絞りが名指しできないので、鍵では選ばれない
    if (m.key && want.has(m.key)) { indices.push(i); seen.add(m.key); }
  });
  return { indices, unknown: [...want].filter((k) => !seen.has(k)) };
}

/** `-k`: targets whose file or targeted check name contains the text, or whose targeted check id is exactly the text. Unlike the Python
 *  harness, `file` is a path from the repo root, so a leading word such as `plugins` matches nearly everything (ratchetreview review, 10-05)
 *  `-k`: file か狙いの検査の名前に文字列を含む的、または狙いの検査の id がちょうどその文字列の的。Python の器と違い `file` は repo の根からの
 *  道なので、`plugins` のような頭の語はほぼ全部に当たる（ratchetreview の査読、10-05） */
export function selectK(muts: Row[], k: string, nameOf: (id: string) => string): number[] {
  return muts.flatMap((m, i) => (m.file.includes(k) || m.expect_red.some((id) => id === k || nameOf(id).includes(k)) ? [i] : []));
}

/** Run the declared narrowing: `{{ref}}` and `{{out}}` are filled, the command writes one key per line to `{{out}}`.
 *  Its stdout goes to our stderr (our stdout carries one JSON line per target). Returns the keys, or why it could not be used
 *  宣言の絞りを走らせる: `{{ref}}` と `{{out}}` を埋め、命令は `{{out}}` に 1 行 1 つ鍵を書く。
 *  命令の標準出力はこちらの標準エラーへ（こちらの標準出力は的ごとの JSON 1 行）。鍵か、使えなかった理由を返す */
export function runNarrow(repo: string, cmd: string[], ref: string): { keys: string[] } | { why: string } {
  const dir = mkdtempSync(join(tmpdir(), "ratchet-narrow-"));
  const out = join(dir, "keys.txt");
  try {
    const argv = cmd.map((x) => x.split("{{ref}}").join(ref).split("{{out}}").join(out));
    const r = spawnSync(argv[0], argv.slice(1), { cwd: repo, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 300_000 });
    if (r.stdout) process.stderr.write(r.stdout);
    if (r.stderr) process.stderr.write(r.stderr);
    if (r.status !== 0) return { why: `rc=${r.status ?? r.signal ?? r.error?.message}` };
    let text: string;
    try { text = readFileSync(out, "utf-8"); } catch { return { why: "no {{out}}" }; }
    return { keys: text.split("\n").map((x) => x.trim()).filter(Boolean) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
