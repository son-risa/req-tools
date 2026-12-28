// Anchors (P1 of the plan to retire the Python harness, 2026-10-05): known answers hold with the real core, and a harness that always says one
// answer is caught. The entry point checks them before applying
// 錨（Python の器を退かせる計画の P1、2026-10-05）: 本物の芯では答えが全部合い、いつも同じ答えを言う器は捕まる。入口は当てる前に確かめる
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { checkAnchors, loadAnchors } from "../src/anchors.ts";
import { runOne, type Outcome } from "../src/runner.ts";
import { msg } from "../src/messages.ts";

const BIN = join(import.meta.dirname, "..", "bin", "run-mutation.ts");
const always = (result: Outcome["result"]) => async () => ({ result, seconds: 0, rc: 0, checks: 0, hit: null, collateral: [] }) as Outcome;

test("本物の芯では、錨の答えが全部合う（早止めあり・なしの両方）", async () => {
  const set = loadAnchors();
  assert.deepEqual([...new Set(set.anchors.map((a) => a.want))].sort(), ["died", "not_exact", "not_red", "red", "unjudged", "unlanded"]);
  assert.deepEqual(await checkAnchors((r, m, d, o) => runOne(r, m, d, o)), []);
  assert.deepEqual(await checkAnchors((r, m, d, o) => runOne(r, m, d, o), set, { early: true }), []);
});

test("出力の形ごとに、必ず赤と必ず赤くないの錨が 1 組ずつある（1 つの形の訳しの壊れも捕まえる）", () => {
  const set = loadAnchors();
  const kinds = new Set(Object.values(set.runners).map((r) => r.output));
  for (const k of kinds) {
    const wants = set.anchors.filter((a) => set.runners[set.tests[a.mutation.expect_red[0]].runner].output === k).map((a) => a.want);
    assert.ok(wants.includes("red") && wants.includes("not_red"), `${k}: ${wants}`);
  }
  assert.deepEqual([...kinds].sort(), ["jsonl", "marks", "ratchet-contract", "tap"]);
});

test("いつも赤と言う器は、赤でない答えの錨で捕まる", async () => {
  const ids = (await checkAnchors(always("red"))).map((x) => x.id);
  for (const id of ["never-red", "unlanded", "died", "unjudged", "not-exact", "contract-never-red", "tap-never-red", "marks-never-red"]) assert.ok(ids.includes(id), id);
});

test("いつも赤くないと言う器は、赤の錨で捕まる", async () => {
  const ids = (await checkAnchors(always("not_red"))).map((x) => x.id);
  for (const id of ["must-red", "contract-must-red", "tap-must-red", "marks-must-red"]) assert.ok(ids.includes(id), id);
});

test("早止めの回だけいつも赤と言う器は、その回の選択肢で当てたときに捕まる（入口は --early を錨に渡す）", async () => {
  const earlyRed = (r: string, m: Parameters<typeof runOne>[1], d: Parameters<typeof runOne>[2], o: { early?: boolean }) =>
    o.early ? always("red")() : runOne(r, m, d, o);
  assert.deepEqual(await checkAnchors(earlyRed), []);
  assert.ok((await checkAnchors(earlyRed, loadAnchors(), { early: true })).some((x) => x.id === "never-red"));
});

test("錨が 0 本なのは、それ自体が食い違い（「全部合う」と読ませない）", async () => {
  const set = { ...loadAnchors(), anchors: [] };
  assert.equal((await checkAnchors(always("red"), set)).length, 1);
});

test("作り物の repo を残さない", async () => {
  const priv = mkdtempSync(join(tmpdir(), "anchors-tmp-")), was = process.env.TMPDIR;
  process.env.TMPDIR = priv;
  try {
    await checkAnchors(always("red"));
    assert.deepEqual(readdirSync(priv), []);
  } finally {
    if (was === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = was;
    rmSync(priv, { recursive: true, force: true });
  }
});

test("入口: 当てる前に錨を確かめ、合ったと言う", () => {
  const repo = mkdtempSync(join(tmpdir(), "anchors-target-")), state = mkdtempSync(join(tmpdir(), "anchors-state-"));
  try {
    writeFileSync(join(repo, "app.txt"), "VALUE=1\n");
    writeFileSync(join(repo, "check.mjs"), 'import { readFileSync } from "node:fs";\nconst ok = readFileSync("app.txt", "utf-8").includes("VALUE=1");\nconsole.log(JSON.stringify({ test: "TST-1", result: ok ? "pass" : "fail" }));\nconsole.log(JSON.stringify({ done: true, count: 1 }));\n');
    mkdirSync(join(repo, "L"));
    const L = (f: string, x: unknown) => writeFileSync(join(repo, "L", f), JSON.stringify(x));
    L("target.json", { name: "a" });
    L("runners.json", { r: { cmd: ["node", "check.mjs"], timeout_s: 30, output: "jsonl" } });
    L("tests.json", { "TST-1": { name: "one", runner: "r" } });
    L("mutations.json", [{ file: "app.txt", find: "VALUE=1", replace: "VALUE=2", expect_red: ["TST-1"], why: "w", by: "t" }]);
    spawnSync("git", ["-C", repo, "init", "-q"]);
    const r = spawnSync(process.execPath, [BIN, "--repo", repo, "--ledger", "L", "--no-record", "--all"], { encoding: "utf-8", env: { ...process.env, MAYNAE_LANG: "en", MAYNAE_STATE_DIR: state } });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stderr.includes(msg("run.anchors_hold", { n: loadAnchors().anchors.length }, "en")), r.stderr);
    assert.equal(JSON.parse(r.stdout.trim()).result, "red");
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); }
});
