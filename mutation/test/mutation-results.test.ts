// Keeping the last result of every mutation target (2026-12-26): split the ledger into shards, put the results together, compare with the ledger.
// 変異試験の的ごとの最後の結果を残す道具（2026-12-26）: 台帳を分ける・結果をまとめる・台帳と照らす。
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { msg } from "../src/messages.ts";
import { compareLedger, keptKey, mergeShards, shardKeys, wordOf } from "../src/mutation-results.ts";

const BIN = fileURLToPath(new URL("../bin/mutation-results.ts", import.meta.url));
const about = { date: "2026-12-26", tool: "t1", os: "linux", run: "https://example.com/1" };
const rows = ["k3", "k1", "k2", "k5", "k4"].map((key) => ({ key, file: "secret-path.ts", find: `secret-find ${key}` }));

test("分割: 全部の分割を合わせると、台帳のどの的もちょうど 1 度ずつ入る。読めない指定は断る", () => {
  for (const n of [1, 2, 3, 5, 8]) {
    const all = Array.from({ length: n }, (_, i) => shardKeys(rows, `${i + 1}/${n}`)!);
    assert.deepEqual(all.flat().sort(), ["k1", "k2", "k3", "k4", "k5"], `n=${n}`);
    //   Even: the largest and the smallest differ by at most 1 / 偏らない: いちばん多い分割と少ない分割の差は 1 まで
    assert.ok(Math.max(...all.map((x) => x.length)) - Math.min(...all.map((x) => x.length)) <= 1, `n=${n}`);
  }
  for (const bad of ["0/3", "4/3", "1", "a/b", "1/0", "-1/3", "1/3x"]) assert.equal(shardKeys(rows, bad), null, bad);
});

test("まとめ: 違う commit・commit の無い結果・台帳に無い鍵・2 度の結果・結果の無い的のどれか 1 つでもあれば、要約を作らない", () => {
  const a = { name: "a", head: "H", results: { k1: "red", k2: "red", k3: "red" } };
  const b = { name: "b", head: "H", results: { k4: "red", k5: "red" } };
  const codes = (...s: { name: string; head: string | null; results: Record<string, string> }[]) => {
    const m = mergeShards(rows, s, "H", about);
    assert.equal(m.summary === null, m.problems.length > 0);
    return m.problems.map((p) => `${p.code}:${p.n}`);
  };
  assert.deepEqual(codes(a, b), []);
  assert.deepEqual(codes(a, { ...b, head: "G" }), ["heads_differ:1"]);
  assert.deepEqual(codes(a, { ...b, head: null }), ["head_unknown:1"]);
  assert.deepEqual(codes(a, { ...b, results: { ...b.results, zz: "red" } }), ["unknown_key:1"]);
  assert.deepEqual(codes(a, { ...b, results: { ...b.results, k1: "red" } }), ["twice:1"]);
  assert.deepEqual(codes(a), ["missing:2"]);
});

test("要約: 結果の語は 赤・生き残り・動きが変わらない宣言・判定できない（元の語つき）。数が合い、鍵の順に並び、的の中身は書かない", () => {
  const R = rows.map((r) => (r.key === "k5" ? { ...r, equivalent: "same output" } : r));
  const m = mergeShards(R, [{ name: "a", head: "H", results: { k1: "red", k2: "not_red", k3: "died", k4: "not_exact", k5: "not_red" } }], "H", about);
  assert.deepEqual(m.summary!.last_full_run, { ...about, commit: "H", targets: 5, red: 1, survived: 1, equivalent: 1, not_judged: 2 });
  const word: Record<string, string> = { k1: "red", k2: "survived", k3: "not_judged:died", k4: "not_judged:not_exact", k5: "equivalent" };
  assert.deepEqual(m.summary!.results, Object.fromEntries(R.map((r) => [keptKey(r), word[r.key]])));
  assert.deepEqual(Object.keys(m.summary!.results), Object.keys(m.summary!.results).sort());
  assert.doesNotMatch(JSON.stringify(m.summary), /secret/u);
  assert.deepEqual(m.attention.map((x) => x.key).sort(), ["k2", "k3", "k4"]);
  //   A target declared equivalent that turned red has a wrong reason / 動きが変わらないと宣言した的が赤になったら、理由のほうが誤り
  assert.equal(wordOf({ key: "k", equivalent: "x" }, "red"), "red");
  const e = mergeShards([{ key: "k", equivalent: "x" }], [{ name: "a", head: "H", results: { k: "red" } }], "H", about);
  assert.equal(e.attention.length, 1);
});

test("要約: 的ごとにかかった秒を、結果と同じ鍵で残す。秒の無い古い結果でもまとめ、在る分だけを書く", () => {
  const a = { name: "a", head: "H", results: { k1: "red", k2: "red", k3: "red" } }, b = { name: "b", head: "H", results: { k4: "red", k5: "red" } };
  const at = Object.fromEntries(rows.map((r) => [r.key, keptKey(r)]));
  const m = mergeShards(rows, [{ ...a, seconds: { k1: 1.5, k2: 0, k3: 90.2, gone: 7 } }, b], "H", about).summary!;
  assert.deepEqual(m.seconds, { [at.k1]: 1.5, [at.k2]: 0, [at.k3]: 90.2 });
  assert.deepEqual(Object.keys(m.seconds!), Object.keys(m.seconds!).sort());
  assert.equal("seconds" in mergeShards(rows, [a, b], "H", about).summary!, false);
});

test("照らし: 要約に無い的と読めない語の的を記録なしに数え、台帳から消えた的の結果は別に数える", () => {
  const at = Object.fromEntries(rows.map((r) => [r.key, keptKey(r)]));
  const kept = { [at.k1]: "red", [at.k2]: "survived", [at.k3]: "not_judged:died", [at.k4]: "something", old: "red", old2: "red" };
  const c = compareLedger(rows, kept);
  assert.deepEqual(c, { all: 5, none: [at.k5, at.k4], gone: 2, count: { red: 1, survived: 1, equivalent: 0, not_judged: 1 } });
  //   The ledger's own key can be a hand-written id: the same id with other content has no result
  //   台帳の鍵は手書きの番号のことがある: 番号が同じでも中身が違えば記録なし
  assert.equal(compareLedger([{ ...rows[1], find: "rewritten" }], kept).none.length, 1);
  //   Survivor or equivalent is read from today's declaration, both ways / 生き残りか宣言済みかは、いまの宣言で決める（どちらの向きも）
  assert.equal(compareLedger([{ ...rows[2], equivalent: "same" }], kept).count.equivalent, 1);
  assert.equal(compareLedger([rows[2]], { [at.k2]: "equivalent" }).count.survived, 1);
});

test("入口: 分けて、まとめて、照らす。1 回の通しでなければ前の要約に触らず終了値 2、生き残りが在れば書いたうえで終了値 1", () => {
  const top = mkdtempSync(join(tmpdir(), "mutres-"));
  try {
    const repo = join(top, "r"), led = join(repo, ".vicara", "ledger");
    mkdirSync(led, { recursive: true });
    const put = (n: string, v: unknown) => writeFileSync(join(led, n), JSON.stringify(v));
    const muts = [1, 2, 3].map((i) => ({ file: "a.ts", find: `f${i}`, replace: `r${i}`, expect_red: ["TST-1"], key: `key${i}` }));
    put("target.json", { name: "t" });
    put("runners.json", { node: { cmd: ["true"], output: "tap" } });
    put("tests.json", { "TST-1": { name: "x", runner: "node" } });
    put("mutations.json", muts);
    const git = (...a: string[]) => {
      const r = spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim();
    };
    git("init", "-q"); git("add", "."); git("commit", "-qm", "x");
    const head = git("rev-parse", "HEAD");
    const go = (...a: string[]) => {
      const r = spawnSync(process.execPath, [BIN, ...a, "--repo", repo], { encoding: "utf8", env: { ...process.env, MAYNAE_LANG: "en" } });
      return { rc: r.status, out: r.stdout + r.stderr };
    };
    const keys = join(top, "keys"), out = join(top, "sum.json");
    assert.equal(go("pick", "--shard", "2/2", "--out", keys).rc, 0);
    assert.equal(readFileSync(keys, "utf8"), "key2\n");
    assert.equal(go("pick", "--shard", "3/2", "--out", keys).rc, 2);
    const shard = (n: string, results: unknown, h: string | null = head, seconds?: unknown) => {
      const p = join(top, n);
      writeFileSync(p, JSON.stringify({ head: h, results, seconds }));
      return p;
    };
    const merge = (...f: string[]) => go("merge", "--out", out, "--tool", "t1", "--run", "u", "--date", "2026-12-26", "--os", "linux", ...f);
    const a = shard("a.json", { key1: "red", key3: "red" }), b = shard("b.json", { key2: "red" });
    const short = merge(a);
    assert.equal(short.rc, 2);
    assert.ok(short.out.includes(msg("results.missing", { n: 1, at: "key2" }, "en")), short.out);
    assert.equal(existsSync(out), false);
    assert.equal(merge(a, b).rc, 0);
    const first = readFileSync(out, "utf8");
    assert.deepEqual(JSON.parse(first), {
      last_full_run: { date: "2026-12-26", commit: head, tool: "t1", os: "linux", run: "u", targets: 3, red: 3, survived: 0, equivalent: 0, not_judged: 0 },
      results: Object.fromEntries(muts.map((m) => [keptKey(m), "red"])) });
    //   The earlier summary stays when the new results are not one full run / 新しい結果が通しでなければ、前の要約はそのまま
    assert.equal(merge(a, shard("b2.json", { key2: "red" }, "0".repeat(40))).rc, 2);
    assert.equal(merge(a, shard("b3.json", null)).rc, 2);
    assert.equal(readFileSync(out, "utf8"), first);
    const alive = merge(a, shard("b4.json", { key2: "not_red" }));
    assert.equal(alive.rc, 1);
    assert.match(alive.out, /1 key2 survived a\.ts/u);
    assert.equal(JSON.parse(readFileSync(out, "utf8")).results[keptKey(muts[1])], "survived");
    assert.equal(merge(shard("a2.json", { key1: "red", key3: "red" }, head, { key1: 2.5, key3: "long" }), b).rc, 0);
    assert.deepEqual(JSON.parse(readFileSync(out, "utf8")).seconds, { [keptKey(muts[0])]: 2.5 }, "only numbers / 数だけ");
    //   Not written: never the code that means written / 書けないときは「書いた」の終了値にしない
    assert.equal(go("merge", "--out", join(top, "none", "x.json"), "--tool", "t1", "--run", "u", a, b).rc, 2);
    //   Read from the ledger's folder by default; a target whose content changed has a new key / 既定では台帳の folder から読む。中身の変わった的は鍵が新しい
    assert.equal(go("check").rc, 2);
    writeFileSync(join(led, "mutation_results.json"), first);
    put("mutations.json", [muts[0], muts[1], { ...muts[2], find: "f9" }]);
    const c = go("check");
    assert.equal(c.rc, 0, c.out);
    assert.match(c.out, /3 targets in the ledger: 1 without a result, 2 red, .*1 old results/u);
    //   Uncommitted changes: the commit cannot be named / commit していない変更が在ると、どの commit か言えない
    assert.equal(merge(a, b).rc, 2);
  } finally { rmSync(top, { recursive: true, force: true }); }
});
