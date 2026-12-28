// Convert amate's runner table (the array of rows in runners.json) into generic runner declarations (stage 4 part 3, 2026-10-03).
// amate の走らせ役の表（runners.json の行の並び）を、汎用の走らせ役の宣言に訳す（段4 その3、2026-10-03）。
//
// amate's row: name, command, cwd, env, unset_env, check_line, done_line, select (null in every row), timeout_s, and optionally slice (2026-11-13).
// amate の行: name, command, cwd, env, unset_env, check_line, done_line, select（全行 null）, timeout_s、任意で slice（2026-11-13）。
// The kind is told apart by done_line: if it starts with "# fail" it is tap; if it contains "判定" it is marks. If neither, do not convert (do not read by guessing).
// 形は done_line で見分ける: 「# fail」で始まれば tap、「判定」を含めば marks。どちらでもなければ訳さない（推測で読まない）。
import type { LineKind } from "./line-adapter.ts";
import { existsSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { msg } from "./messages.ts";

export interface LineRunner {
  cmd: string[]; timeout_s: number; output: LineKind; cwd?: string;
  env?: Record<string, string>; unset_env?: string[]; check_line?: string; done_line?: string; absent?: "pass";
  setup?: { command: string[]; inputs?: string[] }[]; requires?: string[];
  slice?: { cmd: string[]; run: string[]; wide_cmd?: string[]; skip_files?: string[]; files?: string[]; pristine?: string[]; base_out?: string };
}

type Rec = Record<string, unknown>;

export function fromAmate(rows: unknown): { runners: Record<string, LineRunner>; problems: string[] } {
  const runners: Record<string, LineRunner> = {};
  const problems: string[] = [];
  if (!Array.isArray(rows)) return { runners, problems: [msg("amate.rows_not_list")] };
  rows.forEach((r0, i) => {
    const r = r0 as Rec;
    const at = typeof r.name === "string" && r.name ? r.name : `[${i}]`;
    if (typeof r.name !== "string" || !r.name) { problems.push(msg("amate.name_missing", { at })); return; }
    if (r.name in runners) { problems.push(msg("amate.name_duplicate", { at })); return; }
    const done = typeof r.done_line === "string" ? r.done_line : "";
    const kind: LineKind | undefined = done.startsWith("^# fail") ? "tap" : done.includes("判定") ? "marks" : undefined;
    if (!kind) { problems.push(msg("amate.kind_unknown", { at })); return; }
    if (typeof r.timeout_s !== "number" || !(r.timeout_s > 0)) { problems.push(msg("amate.timeout_missing", { at })); return; }
    if (r.select !== undefined && r.select !== null) { problems.push(msg("amate.select_unreadable", { at })); return; }
    runners[r.name] = {
      cmd: r.command as string[], timeout_s: r.timeout_s, output: kind,
      ...(typeof r.cwd === "string" && r.cwd !== "." ? { cwd: r.cwd } : {}),
      ...(r.env ? { env: r.env as Record<string, string> } : {}),
      ...(r.unset_env ? { unset_env: r.unset_env as string[] } : {}),
      ...(typeof r.check_line === "string" ? { check_line: r.check_line } : {}),
      done_line: done,
      //   marks (amate's home-made tests) have checks whose names do not appear on a passing run, so if the run completes and the name is absent, read it as a pass (agreed with amate, 2026-10-03)
      //   marks（amate の自作の試験）は、合格の回に名前が出ない検査があるので、走り切って名前が無ければ合格と読む（amate と合意、2026-10-03）
      ...(kind === "marks" ? { absent: "pass" as const } : {}),
      ...(Array.isArray(r.setup) && r.setup.length ? { setup: r.setup as { command: string[]; inputs?: string[] }[] } : {}),
      ...(Array.isArray(r.requires) && r.requires.length ? { requires: r.requires as string[] } : {}),
      //   slice (2026-11-13, agreed with amate): the same shape as the generic declaration, passed through as is. Its shape is checked by
      //   target.ts problems() after the conversion, and runOne applies the same safety (① green without the mutation, ② not red → whole)
      //   slice（2026-11-13、amate と合意）: 汎用の宣言と同じ形をそのまま通す。形は訳した後の target.ts の problems() が見て、
      //   runOne は同じ安全装置（①変異なしで緑・②赤くなければ丸ごと）を掛ける
      ...(r.slice !== undefined && r.slice !== null ? { slice: r.slice as LineRunner["slice"] } : {}),
    };
  });
  return { runners, problems };
}

//   Convert amate's ledger directory (runners.json is an array of rows, no target.json) into generic runner declarations in one go (10-04).
//   amate の台帳の置き場（runners.json が行の並び、target.json が無い）を、汎用の走らせ役の宣言にまとめて訳す（10-04）。
//   The shape of the result:
//   訳した後の形:
//   - tests: for a check with no name (one whole file is one check), file becomes script; for a check with a name, file is dropped
//   - tests: 名前の無い検査（file 1 本が丸ごと 1 つの検査）は file を script に、名前のある検査は file を落とす
//   - mutations: id becomes key, aim is dropped (why is kept)
//   - mutations: id を key に、aim は落とす（why は残す）
//   - target: name is the repo's name; link_dirs are the node_modules found at the repo root and down to 2 levels below (not copied into the copy; they point at the original)
//   - target: name は repo の名前、link_dirs は repo の根と 2 段下までに在る node_modules（写しに写さず元を指す）
//   Not a single mutation is dropped (because the numbering matches the order of amate's table). Runners that cannot run are stopped by the --baseline baseline
//   変異は 1 本も落とさない（番号が amate の表の並びと同じであるため）。動かせない走らせ役は --baseline の土台が止める
export function fromAmateLedger(repo: string, raw: { runners: unknown; tests: Rec; mutations: unknown; promises?: Rec }):
    { target: Rec; runners: Record<string, LineRunner>; tests: Record<string, Rec>; mutations: Rec[]; promises?: Rec; problems: string[] } {
  const { runners, problems } = fromAmate(raw.runners);
  const tests: Record<string, Rec> = {};
  for (const [id, t0] of Object.entries(raw.tests ?? {})) {
    if (id.startsWith("_")) { tests[id] = t0 as Rec; continue; }
    const { file, ...rest } = t0 as Rec;
    tests[id] = rest.name === undefined ? { script: file, ...rest } : rest;
  }
  const mutations = Array.isArray(raw.mutations) ? (raw.mutations as Rec[]).map(({ id, aim: _a, ...m }) => ({ key: id, ...m })) : [];
  if (!Array.isArray(raw.mutations)) problems.push(msg("amate.mutations_not_list"));
  const link_dirs: string[] = [];
  const walk = (rel: string, depth: number) => {
    let names: string[] = [];
    try { names = readdirSync(join(repo, rel)); } catch { return; }
    for (const n of names) {
      if (n === ".git") continue;
      const r = rel ? join(rel, n) : n;
      if (n === "node_modules") { link_dirs.push(r); continue; }
      if (depth < 2 && !n.startsWith(".")) { try { if (readdirSync(join(repo, r))) walk(r, depth + 1); } catch { /* a file ／ file */ } }
    }
  };
  walk("", 0);
  link_dirs.sort();
  return { target: { name: basename(repo), link_dirs }, runners, tests, mutations,
    ...(raw.promises ? { promises: raw.promises } : {}), problems };
}

//   Whether the directory is in amate's shape (no target.json, and runners.json is an array of rows)
//   置き場が amate の形か（target.json が無く、runners.json が行の並び）
export function isAmateLedger(repo: string, dir: string, runners: unknown): boolean {
  return !existsSync(join(resolve(repo, dir), "target.json")) && Array.isArray(runners);
}
