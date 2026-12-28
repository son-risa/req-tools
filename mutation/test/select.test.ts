// Choosing targets (P1 of the plan to retire the Python harness, 2026-10-05): the generic layer, keys, -k, the declared narrowing and the entry point
// 的を選ぶ（Python の器を退かせる計画の P1、2026-10-05）: 汎用の層・鍵・-k・宣言の絞り・入口
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { selectByKeys, selectChanged, selectK, runNarrow, touchedFiles, keysAt } from "../src/select.ts";
import { problems } from "../src/target.ts";
import { msg } from "../src/messages.ts";

const BIN = join(import.meta.dirname, "..", "bin", "run-mutation.ts");
const rows = [
  { file: "a.txt", key: "k-a", expect_red: ["TST-1"] },
  { file: "b.txt", key: "k-b", expect_red: ["TST-2"] },
  { file: "c.txt", key: "k-c", expect_red: ["TST-1"] },
];

test("汎用の層: 触った file の的と、古い台帳に無い的を選ぶ（重なりは 1 本）", () => {
  const s = selectChanged(rows, ["a.txt"], new Set(["k-a", "k-b"]));
  assert.deepEqual(s.indices, [0, 2]);
  assert.equal(s.onTouched, 1);
  assert.equal(s.fresh, 1);
  assert.deepEqual(selectChanged(rows, [], new Set(["k-a", "k-b", "k-c"])).indices, []);
});

test("汎用の層: 古い台帳が読めなければ全部を新しいとみなす（減らす側に倒さない）", () => {
  assert.deepEqual(selectChanged(rows, [], null).indices, [0, 1, 2]);
});

test("鍵で選ぶ: 台帳に無い鍵を返す（黙って消さない）", () => {
  assert.deepEqual(selectByKeys(rows, ["k-c", "k-a"]), { indices: [0, 2], unknown: [] });
  assert.deepEqual(selectByKeys(rows, ["k-b", "gone"]), { indices: [1], unknown: ["gone"] });
});

test("-k: file か狙いの検査の名前に含む的", () => {
  const names: Record<string, string> = { "TST-1": "値が 1 である", "TST-2": "ほか" };
  assert.deepEqual(selectK(rows, "b.txt", (id) => names[id]), [1]);
  assert.deepEqual(selectK(rows, "値が", (id) => names[id]), [0, 2]);
  //   The id matches only exactly: -k TST-1 is not TST-10 (ratchetreview review, 10-05) ／ id はちょうど同じだけ: -k TST-1 は TST-10 に当たらない（ratchetreview の査読、10-05）
  const ids = [{ file: "x", expect_red: ["TST-1"] }, { file: "y", expect_red: ["TST-10"] }];
  assert.deepEqual(selectK(ids, "TST-1", () => ""), [0]);
});

test("宣言: narrow.cmd に {{ref}} と {{out}} が要る", () => {
  const base = { target: { name: "t" }, runners: {}, tests: {}, mutations: [] };
  const want = msg("decl.narrow");
  assert.ok(!problems({ ...base, target: { name: "t", narrow: { cmd: ["x", "{{ref}}", "{{out}}"] } } }).includes(want));
  assert.ok(problems({ ...base, target: { name: "t", narrow: { cmd: ["x", "{{ref}}"] } } }).includes(want));
  assert.ok(problems({ ...base, target: { name: "t", narrow: { cmd: [] } } }).includes(want));
  assert.ok(problems({ ...base, target: { name: "t", narrow: "x" } }).includes(want));
});

// A small target repo with two commits: the second touches b.txt only
// 2 つの commit を持つ小さな対象 repo: 2 つ目は b.txt だけを触る
function repoWithDiff(narrow?: string[]): string {
  const d = mkdtempSync(join(tmpdir(), "select-target-"));
  const git = (...a: string[]) => spawnSync("git", ["-C", d, ...a], { encoding: "utf-8" });
  git("init", "-q"); git("config", "user.email", "t@example.invalid"); git("config", "user.name", "t");
  for (const f of ["a.txt", "b.txt", "c.txt"]) writeFileSync(join(d, f), "VALUE=1\n");
  writeFileSync(join(d, "check.mjs"), 'console.log(JSON.stringify({ done: true, count: 0 }));\n');
  mkdirSync(join(d, "L"));
  const L = (f: string, x: unknown) => writeFileSync(join(d, "L", f), JSON.stringify(x));
  L("target.json", narrow ? { name: "s", narrow: { cmd: narrow } } : { name: "s" });
  L("runners.json", { r: { cmd: ["node", "check.mjs"], timeout_s: 30, output: "jsonl" } });
  L("tests.json", { "TST-1": { name: "one", runner: "r" }, "TST-2": { name: "two", runner: "r" } });
  L("mutations.json", rows.map((m) => ({ ...m, find: "VALUE=1", replace: "VALUE=2", why: "w", by: "t" })));
  git("add", "-A"); git("commit", "-qm", "one");
  writeFileSync(join(d, "b.txt"), "VALUE=1\nmore\n");
  git("add", "-A"); git("commit", "-qm", "two");
  return d;
}
const list = (repo: string, ...a: string[]) => {
  const r = spawnSync(process.execPath, [BIN, "--repo", repo, "--ledger", "L", ...a, "--list"], { encoding: "utf-8", env: { ...process.env, MAYNAE_LANG: "en" } });
  return { status: r.status, stderr: r.stderr, idx: r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l).index as number) };
};

test("git: 触った file と、版の台帳の鍵", () => {
  const repo = repoWithDiff();
  try {
    assert.deepEqual(touchedFiles(repo, "HEAD~1"), ["b.txt"]);
    assert.equal(touchedFiles(repo, "no-such-ref"), null);
    assert.deepEqual([...keysAt(repo, "HEAD~1", "L")!].sort(), ["k-a", "k-b", "k-c"]);
    assert.equal(keysAt(repo, "HEAD~1", "nowhere"), null);
    //   A ledger longer than 1 MiB (node's default limit for a child's output) is read whole / 1 MiB（node の既定の上限）より長い台帳も全部読む
    writeFileSync(join(repo, "L", "mutations.json"), JSON.stringify([{ key: "k-long", why: "x".repeat(2 << 20) }]));
    const g = spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "long"], { encoding: "utf-8" });
    assert.equal(g.status, 0, g.stderr);
    assert.deepEqual([...(keysAt(repo, "HEAD", "L") ?? [])], ["k-long"]);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("入口 --changed（宣言なし）: 汎用の層で絞り、当てなかった数を言う", () => {
  const repo = repoWithDiff();
  try {
    const r = list(repo, "--changed", "HEAD~1");
    assert.equal(r.status, 0);
    assert.deepEqual(r.idx, [1]);
    assert.ok(r.stderr.includes(msg("run.not_applied", { n: 2, all: 3 }, "en")), r.stderr);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("入口 --changed: 差分が取れなければ、言ったうえで全件", () => {
  const repo = repoWithDiff();
  try {
    const r = list(repo, "--changed", "no-such-ref");
    assert.deepEqual(r.idx, [0, 1, 2]);
    assert.ok(r.stderr.includes(msg("run.diff_unreadable", { ref: "no-such-ref" }, "en")), r.stderr);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("入口 --changed（宣言あり）: 宣言の命令が書いた鍵で選ぶ。汎用の層は使わない", () => {
  const repo = repoWithDiff(["node", "-e", "require('fs').writeFileSync(process.argv[1], 'k-c\\n')", "{{out}}", "{{ref}}"]);
  try {
    const r = list(repo, "--changed", "HEAD~1");
    assert.deepEqual(r.idx, [2]);
    assert.ok(r.stderr.includes(msg("run.narrowed_declared", { selected: 1, ref: "HEAD~1" }, "en")), r.stderr);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("入口 --changed（宣言あり）: 命令が落ちる・台帳に無い鍵を出すなら、言ったうえで全件", () => {
  const failing = repoWithDiff(["node", "-e", "process.exit(1)", "{{out}}", "{{ref}}"]);
  const unknown = repoWithDiff(["node", "-e", "require('fs').writeFileSync(process.argv[1], 'k-a\\ngone\\n')", "{{out}}", "{{ref}}"]);
  try {
    const f = list(failing, "--changed", "HEAD~1");
    assert.deepEqual(f.idx, [0, 1, 2]);
    assert.ok(f.stderr.includes(msg("run.narrow_failed", { why: "rc=1" }, "en")), f.stderr);
    const u = list(unknown, "--changed", "HEAD~1");
    assert.deepEqual(u.idx, [0, 1, 2]);
    assert.ok(u.stderr.includes(msg("run.narrow_unknown", { n: 1, keys: "gone" }, "en")), u.stderr);
  } finally { rmSync(failing, { recursive: true, force: true }); rmSync(unknown, { recursive: true, force: true }); }
});

test("入口: 0 本は失敗でない（rc=0、当てない）。選び方が無ければ rc=2", () => {
  const repo = repoWithDiff(["node", "-e", "require('fs').writeFileSync(process.argv[1], '')", "{{out}}", "{{ref}}"]);
  try {
    const r = list(repo, "--changed", "HEAD~1");
    assert.equal(r.status, 0);
    assert.deepEqual(r.idx, []);
    assert.ok(r.stderr.includes(msg("run.nothing_to_apply", { all: 3 }, "en")), r.stderr);
    assert.equal(list(repo).status, 2);
    assert.deepEqual(list(repo, "--all").idx, [0, 1, 2]);
    assert.deepEqual(list(repo, "-k", "two").idx, [1]);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("宣言の命令の標準出力は、入口の標準出力（的ごとの JSON）に混ぜない", () => {
  const dir = mkdtempSync(join(tmpdir(), "select-narrow-"));
  try {
    const r = runNarrow(dir, ["node", "-e", "console.log('noise'); require('fs').writeFileSync(process.argv[1], 'x\\n')", "{{out}}"], "HEAD");
    assert.deepEqual(r, { keys: ["x"] });
    assert.deepEqual(runNarrow(dir, ["node", "-e", "0"], "HEAD"), { why: "no {{out}}" });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
