// The parallel run (stage 6 E, 2026-10-05): -j n applies n targets at once, gives the same results as one at a time, and stopping it leaves no
// group, copy or mark behind
// 並列（段6 E、2026-10-05）: -j n は n 本を同時に当て、1 本ずつと同じ結果を出し、止めても組・写し・印を残さない
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";

const BIN = join(import.meta.dirname, "..", "bin", "run-mutation.ts");

// Four targets on one runner that sleeps `sleep` seconds and logs its start and end (ms) to LOG outside the repo
// 走らせ役 1 つに的 4 本。走らせ役は `sleep` 秒寝て、開始と終了（ms）を repo の外の LOG に書く
function target(sleep: number): { repo: string; log: string } {
  const repo = mkdtempSync(join(tmpdir(), "par-target-"));
  const log = join(mkdtempSync(join(tmpdir(), "par-log-")), "log");
  writeFileSync(join(repo, "app.txt"), "A=1\nB=1\nC=1\nD=1\n");
  writeFileSync(join(repo, "check.mjs"), [
    'import { readFileSync, appendFileSync } from "node:fs";',
    'const t0 = Date.now();',
    'appendFileSync(process.env.LOG + ".started", "s");',
    `setTimeout(() => {`,
    //   Log before printing: a child that survives its parent's exit dies on the closed pipe at the first print, so logging after it would hide a group that was not stopped
    //   出力より先に書く: 親が終わった後に生き残った子は、最初の出力で閉じた管に当たって落ちるので、出力の後に書くと止まっていない組が隠れる
    '  appendFileSync(process.env.LOG, t0 + " " + Date.now() + "\\n");',
    '  const t = readFileSync("app.txt", "utf-8");',
    '  ["A", "B", "C", "D"].forEach((k, n) => console.log(JSON.stringify({ test: "TST-" + (n + 1), result: t.includes(k + "=1") ? "pass" : "fail" })));',
    '  console.log(JSON.stringify({ done: true, count: 4 }));',
    `}, ${sleep * 1000});`,
  ].join("\n"));
  mkdirSync(join(repo, "L"));
  const L = (f: string, x: unknown) => writeFileSync(join(repo, "L", f), JSON.stringify(x));
  L("target.json", { name: "par" });
  L("runners.json", { r: { cmd: ["node", "check.mjs"], timeout_s: 60, output: "jsonl", env: { LOG: log } } });
  L("tests.json", Object.fromEntries(["A", "B", "C", "D"].map((k, n) => [`TST-${n + 1}`, { name: k, runner: "r" }])));
  L("mutations.json", ["A", "B", "C", "D"].map((k, n) => ({ key: `k-${k}`, file: "app.txt", find: `${k}=1`, replace: `${k}=2`, expect_red: [`TST-${n + 1}`], why: "w", by: "t" })));
  spawnSync("git", ["-C", repo, "init", "-q"]);
  return { repo, log };
}
const env = (state: string, extra: Record<string, string> = {}) => ({ ...process.env, MAYNAE_LANG: "en", MAYNAE_STATE_DIR: state, ...extra });
// Largest number of runs alive at the same time, from the logged [start, end] pairs ／ 書かれた [開始, 終了] から、同時に生きていた数の最大
function overlap(log: string): number {
  const iv = readFileSync(log, "utf-8").trim().split("\n").map((l) => l.split(" ").map(Number));
  return Math.max(...iv.map(([s]) => iv.filter(([a, b]) => a <= s && s < b).length));
}

test("-j 4: 4 本が同時に走り、結果は 1 本ずつと同じ（行は番号で照らす）", () => {
  const { repo, log } = target(1);
  const state = mkdtempSync(join(tmpdir(), "par-state-"));
  try {
    const run = (j: string) => spawnSync(process.execPath, [BIN, "--repo", repo, "--ledger", "L", "--no-record", "--no-anchors", "--all", "-j", j], { encoding: "utf-8", env: env(state) });
    const one = run("1");
    assert.equal(one.status, 0, one.stderr);
    assert.equal(overlap(log), 1, "1 本ずつなら重ならない");
    rmSync(log);
    const four = run("4");
    assert.equal(four.status, 0, four.stderr);
    assert.ok(overlap(log) >= 2, `重なった数 ${overlap(log)}`);
    const res = (out: string) => Object.fromEntries(out.trim().split("\n").map((l) => JSON.parse(l)).map((x) => [x.index, x.result]));
    assert.deepEqual(res(four.stdout), res(one.stdout));
    assert.deepEqual(res(four.stdout), { 0: "red", 1: "red", 2: "red", 3: "red" });
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); rmSync(log, { force: true }); }
});

test("-j は 1 以上の整数（MAYNAE_MUT_JOBS も同じ）", () => {
  const { repo } = target(0);
  const state = mkdtempSync(join(tmpdir(), "par-state-"));
  try {
    const r = (a: string[], e: Record<string, string> = {}) => spawnSync(process.execPath, [BIN, "--repo", repo, "--ledger", "L", "--no-record", "--no-anchors", "--all", ...a], { encoding: "utf-8", env: env(state, e) }).status;
    assert.equal(r(["-j", "0"]), 2);
    assert.equal(r([], { MAYNAE_MUT_JOBS: "x" }), 2);
    assert.equal(r(["-j", "2"]), 0);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); }
});

test("-j 4 の途中で SIGTERM: 子の組・写し・印のどれも残らず、終了値は 143", async () => {
  const { repo, log } = target(5);
  const state = mkdtempSync(join(tmpdir(), "par-state-")), priv = mkdtempSync(join(tmpdir(), "par-tmp-"));
  try {
    const p = spawn(process.execPath, [BIN, "--repo", repo, "--ledger", "L", "--no-record", "--no-anchors", "--all", "-j", "4"], { env: env(state, { TMPDIR: priv }) });
    const copies = () => readdirSync(priv).filter((x) => x.startsWith("mut-")).length;
    //   Wait until at least two runners have actually started (a copy can exist before its runner is spawned)
    //   走らせ役が 2 本以上、本当に起動するまで待つ（写しは走らせ役の起動より前に在りうる）
    const started = () => (existsSync(log + ".started") ? readFileSync(log + ".started", "utf-8").length : 0);
    for (let k = 0; k < 80 && started() < 2; k++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(started() >= 2 && copies() >= 2, `起動した走らせ役 ${started()}・写し ${copies()}`);
    p.kill("SIGTERM");
    const code = await new Promise<number | null>((res) => p.on("exit", (c) => res(c)));
    assert.equal(code, 143);
    await new Promise((res) => setTimeout(res, 300));
    assert.equal(copies(), 0, "写しが残った");
    assert.equal(readdirSync(state).some((f) => f.startsWith("mutation-run-generic-")), false, "印が残った");
    await new Promise((res) => setTimeout(res, 5500));
    assert.equal(existsSync(log), false, "止めた後に走らせ役が走り終えた（組が止まっていない）");
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); rmSync(priv, { recursive: true, force: true }); rmSync(log, { force: true }); rmSync(log + ".started", { force: true }); }
});

test("-j 2 で 1 本が投げても、ほかの的は走り切り、投げた的は died・当てていない・理由の鍵 harness_error と記録し、写しを残さない", () => {
  const { repo, log } = target(1);
  const state = mkdtempSync(join(tmpdir(), "par-state-")), priv = mkdtempSync(join(tmpdir(), "par-tmp-"));
  try {
    //   A target whose file is a directory: applying it throws (EISDIR) ／ file が dir の的: 当てると投げる（EISDIR）
    mkdirSync(join(repo, "adir"));
    const muts = JSON.parse(readFileSync(join(repo, "L", "mutations.json"), "utf-8"));
    muts.push({ key: "k-dir", file: "adir", find: "x", replace: "y", expect_red: ["TST-1"], why: "w", by: "t" });
    writeFileSync(join(repo, "L", "mutations.json"), JSON.stringify(muts));
    const r = spawnSync(process.execPath, [BIN, "--repo", repo, "--ledger", "L", "--no-record", "--no-anchors", "-j", "2", "4", "0"], { encoding: "utf-8", env: env(state, { TMPDIR: priv }) });
    assert.equal(r.status, 1, r.stderr);   // the thrown target is not red ／ 投げた的は赤でない
    const rows = Object.fromEntries(r.stdout.trim().split("\n").map((l) => JSON.parse(l)).map((x) => [x.index, x]));
    assert.equal(rows[4].result, "died");
    assert.ok(rows[4].why, "理由が記録に残る");
    assert.equal(rows[4].notApplied, true, "当てていない（記録は landed・hit を null にする）");
    assert.equal(rows[4].unrunnableCode, "harness_error");
    assert.equal(rows[0].result, "red");
    assert.equal(readdirSync(priv).filter((x) => x.startsWith("mut-")).length, 0, "写しが残った");
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); rmSync(priv, { recursive: true, force: true }); rmSync(log, { force: true }); }
});
