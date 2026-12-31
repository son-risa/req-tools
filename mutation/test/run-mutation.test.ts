// The idle check's options (P1 of the plan to retire the Python harness, step 3): --only-keys, --result-json, --base-cache
// 空いている時の点検の選択肢（Python の器を退かせる計画の P1 の 3 本目）: --only-keys・--result-json・--base-cache
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { linkSync, mkdtempSync, writeFileSync, mkdirSync, realpathSync, rmSync, readFileSync, readdirSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { headOfTree, loadBaseCache, saveBaseCache, type Base } from "../src/base-cache.ts";
import { msg } from "../src/messages.ts";
import { copyRepo } from "../src/runner.ts";

const BIN = join(import.meta.dirname, "..", "bin", "run-mutation.ts");
const green: Base = { results: { "TST-1": "pass" }, done: true, why: "" };

// A committed target whose runner counts its own runs in a file outside the repo (COUNT)
// commit 済みの対象。走らせ役は自分が走った回数を repo の外の file（COUNT）に数える
function target(both = false): { repo: string; count: string } {
  const repo = mkdtempSync(join(tmpdir(), "idle-target-"));
  const count = join(mkdtempSync(join(tmpdir(), "idle-count-")), "n");
  const git = (...a: string[]) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf-8" });
  writeFileSync(join(repo, "app.txt"), "VALUE=1\nOTHER=1\n");
  writeFileSync(join(repo, "check.mjs"), [
    'import { readFileSync, appendFileSync } from "node:fs";',
    'appendFileSync(process.env.COUNT, "x");',
    'const t = readFileSync("app.txt", "utf-8");',
    'console.log(JSON.stringify({ test: "TST-1", result: t.includes("VALUE=1") ? "pass" : "fail" }));',
    'console.log(JSON.stringify({ test: "TST-2", result: t.includes("OTHER=1") ? "pass" : "fail" }));',
    'console.log(JSON.stringify({ done: true, count: 2 }));',
  ].join("\n"));
  mkdirSync(join(repo, "L"));
  const L = (f: string, x: unknown) => writeFileSync(join(repo, "L", f), JSON.stringify(x));
  L("target.json", { name: "idle" });
  L("runners.json", { r: { cmd: ["node", "check.mjs"], timeout_s: 30, output: "jsonl", env: { COUNT: count } } });
  L("tests.json", { "TST-1": { name: "one", runner: "r" }, "TST-2": { name: "two", runner: "r" } });
  L("mutations.json", [
    { key: "k-1", file: "app.txt", find: "VALUE=1", replace: "VALUE=2", expect_red: ["TST-1"], why: "w", by: "t" },
    { key: "k-2", file: "app.txt", find: "OTHER=1", replace: "OTHER=2", expect_red: ["TST-2"], why: "w", by: "t" },
    { key: "k-3", file: "app.txt", find: "# none", replace: "x", expect_red: ["TST-1"], why: "w", by: "t" },
    //   Breaks both lines: aimed at TST-1, TST-2 goes red too (collateral) ／ 2 行とも壊す: 狙いは TST-1、TST-2 も赤（巻き添え）
    ...(both ? [{ key: "k-4", file: "app.txt", find: "VALUE=1\nOTHER=1", replace: "VALUE=2\nOTHER=2", expect_red: ["TST-1"], why: "w", by: "t" }] : []),
  ]);
  git("init", "-q"); git("config", "user.email", "t@example.invalid"); git("config", "user.name", "t");
  git("add", "-A"); git("commit", "-qm", "one");
  return { repo, count };
}
const run = (repo: string, ...a: string[]) => spawnSync(process.execPath, [BIN, "--repo", repo, "--ledger", "L", "--no-record", "--no-anchors", ...a],
  { encoding: "utf-8", env: { ...process.env, MAYNAE_LANG: "en", MAYNAE_STATE_DIR: mkdtempSync(join(tmpdir(), "idle-state-")) } });
const runs = (count: string) => (existsSync(count) ? readFileSync(count, "utf-8").length : 0);

test("--only-keys: 書いた鍵の的だけ当て、台帳に無い鍵は言う。--result-json: 鍵 → 結果を書く", () => {
  const { repo, count } = target();
  const dir = mkdtempSync(join(tmpdir(), "idle-io-"));
  try {
    writeFileSync(join(dir, "keys.txt"), "k-1\nk-3\ngone\n");
    const r = run(repo, "--only-keys", join(dir, "keys.txt"), "--result-json", join(dir, "res.json"));
    //   k-3 does not land, so the run fails (rc=1; switch PR, 2026-10-06) ／ k-3 が届かないので回は落ちる（rc=1。切り替えの PR、2026-10-06）
    assert.equal(r.status, 1, r.stderr);
    assert.ok(r.stderr.includes(msg("run.only_keys_unknown", { n: 1 }, "en")), r.stderr);
    assert.ok(r.stderr.includes(msg("run.summary", { n: 2, failed: 1 }, "en")), r.stderr);
    //   The Python harness's shape {head, results} that the idle check reads, plus reasons ／ 点検が読む Python の器の形 {head, results} に reasons を足した形
    const { seconds, ...rest } = JSON.parse(readFileSync(join(dir, "res.json"), "utf-8"));
    //   k-1 ran a test in a new process; both took some time, and no key is missing / k-1 は新しい過程で試験を走らせた。鍵は 1 つも欠けない
    assert.deepEqual(Object.keys(seconds), ["k-1", "k-3"]);
    assert.ok(seconds["k-1"] > 0 && seconds["k-1"] < 60 && seconds["k-3"] >= 0, JSON.stringify(seconds));
    assert.deepEqual(rest,
      { head: headOfTree(repo), results: { "k-1": "red", "k-3": "unlanded" }, reasons: {}, collateral: {} });
    assert.equal(run(repo, "--only-keys", join(dir, "nowhere.txt")).status, 2);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); rmSync(count, { force: true }); }
});

test("--result-json: 狙い以外で赤くなった検査（巻き添え）の id を鍵ごとに書く（巻き添えの無い鍵は書かない。点検の全員で採点が読む）", () => {
  const { repo, count } = target(true);
  const dir = mkdtempSync(join(tmpdir(), "idle-io-"));
  try {
    writeFileSync(join(dir, "keys.txt"), "k-1\nk-4\n");
    const r = run(repo, "--only-keys", join(dir, "keys.txt"), "--result-json", join(dir, "res.json"));
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(readFileSync(join(dir, "res.json"), "utf-8"));
    assert.deepEqual([got.results, got.collateral], [{ "k-1": "red", "k-4": "red" }, { "k-4": ["TST-2"] }]);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); rmSync(count, { force: true }); }
});

test("--result-json の head: 追跡中の symlink が在る repo でも版を書く（写しは先の中身を持つ）。元に変更が在れば書かない", () => {
  const { repo, count } = target(), copies: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), "idle-io-"));
  try {
    const git = (...a: string[]) => { const r = spawnSync("git", ["-C", repo, ...a], { encoding: "utf-8" }); assert.equal(r.status, 0, r.stderr); };
    mkdirSync(join(repo, "docs"));
    writeFileSync(join(repo, "docs", "a.md"), "a\n");
    symlinkSync("app.txt", join(repo, "file-link"));
    symlinkSync("docs", join(repo, "dir-link"));
    git("add", "-A"); git("commit", "-qm", "links");
    writeFileSync(join(dir, "keys.txt"), "k-1\n");
    const head = () => {
      const r = run(repo, "--only-keys", join(dir, "keys.txt"), "--result-json", join(dir, "res.json"));
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(readFileSync(join(dir, "res.json"), "utf-8")).head;
    };
    const now = headOfTree(repo);
    assert.ok(now);
    assert.equal(head(), now, "symlink だけなら変更と数えない");
    //   The link itself changed in the original / 元の symlink そのものが変わっている
    rmSync(join(repo, "file-link")); symlinkSync("docs/a.md", join(repo, "file-link"));
    assert.equal(head(), null, "元の symlink が変わっている");
    git("checkout", "--", "file-link");
    writeFileSync(join(repo, "docs", "a.md"), "changed\n");
    assert.equal(head(), null, "symlink でない file が変わっている");
    git("checkout", "--", "docs/a.md");
    //   Changed in the copy only: the results are not those of this version / 写しだけが変わっている: この版の結果ではない
    //   The same copy a run makes: a bare cpSync leaves the links as links on node 24 / 走行と同じ写し方で。素の cpSync は node 24 では symlink のまま写す
    const { tmp, root: copy } = copyRepo(repo);
    copies.push(tmp);
    assert.equal(headOfTree(copy, repo), now);
    writeFileSync(join(copy, "docs", "a.md"), "changed\n");
    assert.equal(headOfTree(copy, repo), null, "写しの中のふつうの file が変わっている");
    writeFileSync(join(repo, "new.txt"), "x");
    assert.equal(head(), null, "追跡していない file が在る");
    rmSync(join(repo, "new.txt"));
    //   A link changed before the run and committed during it: the run did not try either version / 走る前に変えた symlink を走行の間に commit した: どちらの版も試していない
    const commit = ["-C", repo, "commit", "-qam", "during the run"];
    writeFileSync(join(repo, "check.mjs"), `import { spawnSync } from "node:child_process";\nspawnSync("git", ${JSON.stringify(commit)});\n` + readFileSync(join(repo, "check.mjs"), "utf-8"));
    git("commit", "-qam", "the runner commits");
    const before = headOfTree(repo);
    rmSync(join(repo, "file-link")); symlinkSync("docs/a.md", join(repo, "file-link"));
    assert.equal(head(), null, "走行の間に commit しても、試していない版は書かない");
    const after = headOfTree(repo);
    assert.ok(before && after && before !== after, "走行の間の commit が本当に起きた");
  } finally { for (const c of copies) rmSync(c, { recursive: true, force: true }); rmSync(repo, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); rmSync(count, { force: true }); }
});

test("--base-cache: 1 回目は土台を測って書き、同じ版の 2 回目は測らずに使い回す", () => {
  const { repo, count } = target();
  const dir = mkdtempSync(join(tmpdir(), "idle-io-"));
  const cache = join(dir, "base.json");
  try {
    const a = run(repo, "--base-cache", cache, "--all");
    assert.equal(a.status, 1, a.stderr);   // k-3 does not land ／ k-3 は届かない
    assert.equal(runs(count), 1 + 2, "土台 1 回と届いた変異 2 本");
    assert.ok(existsSync(cache));
    const b = run(repo, "--base-cache", cache, "--all");
    assert.equal(b.status, 1, b.stderr);
    assert.equal(runs(count), 3 + 2, "2 回目は土台を測らない");
    assert.ok(b.stderr.includes(msg("run.base_cache_reused", { n: 1 }, "en")), b.stderr);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); rmSync(count, { force: true }); }
});

test("土台の使い回し: 版が違う・汚れている・走らせ役が足りない・赤い土台は使わない／書かない", () => {
  const { repo, count } = target();
  const dir = mkdtempSync(join(tmpdir(), "idle-io-"));
  const cache = join(dir, "base.json");
  try {
    const head = headOfTree(repo);
    assert.ok(head);
    assert.equal(saveBaseCache(cache, head, new Map([["r", { ...green, results: { "TST-1": "fail" } }]])), false, "赤い土台は書かない");
    assert.equal(saveBaseCache(cache, head, new Map([["r", { ...green, done: false }]])), false, "走り切らない土台は書かない");
    assert.equal(saveBaseCache(cache, head, new Map([["r", green]])), true);
    assert.ok(loadBaseCache(cache, head, ["r"]));
    assert.equal(loadBaseCache(cache, "other", ["r"]), null, "版が違う");
    assert.equal(loadBaseCache(cache, head, ["r", "s"]), null, "走らせ役が足りない");
    writeFileSync(join(repo, "app.txt"), "dirty\n");
    assert.equal(headOfTree(repo), null, "汚れている");
    assert.equal(loadBaseCache(cache, null, ["r"]), null);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); rmSync(count, { force: true }); }
});

test("走行の記録: 選び方・錨の欄を書く。0 本の回も status nothing・anchors not_needed で残す（切り替えの PR）", () => {
  const { repo, count } = target();
  const state = mkdtempSync(join(tmpdir(), "idle-state-"));
  const go = (...a: string[]) => spawnSync(process.execPath, [BIN, "--repo", repo, "--ledger", "L", ...a],
    { encoding: "utf-8", env: { ...process.env, MAYNAE_LANG: "en", MAYNAE_STATE_DIR: state } });
  //   One folder per selection under runs/generic (switch follow-up) ／ runs/generic の下に選び方ごとの置き場（切り替えの後の直し）
  const recs = () => readdirSync(join(state, "runs", "generic")).sort().flatMap((sel) => readdirSync(join(state, "runs", "generic", sel)).sort()
    .map((f) => ({ sel, ...JSON.parse(readFileSync(join(state, "runs", "generic", sel, f), "utf-8")) })));
  try {
    const a = go("--no-anchors", "-k", "no-such-target-anywhere");
    assert.equal(a.status, 0, a.stderr);
    assert.ok(a.stderr.includes(msg("run.summary", { n: 0, failed: 0 }, "en")), a.stderr);
    const r0 = recs();
    assert.equal(r0.length, 1, "0 本の回も記録を残す");
    assert.equal(r0[0].status, "nothing");
    assert.equal(r0[0].anchors, "not_needed");
    assert.equal(r0[0].selection, "k");
    assert.equal(r0[0].sel, "k", "記録は選び方の置き場に入る");
    const b = go("--no-anchors", "--all", "-j", "2");
    assert.equal(b.status, 1, b.stderr);
    const r1 = recs().find((r) => r.status === "done");
    assert.ok(r1, "当てた回の記録");
    assert.equal(r1.anchors, "skipped", "--no-anchors の回は記録に skipped と残す");
    assert.equal(r1.selection, "full");
    assert.equal(r1.sel, "full", "全件の記録は k の記録と別の置き場");
    assert.equal(r1.jobs, 2);
    assert.equal(r1.mode, "generic", "mode は記録を書いた器のまま");
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); rmSync(count, { force: true }); }
});

//   Rewrites one ledger file of the fixture and commits it ／ 見本の台帳の file を 1 つ書き換えて commit する
const amend = (repo: string, f: string, change: (x: any) => unknown) => {
  const p = join(repo, "L", f);
  writeFileSync(p, JSON.stringify(change(JSON.parse(readFileSync(p, "utf-8")))));
  spawnSync("git", ["-C", repo, "commit", "-qam", "two"]);
};

test("--result-json は別の file に書いてから名を替える: 前の結果の file を書きかけにせず、途中の file も残さない", () => {
  const { repo, count } = target();
  const dir = mkdtempSync(join(tmpdir(), "idle-io-"));
  try {
    const res = join(dir, "res.json"), before = join(dir, "before.json");
    writeFileSync(res, "earlier");
    //   A second name of the same file: it keeps the earlier contents only if the result came in as a new file ／ 同じ file の 2 つ目の名。新しい file に替わったときだけ前の中身が残る
    linkSync(res, before);
    writeFileSync(join(dir, "keys.txt"), "k-1\n");
    const r = run(repo, "--only-keys", join(dir, "keys.txt"), "--result-json", res);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(res, "utf-8")).results, { "k-1": "red" });
    assert.equal(readFileSync(before, "utf-8"), "earlier");
    assert.deepEqual(readdirSync(dir).sort(), ["before.json", "keys.txt", "res.json"]);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); rmSync(count, { force: true }); }
});

test("--production は土台を必ず測る: 元のままで狙いが落ちている的は当てず、赤と数えない", () => {
  const { repo, count } = target();
  const dir = mkdtempSync(join(tmpdir(), "idle-io-"));
  try {
    writeFileSync(join(repo, "check.mjs"), readFileSync(join(repo, "check.mjs"), "utf-8").replace('t.includes("VALUE=1")', "false"));
    spawnSync("git", ["-C", repo, "commit", "-qam", "two"]);
    writeFileSync(join(dir, "keys.txt"), "k-1\nk-2\n");
    const res = join(dir, "res.json");
    const r = spawnSync(process.execPath, [BIN, "--repo", repo, "--ledger", "L", "--no-record", "--production", "--only-keys", join(dir, "keys.txt"), "--result-json", res],
      { encoding: "utf-8", env: { ...process.env, MAYNAE_LANG: "en", MAYNAE_STATE_DIR: dir } });
    assert.equal(r.status, 1, r.stderr);
    const got = JSON.parse(readFileSync(res, "utf-8")).results;
    assert.notEqual(got["k-1"], "red", "前から落ちている試験を、壊したせいと数えない");
    assert.equal(got["k-2"], "red", "ほかの的は当てる");
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); rmSync(count, { force: true }); }
});

test("動きが変わらないと宣言した的が赤くならなければ、走行は終了値 0 で終わる", () => {
  const { repo, count } = target();
  const dir = mkdtempSync(join(tmpdir(), "idle-io-"));
  try {
    amend(repo, "mutations.json", (ms) => ms.map((m: any) => (m.key === "k-2" ? { ...m, expect_red: ["TST-1"], equivalent: "TST-1 は VALUE だけを読む" } : m)));
    writeFileSync(join(dir, "keys.txt"), "k-2\n");
    const res = join(dir, "res.json");
    const r = run(repo, "--only-keys", join(dir, "keys.txt"), "--result-json", res);
    assert.deepEqual(JSON.parse(readFileSync(res, "utf-8")).results, { "k-2": "not_red" }, r.stderr);
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); rmSync(count, { force: true }); }
});

test("走行中の印は、木の道から作った名を持つ（2 つの木の印が重ならない）", () => {
  const { repo, count } = target();
  const state = mkdtempSync(join(tmpdir(), "idle-state-"));
  try {
    //   The runner itself writes down the marks it sees while it runs ／ 走らせ役が、走っている間に見えた印を書き留める
    writeFileSync(join(repo, "check.mjs"), readFileSync(join(repo, "check.mjs"), "utf-8")
      .replace('import { readFileSync, appendFileSync }', 'import { readFileSync, readdirSync, writeFileSync, appendFileSync }')
      .replace('appendFileSync(process.env.COUNT, "x");', 'writeFileSync(process.env.COUNT, readdirSync(process.env.SEEN).filter((f) => f.startsWith("mutation-run-generic-")).join(","));'));
    amend(repo, "runners.json", (rs) => ({ r: { ...rs.r, env: { ...rs.r.env, SEEN: state } } }));
    const r = spawnSync(process.execPath, [BIN, "--repo", repo, "--ledger", "L", "--no-record", "--no-anchors", "0"],
      { encoding: "utf-8", env: { ...process.env, MAYNAE_LANG: "en", MAYNAE_STATE_DIR: state } });
    assert.ok(existsSync(count), r.stderr);
    const key = createHash("sha256").update(realpathSync(repo)).digest("hex").slice(0, 12);
    assert.equal(readFileSync(count, "utf-8"), `mutation-run-generic-${key}.txt`);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); rmSync(count, { force: true }); }
});

// A production run always checks the anchors first: --production with --no-anchors stops at once with rc=2, before any copy or run
test("--production with --no-anchors is refused with rc=2 and the reason, and nothing runs", () => {
  const { repo, count } = target();
  try {
    const r = spawnSync(process.execPath, [BIN, "--production", "--no-anchors", join(repo, "L")], { encoding: "utf-8" });
    assert.equal(r.status, 2, r.stderr);
    assert.ok(r.stderr.includes(msg("run.production_no_anchors")), r.stderr);
    assert.equal(existsSync(count), false, "no runner ran");
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(join(count, ".."), { recursive: true, force: true });
  }
});
