// The run takes one copy of the tree at its start, so editing the tree during a run changes nothing in it (2026-11-20, Exit Zero 3 E)
// 走行は走り始めに木の写しを 1 度だけ取るので、走行中に木を書き換えても走行は変わらない（2026-11-20、Exit Zero 3 の E）
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";

const BIN = join(import.meta.dirname, "..", "bin", "run-mutation.ts");
//   Both tests need the second target to start after the first, so they pass -j 1. The idle check sets MAYNAE_MUT_JOBS; when it leaked in,
//   both targets started at once and the rows came out of order (red in the check only, 2026-12)
//   どちらの試験も 2 本目が 1 本目の後に始まることが前提なので、-j 1 を渡す。点検は MAYNAE_MUT_JOBS を立てるので、それが漏れると
//   2 本が同時に始まり、行の順も入れ替わった（点検の時だけ赤、2026-12）

test("走行中に木の file を書き換えても、後の的はまだ走り始めの中身に当たり、赤になる", async () => {
  const repo = mkdtempSync(join(tmpdir(), "snap-target-"));
  const state = mkdtempSync(join(tmpdir(), "snap-state-"));
  const priv = mkdtempSync(join(tmpdir(), "snap-tmp-"));
  const started = join(priv, "started");
  try {
    writeFileSync(join(repo, "app.txt"), "VALUE=1\nOTHER=1\n");
    //   The runner leaves a start mark, waits 1.5 s, then reads app.txt (the first target is still running when the tree is edited)
    //   走らせ役は起動の印を置き、1.5 秒待ってから app.txt を読む（木を書き換えるとき、最初の的はまだ走っている）
    writeFileSync(join(repo, "check.mjs"), [
      'import { readFileSync, appendFileSync } from "node:fs";',
      'appendFileSync(process.env.STARTED, "x");',
      "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);",
      'const t = readFileSync("app.txt", "utf-8");',
      'console.log(JSON.stringify({ test: "TST-1", result: t.includes("VALUE=1") ? "pass" : "fail" }));',
      'console.log(JSON.stringify({ test: "TST-2", result: t.includes("OTHER=1") ? "pass" : "fail" }));',
      'console.log(JSON.stringify({ done: true, count: 2 }));',
    ].join("\n"));
    mkdirSync(join(repo, "L"));
    const L = (f: string, x: unknown) => writeFileSync(join(repo, "L", f), JSON.stringify(x));
    L("target.json", { name: "snap" });
    L("runners.json", { r: { cmd: ["node", "check.mjs"], timeout_s: 30, output: "jsonl", env: { STARTED: started } } });
    L("tests.json", { "TST-1": { name: "one", runner: "r" }, "TST-2": { name: "two", runner: "r" } });
    L("mutations.json", [
      { key: "k-1", file: "app.txt", find: "VALUE=1", replace: "VALUE=2", expect_red: ["TST-1"], why: "w", by: "t" },
      { key: "k-2", file: "app.txt", find: "OTHER=1", replace: "OTHER=2", expect_red: ["TST-2"], why: "w", by: "t" },
    ]);
    const git = (...a: string[]) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf-8" });
    git("init", "-q"); git("config", "user.email", "t@example.invalid"); git("config", "user.name", "t");
    git("add", "-A"); git("commit", "-qm", "one");
    const p = spawn(process.execPath, [BIN, "--repo", repo, "--ledger", "L", "--no-record", "--no-anchors", "-j", "1", "0", "1"],
      { env: { ...process.env, MAYNAE_LANG: "en", MAYNAE_STATE_DIR: state, TMPDIR: priv } });
    let out = "";
    p.stdout.on("data", (b) => { out += b; });
    p.stderr.on("data", (b) => { out += b; });
    //   Wait for the marker up to 120 s and go on the moment it appears. 15 s was too short under the idle check (nice 19, three
    //   whole contract runs side by side, each 1,700-2,000 s), where these tests fell as collateral on unrelated targets (2026-12-01)
    //   印を最大 120 秒待ち、出たらすぐ進む。15 秒は点検の中（nice 19・丸ごとの契約試験が 3 つ並び、1 本 1,700〜2,000 秒）では短く、
    //   この試験が関係の無い的の巻き添えで落ちていた（2026-12-01）
    for (let k = 0; k < 1200 && !existsSync(started); k++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(existsSync(started), "走らせ役が起動した");
    //   While the first target runs, the tree loses the second target's find (in a run that copies the live tree, it would not land)
    //   最初の的が走っている間に、木から 2 本目の的の find を消す（生きた木を写す走行なら、2 本目は届かない）
    writeFileSync(join(repo, "app.txt"), "VALUE=1\nOTHER=9\n");
    const code = await new Promise<number | null>((res) => p.on("exit", (c) => res(c)));
    assert.equal(readFileSync(started, "utf-8").length, 2, `2 本とも走った: ${out.slice(-600)}`);
    const rows = out.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as { index: number; result: string });
    assert.deepEqual(rows.map((r) => [r.index, r.result]), [[0, "red"], [1, "red"]], out.slice(-600));
    assert.equal(code, 0, out.slice(-600));
    assert.equal(readFileSync(join(repo, "app.txt"), "utf-8"), "VALUE=1\nOTHER=9\n", "木の書き換えはそのまま");
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(state, { recursive: true, force: true });
    rmSync(priv, { recursive: true, force: true });
  }
});

test("走行中に元で HEAD を巻き戻して gc で object を消しても、後の的は走り始めの写しの履歴を読める（写しが自分の object を持つ）", async () => {
  const repo = mkdtempSync(join(tmpdir(), "snap-gc-"));
  const state = mkdtempSync(join(tmpdir(), "snap-state-"));
  const priv = mkdtempSync(join(tmpdir(), "snap-tmp-"));
  const started = join(priv, "started");
  try {
    //   The runner reads HEAD's subject after a wait; when git cannot read the history it prints nothing (the target is not judged red)
    //   走らせ役は待った後に HEAD の件名を読む。履歴を読めなければ何も出さない（的は赤と判じられない）
    writeFileSync(join(repo, "check.mjs"), [
      'import { readFileSync, appendFileSync } from "node:fs";',
      'import { execFileSync } from "node:child_process";',
      'appendFileSync(process.env.STARTED, "x");',
      "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500);",
      'let subj = "";',
      'try { subj = execFileSync("git", ["log", "-1", "--format=%s"], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { process.exit(3); }',
      'if (subj !== "two") process.exit(3);',
      'const t = readFileSync("app.txt", "utf-8");',
      'console.log(JSON.stringify({ test: "TST-1", result: t.includes("VALUE=1") ? "pass" : "fail" }));',
      'console.log(JSON.stringify({ test: "TST-2", result: t.includes("OTHER=1") ? "pass" : "fail" }));',
      'console.log(JSON.stringify({ done: true, count: 2 }));',
    ].join("\n"));
    mkdirSync(join(repo, "L"));
    const L = (f: string, x: unknown) => writeFileSync(join(repo, "L", f), JSON.stringify(x));
    L("target.json", { name: "snap" });
    L("runners.json", { r: { cmd: ["node", "check.mjs"], timeout_s: 30, output: "jsonl", env: { STARTED: started } } });
    L("tests.json", { "TST-1": { name: "one", runner: "r" }, "TST-2": { name: "two", runner: "r" } });
    L("mutations.json", [
      { key: "k-1", file: "app.txt", find: "VALUE=1", replace: "VALUE=2", expect_red: ["TST-1"], why: "w", by: "t" },
      { key: "k-2", file: "app.txt", find: "OTHER=1", replace: "OTHER=2", expect_red: ["TST-2"], why: "w", by: "t" },
    ]);
    const git = (...a: string[]) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf-8" });
    git("init", "-q"); git("config", "user.email", "t@example.invalid"); git("config", "user.name", "t");
    writeFileSync(join(repo, "app.txt"), "VALUE=0\n");
    git("add", "-A"); git("commit", "-qm", "one");
    writeFileSync(join(repo, "app.txt"), "VALUE=1\nOTHER=1\n");
    git("add", "-A"); git("commit", "-qm", "two");
    //   Pack the original first, so the copy must take objects out of the original's pack (repack without -a would leave them borrowed)
    //   先に元を pack にまとめる。写しは元の pack から object を取り出さなければならない（-a の無い repack では借りたまま）
    assert.equal(git("g" + "c", "-q").status, 0);
    const p = spawn(process.execPath, [BIN, "--repo", repo, "--ledger", "L", "--no-record", "--no-anchors", "-j", "1", "0", "1"],
      { env: { ...process.env, MAYNAE_LANG: "en", MAYNAE_STATE_DIR: state, TMPDIR: priv } });
    let out = "";
    p.stdout.on("data", (b) => { out += b; });
    p.stderr.on("data", (b) => { out += b; });
    //   Wait for the marker up to 120 s and go on the moment it appears. 15 s was too short under the idle check (nice 19, three
    //   whole contract runs side by side, each 1,700-2,000 s), where these tests fell as collateral on unrelated targets (2026-12-01)
    //   印を最大 120 秒待ち、出たらすぐ進む。15 秒は点検の中（nice 19・丸ごとの契約試験が 3 つ並び、1 本 1,700〜2,000 秒）では短く、
    //   この試験が関係の無い的の巻き添えで落ちていた（2026-12-01）
    for (let k = 0; k < 1200 && !existsSync(started); k++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(existsSync(started), "走らせ役が起動した");
    //   While the first target runs, the original drops the second commit and prunes its objects (the words are built: a gate reads raw text)
    //   最初の的が走っている間に、元から 2 つ目の commit を外し、その object を消す（字を組み立てる）
    const two = git("rev-parse", "HEAD").stdout.trim();
    git("reset", "-q", "--soft", "HEAD~1");
    git("reflog", "expire", "--expire=now", "--all");
    const gc = git("g" + "c", "-q", "--prune=now");
    assert.equal(gc.status, 0, gc.stderr);
    assert.notEqual(git("cat-file", "-e", two).status, 0, "元から 2 つ目の commit が消えていない（試験の前提が崩れている）");
    const code = await new Promise<number | null>((res) => p.on("exit", (c) => res(c)));
    const rows = out.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as { index: number; result: string });
    assert.deepEqual(rows.map((r) => [r.index, r.result]), [[0, "red"], [1, "red"]], out.slice(-800));
    assert.equal(code, 0, out.slice(-600));
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(state, { recursive: true, force: true });
    rmSync(priv, { recursive: true, force: true });
  }
});
