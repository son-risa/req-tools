// Tests for the generic runner's core (generic runner stage 3, 2026-10-02). Build a small fake target repo in a temporary location and apply to it
// 汎用の走らせ役の芯の試験（汎用の走らせ役 段3、2026-10-02）。小さな作り物の対象 repo を一時の置き場に作って当てる
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, symlinkSync, mkdirSync, lstatSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { abortCurrent, applyMutation, baseline, baselineBlocks, copyRepo, descendants, dropCopy, loadLedger, ownObjects, runOne, runRunner, runnerEnv } from "../src/runner.ts";
import { mutKey } from "../src/ledger.ts";
import { problems } from "../src/target.ts";
import { fromAmate } from "../src/amate-runners.ts";
import { checkRequires } from "../src/requires.ts";
import { KeyedError, msg } from "../src/messages.ts";

// Fake target: one check (TST-1) that looks at VALUE=1 in app.txt, and one check (TST-2) that always passes
// 作り物の対象: app.txt の VALUE=1 を見る検査 1 本（TST-1）と、いつも通る検査 1 本（TST-2）
function fakeRepo(): string {
  const d = mkdtempSync(join(tmpdir(), "fake-target-"));
  writeFileSync(join(d, "app.txt"), "VALUE=1\n# note\n");
  writeFileSync(join(d, "check.mjs"), [
    'import { readFileSync, writeFileSync } from "node:fs";',
    'const ok = readFileSync("app.txt", "utf-8").includes("VALUE=1"); writeFileSync("ran.txt", "");',
    'console.log(JSON.stringify({ test: "TST-1", result: ok ? "pass" : "fail" }));',
    'console.log(JSON.stringify({ test: "TST-2", result: "pass" }));',
    'console.log(JSON.stringify({ done: true, count: 2 }));',
  ].join("\n"));
  writeFileSync(join(d, "contract.mjs"), [
    'import { readFileSync } from "node:fs";',
    'const ok = readFileSync("app.txt", "utf-8").includes("VALUE=1");',
    'console.log(`  ${ok ? "✓" : "✗"} [機構] **値が 1 である**\\t（註）`);',
    'console.log("  ✓ [機構] ほかの検査");',
    'console.log(`\\n  2 件 / 失敗 ${ok ? 0 : 1}`);',
  ].join("\n"));
  //   A timed-out runner **prints partial output (failed, ran to completion) before** stopping. A harness that reads that output misjudges it as red
  //   時間切れの走らせ役は、**途中までの出力（落ちた・走り切った）を出してから**止まる。出力を読んでしまう器は red と誤って判じる
  writeFileSync(join(d, "slow.mjs"), [
    'console.log(JSON.stringify({ test: "TST-4", result: "fail" }));',
    'console.log(JSON.stringify({ done: true, count: 1 }));',
    "setTimeout(() => {}, 5000);",
  ].join("\n"));
  spawnSync("git", ["-C", d, "init", "-q"]);
  spawnSync("git", ["-C", d, "remote", "add", "origin", "https://example.invalid/real.git"]);
  return d;
}

const decl = {
  runners: {
    check: { cmd: ["node", "check.mjs"], timeout_s: 30, output: "jsonl" as const },
    contract: { cmd: ["node", "contract.mjs"], timeout_s: 30, output: "ratchet-contract" as const },
    slow: { cmd: ["node", "slow.mjs"], timeout_s: 1, output: "jsonl" as const },
  },
  tests: {
    "TST-1": { name: "VALUE", runner: "check" },
    "TST-2": { name: "always", runner: "check" },
    "TST-3": { name: "値が 1 である", runner: "contract" },
    "TST-4": { name: "x", runner: "slow" },
    "TST-9": { name: "出てこない", runner: "check" },
  },
};
const mut = (extra: Record<string, unknown>) => ({ file: "app.txt", find: "VALUE=1", replace: "VALUE=2", expect_red: ["TST-1"], ...extra });

test("狙った検査が落ちれば red、原本は 1 バイトも変わらない", async () => {
  const repo = fakeRepo();
  try {
    //   Every file of the original, by name and bytes (.git left out): a new or changed file is caught too /
    //   原本の全部の file を、名前と中身で比べる（.git は除く）。増えた file も、別の file の変化も捕まえる
    const all = () => readdirSync(repo, { recursive: true, encoding: "utf-8" }).filter((f) => !/^\.git(\/|$)/.test(f) && lstatSync(join(repo, f)).isFile())
      .sort().map((f) => [f, readFileSync(join(repo, f), "base64")]);
    const before = all();
    assert.ok(before.some(([f]) => f === "app.txt"));
    assert.equal((await runOne(repo, mut({}), decl)).result, "red");
    assert.deepEqual(all(), before);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("狙いに関係ない所を壊すと not_red", async () => {
  const repo = fakeRepo();
  try { assert.equal((await runOne(repo, mut({ find: "# note", replace: "# changed" }), decl)).result, "not_red"); }
  finally { rmSync(repo, { recursive: true, force: true }); }
});

test("find が見つからなければ unlanded（届かない）", async () => {
  const repo = fakeRepo();
  try { assert.equal((await runOne(repo, mut({ find: "NOPE" }), decl)).result, "unlanded"); }
  finally { rmSync(repo, { recursive: true, force: true }); }
});

test("時間切れは died（赤と分ける）", async () => {
  const repo = fakeRepo();
  try { assert.equal((await runOne(repo, mut({ expect_red: ["TST-4"] }), decl)).result, "died"); }
  finally { rmSync(repo, { recursive: true, force: true }); }
});

test("狙った検査が出力に無ければ unjudged", async () => {
  const repo = fakeRepo();
  try { assert.equal((await runOne(repo, mut({ expect_red: ["TST-9"] }), decl)).result, "unjudged"); }
  finally { rmSync(repo, { recursive: true, force: true }); }
});

test("ratchet の試験の出力の形（✓／✗ と集計の行）も、訳して判じる", async () => {
  const repo = fakeRepo();
  try { assert.equal((await runOne(repo, mut({ expect_red: ["TST-3"] }), decl)).result, "red"); }
  finally { rmSync(repo, { recursive: true, force: true }); }
});

//   The shape of amate's table (stage 4 part 3): run real node --test tap in the dir below (cwd). Remove the parent test's environment (NODE_TEST_CONTEXT)
//   amate の表の形（段4 その3）: 本物の node --test の tap を、下の dir（cwd）で走らせる。親の試験の環境（NODE_TEST_CONTEXT）は外す
function tapRepo(): string {
  const d = fakeRepo();
  mkdirSync(join(d, "sub"));
  writeFileSync(join(d, "sub", "v.test.mjs"), [
    'import { test } from "node:test";',
    'import { readFileSync } from "node:fs";',
    'test("値は 1", () => { if (!readFileSync("../app.txt", "utf-8").includes("VALUE=1")) throw new Error("no"); });',
    'test("いつも通る", () => {});',
  ].join("\n"));
  return d;
}
const tapDecl = {
  runners: {
    tap: { cmd: ["node", "--test", "--test-reporter=tap", "v.test.mjs"], timeout_s: 30, output: "tap" as const, cwd: "sub", unset_env: ["NODE_TEST_CONTEXT"] },
    out: { cmd: ["node", "--test", "--test-reporter=tap", "v.test.mjs"], timeout_s: 30, output: "tap" as const, cwd: "outside", unset_env: ["NODE_TEST_CONTEXT"] },
  },
  tests: { "TST-1": { name: "値は 1", runner: "tap" }, "TST-2": { name: "いつも通る", runner: "tap" }, "TST-3": { name: "値は 1", runner: "out" } },
};

test("tap の形を下の dir（cwd）で走らせ、狙った検査が落ちれば red、関係ない所なら not_red", async () => {
  const repo = tapRepo();
  try {
    assert.equal((await runOne(repo, mut({}), tapDecl)).result, "red");
    assert.equal((await runOne(repo, mut({ find: "# note", replace: "# x" }), tapDecl)).result, "not_red");
    assert.equal((await runOne(repo, mut({ expect_red: ["TST-1"], exact: true }), tapDecl)).result, "red");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("走らせる場所が写しの中に無ければ走らせず died（symlink 越しの外は、写す段が先の中身を写すので起きない）", async () => {
  const repo = tapRepo();
  try {
    const o = await runOne(repo, mut({ expect_red: ["TST-3"] }), tapDecl);
    assert.equal(o.result, "died");
    assert.equal(o.why, msg("run.cwd_missing", { cwd: "outside" }));
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("link_dirs: 写さない dir（node_modules）は元を指す道を張り、依存を使う試験も写しの中で走る。元は変わらない", async () => {
  const repo = fakeRepo();
  mkdirSync(join(repo, "node_modules", "dep"), { recursive: true });
  writeFileSync(join(repo, "node_modules", "dep", "index.mjs"), "export const one = 1;\n");
  writeFileSync(join(repo, "dep-check.mjs"), [
    'import { one } from "./node_modules/dep/index.mjs";',
    'import { readFileSync } from "node:fs";',
    'const ok = one === 1 && readFileSync("app.txt", "utf-8").includes("VALUE=1");',
    'console.log(JSON.stringify({ test: "TST-1", result: ok ? "pass" : "fail" }));',
    'console.log(JSON.stringify({ done: true, count: 1 }));',
  ].join("\n"));
  const d = { runners: { dep: { cmd: ["node", "dep-check.mjs"], timeout_s: 30, output: "jsonl" as const } }, tests: { "TST-1": { name: "x", runner: "dep" } } };
  try {
    assert.equal((await runOne(repo, mut({}), d)).result, "died", "道を張らなければ、依存が見つからずに走り切らない");
    assert.equal((await runOne(repo, mut({}), { ...d, target: { link_dirs: ["node_modules"] } })).result, "red");
    assert.equal((await runOne(repo, mut({ find: "# note", replace: "# x" }), { ...d, target: { link_dirs: ["node_modules"] } })).result, "not_red");
    assert.equal(readFileSync(join(repo, "node_modules", "dep", "index.mjs"), "utf-8"), "export const one = 1;\n");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("loadLedger: promises.json が在れば読み、無ければ読まない", () => {
  const repo = mkdtempSync(join(tmpdir(), "ledger-"));
  mkdirSync(join(repo, "L"));
  for (const f of ["target", "runners", "tests", "mutations"]) writeFileSync(join(repo, "L", f + ".json"), f === "mutations" ? "[]" : "{}");
  try {
    assert.equal(loadLedger(repo, "L").promises, undefined);
    writeFileSync(join(repo, "L", "promises.json"), JSON.stringify({ "PRM-1": { name: "p" } }));
    assert.deepEqual(loadLedger(repo, "L").promises, { "PRM-1": { name: "p" } });
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("loadLedger（2026-12-07）: repo の外の絶対の道の台帳を読み、走らせ役の cmd の {ledger} を台帳の置き場の絶対の道に置き換える", () => {
  const repo = mkdtempSync(join(tmpdir(), "ledger-")), out = mkdtempSync(join(tmpdir(), "outside-"));
  for (const f of ["target", "tests", "mutations"]) writeFileSync(join(out, f + ".json"), f === "mutations" ? "[]" : "{}");
  writeFileSync(join(out, "runners.json"), JSON.stringify({ cargo: { cmd: ["bash", "{ledger}/tap.sh", "x"], timeout_s: 9, output: "tap" } }));
  try {
    const d = loadLedger(repo, out);
    assert.deepEqual(d.runners.cargo.cmd, ["bash", join(out, "tap.sh"), "x"], "repo の下の道でなく、外の置き場そのもの");
    assert.deepEqual(loadLedger(repo, out).runners.cargo.cmd, ["bash", join(out, "tap.sh"), "x"], "2 度読んでも同じ（写しから読み直す回）");
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); }
});

test("loadLedger（G3-1）: 鍵の無い的には中身から鍵を作り（ratchet 自身の台帳と同じ式）、鍵の在る的はそのまま。約束の欄は鍵に入れない", () => {
  const repo = mkdtempSync(join(tmpdir(), "ledger-"));
  mkdirSync(join(repo, "L"));
  for (const f of ["target", "runners", "tests"]) writeFileSync(join(repo, "L", f + ".json"), "{}");
  const a = { file: "a.ts", find: "x", replace: "y", expect_red: ["TST-1"], why: "w", by: "b" };
  writeFileSync(join(repo, "L", "mutations.json"), JSON.stringify([a, { ...a, promise: "PRM-1" }, { ...a, key: "given" }, { ...a, find: "z" }]));
  try {
    const ks = loadLedger(repo, "L").mutations.map((m) => m.key);
    assert.equal(ks[0], mutKey(a as never), "ratchet 自身の台帳と同じ式");
    assert.equal(ks[1], ks[0], "約束へのつなぎは鍵を変えない");
    assert.equal(ks[2], "given", "鍵の在る的はそのまま");
    assert.notEqual(ks[3], ks[0], "中身が違えば鍵も違う");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("--early（速くする手 A）: 狙った検査が赤と出た時点で止めて red。止めない回と同じ判定で、ずっと早い。exact では止めない", async () => {
  const repo = tapRepo();
  //   After the targeted check (value is 1), place a check that takes 3 seconds
  //   狙う検査（値は 1）の後に、3 秒かかる検査を置く
  writeFileSync(join(repo, "sub", "v.test.mjs"), [
    'import { test } from "node:test";',
    'import { readFileSync } from "node:fs";',
    'test("値は 1", () => { if (!readFileSync("../app.txt", "utf-8").includes("VALUE=1")) throw new Error("no"); });',
    'test("遅い検査", async () => { await new Promise((r) => setTimeout(r, 3000)); });',
  ].join("\n"));
  try {
    const slow = await runOne(repo, mut({}), tapDecl);
    const fast = await runOne(repo, mut({}), tapDecl, { early: true });
    assert.equal(slow.result, "red");
    assert.equal(fast.result, "red", "止めない回と同じ判定");
    assert.equal(fast.early, true);
    assert.ok(slow.seconds >= 3, `止めない回は遅い検査を待つ（${slow.seconds} 秒）`);
    assert.ok(fast.seconds < slow.seconds - 2, `止めた回は早い（${fast.seconds} 秒 ／ ${slow.seconds} 秒）`);
    const notRed = await runOne(repo, mut({ find: "# note", replace: "# x" }), tapDecl, { early: true });
    assert.equal(notRed.result, "not_red", "赤にならない回は最後まで走って not_red");
    assert.equal(notRed.early, undefined);
    //   Even with 2 targeted checks (the 1st comes out red and stops, the 2nd is not in the output), red (a drift found in amate's copy)
    //   狙う検査が 2 本（1 本目が赤と出て止まり、2 本目は出力に無い）でも red（amate の写しで見つかったずれ）
    const two = await runOne(repo, mut({ expect_red: ["TST-1", "TST-2"] }), tapDecl, { early: true });
    assert.equal(two.result, "red");
    assert.equal(two.early, true);
    const ex = await runOne(repo, mut({ exact: true }), tapDecl, { early: true });
    assert.equal(ex.early, undefined, "exact の変異では止めない（巻き添えが途中までしか分からないため）");
    assert.equal(ex.result, "red");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("塊の境目で多バイトの字（✗）が割れても、その行を読む（狙いは red、巻き添えの ✗ も消えず exact は not_exact）", async () => {
  const repo = fakeRepo();
  //   A child that splits the 3 bytes of ✗ into 2 writes, sleeping 0.2 seconds in between (the marks shape)
  //   ✗ の 3 バイトを 2 回の書き込みに割り、間に 0.2 秒寝る子（marks の形）
  writeFileSync(join(repo, "split.mjs"), [
    'import { readFileSync } from "node:fs";',
    'const ok = readFileSync("app.txt", "utf-8").includes("VALUE=1");',
    'const x = Buffer.from("✗");',
    'const w = (b) => new Promise((r) => process.stdout.write(b, r));',
    'const sleep = (ms) => new Promise((r) => setTimeout(r, ms));',
    'if (ok) await w("  ✓ 狙いの検査\\n"); else { await w(x.subarray(0, 1)); await sleep(200); await w(Buffer.concat([x.subarray(1), Buffer.from(" 狙いの検査\\n")])); }',
    'if (ok) await w("  ✓ 巻き添えの検査\\n"); else { await w(Buffer.from("  ")); await w(x.subarray(0, 2)); await sleep(200); await w(Buffer.concat([x.subarray(2), Buffer.from(" 巻き添えの検査\\n")])); }',
    'await w("\\n  判定: おわり\\n");',
  ].join("\n"));
  const d = { runners: { m: { cmd: ["node", "split.mjs"], timeout_s: 30, output: "marks" as const } },
    tests: { "TST-1": { name: "狙いの検査", runner: "m" }, "TST-2": { name: "巻き添えの検査", runner: "m" } } };
  try {
    assert.equal((await runOne(repo, mut({}), d)).result, "red");
    assert.equal((await runOne(repo, mut({ exact: true }), d)).result, "not_exact", "巻き添えの ✗ が割れても消えない");
    assert.equal((await runOne(repo, mut({}), d, { early: true })).early, true, "割れた ✗ でも早く止まる");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("requires: 足りなければ走らせずに unjudged、理由は unrunnable に残る（知らない名前は宣言の食い違い）", async () => {
  const repo = fakeRepo();
  //   Something that should not exist on this machine: an upstream fetch source (the fake repo has none)
  //   この機械に無いはずのもの: upstream の取り先（作り物の repo には無い）
  const d = { runners: { check: { ...decl.runners.check, requires: ["upstream-remote"] } }, tests: { "TST-1": { name: "VALUE", runner: "check" } } };
  try {
    const o = await runOne(repo, mut({}), d);
    assert.equal(o.result, "unjudged");
    assert.equal(o.unrunnableCode, "requires_missing", o.unrunnable);
    assert.ok((o.unrunnable ?? "").startsWith("requires: upstream-remote"), o.unrunnable);
    const ok = await runOne(repo, mut({}), { ...d, runners: { check: { ...decl.runners.check, requires: ["curl"] } } });
    assert.equal(ok.result, "red", "足りていれば走らせる（curl はこの機械に在る）");
    assert.equal(problems({ target: { name: "t" }, runners: { a: { cmd: ["x"], timeout_s: 1, output: "jsonl", requires: ["no-such-thing"] } } }).length, 1);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

//   2026-11-14, agreed with amate: postgres = DATABASE_URL is set, psql connects, and the role may create databases. A fake psql on PATH plays the server
//   2026-11-14、amate と合意: postgres は DATABASE_URL が在る・psql でつながる・その役割がデータベースを作れる。PATH の作り物の psql が server の役
test("requires: postgres は DATABASE_URL・つながる・作れる の 3 つを見て、psql が無ければ足りない。理由に URL を出さない", async () => {
  const bin = mkdtempSync(join(tmpdir(), "fake-psql-"));
  const empty = mkdtempSync(join(tmpdir(), "no-psql-"));
  writeFileSync(join(bin, "psql"), [
    "#!/bin/sh",
    'case "$3" in',
    '  "select 1") [ "$FAKE_PG" = down ] && exit 2; [ "$FAKE_PG" = hang ] && exec sleep 30; echo 1 ;;',
    '  *) [ "$FAKE_PG" = nocreate ] && echo f || echo t ;;',
    "esac", ""].join("\n"), { mode: 0o755 });
  const url = "postgres://secret-user:secret-pass@db.example:5432/x";
  const at = (env: Record<string, string | undefined>) => checkRequires(["postgres"], bin, { PATH: bin, ...env } as NodeJS.ProcessEnv);
  try {
    assert.deepEqual(await at({ DATABASE_URL: url }), [], "3 つとも足りていれば空");
    const lack = [
      await at({}),
      await at({ DATABASE_URL: url, PATH: empty }),
      await at({ DATABASE_URL: url, FAKE_PG: "down" }),
      await at({ DATABASE_URL: url, FAKE_PG: "nocreate" }),
    ];
    assert.deepEqual(lack.map((x) => x.length), [1, 1, 1, 1], JSON.stringify(lack));
    assert.deepEqual(lack.map((x) => x[0]), [
      "postgres: " + msg("requires.postgres_no_url"),
      "postgres: " + msg("requires.postgres_no_psql"),
      "postgres: " + msg("requires.postgres_unreachable", { rc: "2" }),
      "postgres: " + msg("requires.postgres_cannot_create"),
    ]);
    assert.ok(lack.flat().every((x) => !x.includes("secret")), "理由に URL の中身が出た");
    //   A psql that hangs past the 10-second limit is "cannot connect", not "no psql" ／ 10 秒の上限を越えて固まる psql は「つながらない」で、「psql が無い」ではない
    const hang = await at({ DATABASE_URL: url, FAKE_PG: "hang", PATH: bin + ":/bin:/usr/bin" });
    assert.deepEqual(hang, ["postgres: " + msg("requires.postgres_unreachable", { rc: "null" })]);
    assert.deepEqual(problems({ target: { name: "t" }, runners: { a: { cmd: ["x"], timeout_s: 1, output: "jsonl", requires: ["postgres"] } } }), [],
      "postgres を宣言の食い違いと読んだ");
  } finally { rmSync(bin, { recursive: true, force: true }); rmSync(empty, { recursive: true, force: true }); }
});

test("setup: 変異を当てた後の写しの中で走らせる（元の file を壊す変異も効く）。失敗したら unjudged で理由が残る", async () => {
  const repo = fakeRepo();
  //   setup builds built.txt from app.txt, and the check looks at built.txt (a mutation that breaks the build source)
  //   setup が app.txt から built.txt を組み立て、検査は built.txt を見る（組み立ての元を壊す変異）
  writeFileSync(join(repo, "build.mjs"), 'import { readFileSync, writeFileSync } from "node:fs"; writeFileSync("built.txt", readFileSync("app.txt", "utf-8"));');
  writeFileSync(join(repo, "built-check.mjs"), [
    'import { readFileSync } from "node:fs";',
    'const ok = readFileSync("built.txt", "utf-8").includes("VALUE=1");',
    'console.log(JSON.stringify({ test: "TST-1", result: ok ? "pass" : "fail" }));',
    'console.log(JSON.stringify({ done: true, count: 1 }));',
  ].join("\n"));
  writeFileSync(join(repo, "built.txt"), "VALUE=1\n");   // already built in the original (also goes into the copy) ／ 元で組み立て済み（写しにも入る）
  const r = { cmd: ["node", "built-check.mjs"], timeout_s: 30, output: "jsonl" as const };
  const tests = { "TST-1": { name: "x", runner: "b" } };
  try {
    assert.equal((await runOne(repo, mut({}), { runners: { b: r }, tests })).result, "not_red", "setup が無ければ、組み立て済みの古い物を見て緑のまま（偽の空洞）");
    assert.equal((await runOne(repo, mut({}), { runners: { b: { ...r, setup: [{ command: ["node", "build.mjs"], inputs: ["app.txt"] }] } }, tests })).result, "red");
    const bad = await runOne(repo, mut({}), { runners: { b: { ...r, setup: [{ command: ["node", "-e", "process.exit(3)"] }] } }, tests });
    assert.equal(bad.result, "unjudged");
    assert.equal(bad.unrunnableCode, "setup_failed");
    assert.ok((bad.unrunnable ?? "").startsWith(msg("run.setup_failed", { cmd: "node -e process.exit(3)", rc: 3, signal: "", tail: "" }).trim()), bad.unrunnable);
    assert.equal(readFileSync(join(repo, "built.txt"), "utf-8"), "VALUE=1\n", "元の組み立て済みの物は変わらない");
    //   A setup that ignores TERM is stopped as a group at the limit (1 second) and is unjudged. No grandchildren remain either
    //   TERM を無視する setup は、上限（1 秒）で組ごと止まって unjudged。孫も残らない
    const mark = join(repo, "grandchild-mark");
    const slow = { ...r, timeout_s: 1, setup: [{ command: ["bash", "-c", `trap '' TERM; (sleep 3; touch ${mark}) & sleep 30`] }] };
    const t1 = Date.now();
    const to = await runOne(repo, mut({}), { runners: { b: slow }, tests });
    assert.equal(to.result, "unjudged");
    assert.equal(to.unrunnableCode, "setup_failed");
    assert.equal(to.unrunnable, msg("run.setup_timed_out", { cmd: slow.setup[0].command.join(" "), seconds: 1 }));
    assert.ok(Date.now() - t1 < 4000, `上限で止まる（${Date.now() - t1} ms）`);
    await new Promise((res) => setTimeout(res, 3500));
    assert.equal(existsSync(mark), false, "孫が残っていない");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("baseline: 元のままで pass の検査を狙う変異だけを当ててよい。fail・出力に無い・走り切らない・前提が足りない は理由つきで止める", async () => {
  const repo = fakeRepo();
  try {
    const ok = await baseline(repo, "check", decl);
    assert.equal(ok.done, true);
    assert.equal(existsSync(join(repo, "ran.txt")), false, "土台が原本の中で走った");
    assert.equal(baselineBlocks(ok, ["TST-1"]), null, "TST-1 は元のままで pass");
    //   Checked by reason code and message key, not by wording (2026-10-05) ／ 言い回しでなく理由の鍵と文の鍵で確かめる（2026-10-05）
    assert.equal(baselineBlocks(ok, ["TST-9"])?.code, "baseline_not_pass");
    assert.ok(baselineBlocks(ok, ["TST-9"])!.text.includes("TST-9=" + msg("reason.not_in_output")));
    //   A check that is red from the start (a repo with app.txt set to VALUE=2 from the start)
    //   元から赤い検査（app.txt を元から VALUE=2 にした repo）
    writeFileSync(join(repo, "app.txt"), "VALUE=2\n# note\n");
    const red = await baseline(repo, "check", decl);
    assert.equal(baselineBlocks(red, ["TST-1"])?.code, "baseline_not_pass", "元から赤い検査を狙う変異は止める");
    assert.ok(baselineBlocks(red, ["TST-1"])!.text.includes("TST-1=fail"));
    const slow = await baseline(repo, "slow", decl);
    assert.equal(baselineBlocks(slow, ["TST-4"])?.code, "baseline_incomplete", "時間切れは走り切らない");
    const lack = await baseline(repo, "check", { ...decl, runners: { check: { ...decl.runners.check, requires: ["upstream-remote"] } } });
    assert.equal(baselineBlocks(lack, ["TST-1"])?.code, "baseline_incomplete", "前提が足りなければ止める");
    assert.ok(baselineBlocks(lack, ["TST-1"])!.text.includes("requires: upstream-remote"));
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("写しは押し先・取り先を無効にし、走り終えたら消す", async () => {
  const repo = fakeRepo();
  const { tmp, root } = copyRepo(repo);
  try {
    const url = spawnSync("git", ["-C", root, "remote", "get-url", "origin"], { encoding: "utf-8" }).stdout.trim();
    const push = spawnSync("git", ["-C", root, "remote", "get-url", "--push", "origin"], { encoding: "utf-8" }).stdout.trim();
    assert.equal(url, "no-fetch://mutation-clone");
    assert.equal(push, "no-push://mutation-clone");
    assert.equal(applyMutation(root, mut({})), true);
    assert.equal(readFileSync(join(repo, "app.txt"), "utf-8").includes("VALUE=1"), true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
  assert.equal(existsSync(tmp), false);
});

test("runOne は走り終えたら写しを消す（一時の置き場が溜まらない）", async () => {
  const repo = fakeRepo();
  //   Have it copy into a temporary location just for this test and count only there (the shared $TMPDIR gets other tests running alongside and the current harness's copies, and is flaky)
  //   この試験だけの一時の置き場に写させ、そこだけを数える（共有の $TMPDIR は、並んで走るほかの試験や今の器の写しが入って揺れる）
  const priv = mkdtempSync(join(tmpdir(), "runner-tmp-"));
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = priv;
  try {
    await runOne(repo, mut({}), decl);
    await runOne(repo, mut({ find: "NOPE" }), decl);
    assert.deepEqual(readdirSync(priv).filter((x) => x.startsWith("mut-")), []);
  } finally {
    if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
    rmSync(priv, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test("走らせ役の環境: 足す・外す・${TMP} を走行の一時の置き場に展開する", async () => {
  const env = runnerEnv({ cmd: ["x"], timeout_s: 1, output: "jsonl", env: { A: "${TMP}/a", B: "b" }, unset_env: ["DROP"] }, "/tmp/run1", { DROP: "1", KEEP: "k" });
  assert.equal(env.A, "/tmp/run1/a");
  assert.equal(env.B, "b");
  assert.equal(env.KEEP, "k");
  assert.equal("DROP" in env, false);
  assert.equal(env.TMPDIR, "/tmp/run1/tmp", "試験の一時の置き場は走行の一時の置き場の中");
  assert.equal(runnerEnv({ cmd: ["x"], timeout_s: 1, output: "jsonl", env: { TMPDIR: "${TMP}/own" } }, "/tmp/run1", {}).TMPDIR, "/tmp/run1/own", "宣言の env が TMPDIR を持てばそちらが勝つ");
});

test("SIGKILL で止めた試験（--early）が作った一時の置き場も、共有の $TMPDIR に残らない", async () => {
  const repo = fakeRepo();
  const shared = mkdtempSync(join(tmpdir(), "shared-tmp-"));
  //   A child that, after the targeted check fails, creates its own temporary location and then sleeps (when stopped, it is SIGKILLed before cleanup)
  //   狙う検査が落ちた後、自分の一時の置き場を作ってから眠る子（止めると、片づけの前に SIGKILL される）
  writeFileSync(join(repo, "mk.mjs"), [
    'import { readFileSync, mkdtempSync } from "node:fs";',
    'import { tmpdir } from "node:os";',
    'import { join } from "node:path";',
    'mkdtempSync(join(tmpdir(), "child-own-"));',
    'const ok = readFileSync("app.txt", "utf-8").includes("VALUE=1");',
    'console.log(JSON.stringify({ test: "TST-1", result: ok ? "pass" : "fail" }));',
    'await new Promise((r) => setTimeout(r, 3000));',
    'console.log(JSON.stringify({ done: true, count: 1 }));',
  ].join("\n"));
  const d = { runners: { mk: { cmd: ["node", "mk.mjs"], timeout_s: 30, output: "jsonl" as const } }, tests: { "TST-1": { name: "x", runner: "mk" } } };
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = shared;
  try {
    const o = await runOne(repo, mut({}), d, { early: true });
    assert.equal(o.result, "red");
    assert.equal(o.early, true);
    assert.deepEqual(readdirSync(shared).filter((x) => x.startsWith("child-own-")), [], "子の置き場は写しの中に作られ、写しと一緒に消える");
    assert.deepEqual(readdirSync(shared).filter((x) => x.startsWith("mut-")), [], "写しも残らない");
  } finally {
    if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
    rmSync(shared, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test("相対の symlink 越しの変異でも、元の repo は変わらない（写しは symlink の先の中身を写す）", async () => {
  const repo = fakeRepo();
  try {
    mkdirSync(join(repo, "src"));
    writeFileSync(join(repo, "src", "a.txt"), "ORIGINAL\n");
    symlinkSync("src/a.txt", join(repo, "link.txt"));
    await runOne(repo, { file: "link.txt", find: "ORIGINAL", replace: "MUTATED", expect_red: ["TST-1"] }, decl);
    assert.equal(readFileSync(join(repo, "src", "a.txt"), "utf-8"), "ORIGINAL\n");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

const bashRunner = (script: string, timeout_s: number) => ({ cmd: ["bash", "-c", script], timeout_s, output: "jsonl" as const });

test("時間切れでは、TERM を無視する子も上限で止まり、孫も残らない", async () => {
  const repo = fakeRepo();
  const mark = join(repo, "grandchild-was-alive");
  try {
    const d2 = { ...decl, runners: { ...decl.runners, slow: bashRunner(`(sleep 2; touch ${mark}) & trap '' TERM; sleep 30`, 1) } };
    const t0 = Date.now();
    const r = await runOne(repo, mut({ expect_red: ["TST-4"] }), d2);
    assert.equal(r.result, "died");
    assert.ok(Date.now() - t0 < 6000, `戻るまで ${Date.now() - t0} ms`);
    assert.ok((r.why ?? "").startsWith(msg("run.timed_out", { seconds: 1 })), r.why);
    await new Promise((res) => setTimeout(res, 2500));
    assert.equal(existsSync(mark), false, "孫が生き残って印を置いた");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("子が走り切った後、孫が出力をつかんでいても待ち続けず、走り切ったと読む", async () => {
  const repo = fakeRepo();
  try {
    const script = `sleep 6 & echo '{"test":"TST-4","result":"fail"}'; echo '{"done":true,"count":1}'`;
    const d2 = { ...decl, runners: { ...decl.runners, slow: bashRunner(script, 10) } };
    const t0 = Date.now();
    const r = await runOne(repo, mut({ expect_red: ["TST-4"] }), d2);
    assert.equal(r.result, "red");
    assert.ok(Date.now() - t0 < 4000, `戻るまで ${Date.now() - t0} ms`);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

//   The two guards (dereference in the copy stage ／ "is it outside the copy" in the apply stage) overlap, so the original stays protected even with one removed.
//   Unless each is checked separately, the test passes whichever guard is removed (candidate N-53 "with two gates, the hole in the back one is invisible while the front one is stopping things")
//   2 つの守り（写す段の dereference ／ 当てる段の「写しの外か」）は重なっていて、片方を外しても元は守られる。
//   片方ずつ確かめないと、どちらの守りが外れても試験が通る（候補 N-53「門が 2 枚あると、手前が止めている間は奥の穴が見えない」）
test("写す段だけ: 写しの中の symlink は、先の中身を持つふつうの file になる", async () => {
  const repo = fakeRepo();
  try {
    mkdirSync(join(repo, "src"));
    writeFileSync(join(repo, "src", "a.txt"), "ORIGINAL\n");
    symlinkSync("src/a.txt", join(repo, "link.txt"));
    const { tmp, root } = copyRepo(repo);
    try {
      assert.equal(lstatSync(join(root, "link.txt")).isSymbolicLink(), false);
      assert.equal(readFileSync(join(root, "link.txt"), "utf-8"), "ORIGINAL\n");
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("link_dirs: 張った道は写しの中で追跡外の file に見えない（`node_modules/` の無視でも、写しの写しが「書き換えあり」にならない）", () => {
  const repo = fakeRepo(), nm = mkdtempSync(join(tmpdir(), "nm-"));
  const g = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf-8" });
  try {
    writeFileSync(join(repo, ".gitignore"), "node_modules/\n");
    g(repo, "init", "-q"); g(repo, "add", "-A"); g(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
    symlinkSync(nm, join(repo, "node_modules"));
    const a = copyRepo(repo, ["node_modules"]);
    try {
      assert.equal(lstatSync(join(a.root, "node_modules")).isSymbolicLink(), true);
      assert.equal(g(a.root, "status", "--porcelain").stdout, "");
      const b = copyRepo(a.root, ["node_modules"]);
      try { assert.equal(g(b.root, "status", "--porcelain").stdout, ""); } finally { rmSync(b.tmp, { recursive: true, force: true }); }
    } finally { rmSync(a.tmp, { recursive: true, force: true }); }
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(nm, { recursive: true, force: true }); }
});

//   10-04, amate-dev's report: copying from a worktree left the index empty, and tests that walk files with `git ls-files` went red only inside the copy
//   10-04、amate-dev の報告: 作業木から写すと index が空になり、`git ls-files` で file を歩く試験が写しの中だけ赤になった
test("写す段だけ: 作業木（.git が file）から写しても、追跡下の file の一覧は元と同じ（追跡していない file は載せない）", async () => {
  const repo = fakeRepo(), wt = mkdtempSync(join(tmpdir(), "wt-")) + "/w";
  const g = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf-8" });
  try {
    g(repo, "init", "-q"); g(repo, "add", "-A"); g(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
    assert.equal(g(repo, "worktree", "add", "-q", wt).status, 0);
    //   Names that hit glob or a leading `:` (ratchetreview review). Untracked a1.txt and bzzz.txt must not be included, and :c.txt must not come out empty
    //   glob・先頭の `:` に当たる名前（ratchetreview の査読）。追跡外の a1.txt・bzzz.txt が載らないこと、:c.txt で空にならないこと
    for (const f of ["a[1].txt", "b*.txt", ":c.txt"]) writeFileSync(join(wt, f), "t\n");
    g(wt, "add", "--", "a[1].txt", "b*.txt", "./:c.txt");
    g(wt, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "names");
    for (const f of ["untracked.txt", "a1.txt", "bzzz.txt"]) writeFileSync(join(wt, f), "x\n");
    assert.equal(lstatSync(join(wt, ".git")).isDirectory(), false);
    const want = g(wt, "ls-files").stdout;
    assert.ok(want.split("\n").filter(Boolean).length >= 6, `元の一覧が読めていない: ${want}`);
    assert.ok(want.includes("a[1].txt") && want.includes(":c.txt") && !want.includes("a1.txt"), `作り物の名前が意図どおりでない: ${want}`);
    const { tmp, root } = copyRepo(wt);
    try {
      assert.equal(g(root, "ls-files").stdout, want);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  } finally {
    rmSync(join(wt, ".."), { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

//   10-29: a plain clone's .git was copied whole per target (about 1000 files and 23 MB: objects, reflogs, the worktrees' records).
//   The copy now points at the original objects (alternates) and copies only config, refs, HEAD and the index
//   10-29: ふつうの clone の .git を的ごとに丸ごと写していた（約 1000 file・23 MB: object・reflog・作業木の記録）。
//   写しは元の object を参照し（alternates）、config・参照・HEAD・index だけを写す
test("写す段だけ: ふつうの clone から写すと、object・reflog・作業木の記録は写さず、履歴・枝・リモートの参照・追跡下の一覧は元と同じに見える", async () => {
  const repo = fakeRepo(), wt = mkdtempSync(join(tmpdir(), "wt-")) + "/w";
  const g = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf-8" });
  try {
    g(repo, "init", "-q"); g(repo, "add", "-A"); g(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first");
    g(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", "second");
    g(repo, "update-ref", "refs/remotes/origin/main", "HEAD~1");
    assert.equal(g(repo, "worktree", "add", "-q", "-b", "work", wt).status, 0);
    assert.ok(existsSync(join(repo, ".git", "logs")) && existsSync(join(repo, ".git", "worktrees")), "元に reflog と作業木の記録が在る");
    const { tmp, root } = copyRepo(repo);
    try {
      assert.equal(existsSync(join(root, ".git", "logs")), false, "reflog は写さない");
      assert.equal(existsSync(join(root, ".git", "worktrees")), false, "作業木の記録は写さない");
      const loose = spawnSync("find", [join(root, ".git", "objects"), "-type", "f", "!", "-path", "*/info/*"], { encoding: "utf-8" }).stdout.trim();
      assert.equal(loose, "", "object は写さない（alternates で元を読む）");
      assert.equal(g(root, "rev-parse", "HEAD").stdout, g(repo, "rev-parse", "HEAD").stdout);
      assert.equal(g(root, "log", "--format=%s").stdout, "second\nfirst\n");
      assert.equal(g(root, "rev-parse", "origin/main").stdout, g(repo, "rev-parse", "HEAD~1").stdout);
      assert.equal(g(root, "ls-files").stdout, g(repo, "ls-files").stdout);
      assert.equal(g(root, "diff", "--stat", "HEAD").stdout, "", "写しの中で index と object が食い違わない");
      assert.equal(g(root, "fsck", "--connectivity-only").status, 0);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
    assert.equal(g(repo, "rev-parse", "HEAD~1").status, 0, "写しを消しても元の object は残る");
  } finally {
    rmSync(join(wt, ".."), { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

//   10-04: translate and read amate's ledger location (runners.json is a list of rows, no target.json) at the entry point (it used to be converted by hand)
//   10-05, reported by amate-dev: a copy made from a worktree had no refs or HEAD, so tests that read refs/remotes/upstream went red only inside the copy
//   10-05、amate-dev の報告: 作業木から作った写しに参照も HEAD も無く、refs/remotes/upstream を読む試験が写しの中だけ赤になった
test("写す段だけ: 作業木から写しても、HEAD・枝・リモートの参照・履歴が元と同じに見える", async () => {
  const repo = fakeRepo(), wt = mkdtempSync(join(tmpdir(), "wt-")) + "/w";
  const g = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf-8" });
  try {
    g(repo, "init", "-q"); g(repo, "add", "-A"); g(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first");
    g(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", "second");
    g(repo, "update-ref", "refs/remotes/upstream/main", "HEAD~1");
    assert.equal(g(repo, "worktree", "add", "-q", "-b", "work", wt).status, 0);
    const { tmp, root } = copyRepo(wt);
    try {
      assert.equal(g(root, "rev-parse", "HEAD").stdout, g(wt, "rev-parse", "HEAD").stdout);
      assert.equal(g(root, "symbolic-ref", "HEAD").stdout.trim(), "refs/heads/work");
      assert.equal(g(root, "rev-parse", "refs/remotes/upstream/main").stdout, g(wt, "rev-parse", "refs/remotes/upstream/main").stdout);
      assert.equal(g(root, "log", "--format=%s").stdout, "second\nfirst\n");
      assert.equal(g(root, "diff", "--name-only", "HEAD").stdout, "");
      assert.equal(g(root, "ls-files").stdout, g(wt, "ls-files").stdout);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  } finally {
    rmSync(join(wt, ".."), { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

//   2026-12-04, reported by amate: two upstream refs that differ only in case stopped the copy on macOS ("cannot lock ref").
//   The original holds them in packed-refs (as a fetch on macOS leaves them); the copy must carry both, with their own values
//   2026-12-04、amate の報告: 大文字と小文字だけが違う上流の参照 2 本で、macOS の写しが止まった（"cannot lock ref"）。
//   元は packed-refs に持っている（macOS の fetch がそう残す）。写しは 2 本とも、それぞれの値のまま運ぶ
test("写す段だけ: 作業木から写すとき、大文字と小文字だけが違う参照 2 本も両方そのまま運ぶ", async () => {
  const repo = fakeRepo(), wt = mkdtempSync(join(tmpdir(), "wt-")) + "/w";
  const g = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf-8" });
  try {
    g(repo, "init", "-q"); g(repo, "add", "-A"); g(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first");
    g(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", "second");
    const [a, b] = [g(repo, "rev-parse", "HEAD").stdout.trim(), g(repo, "rev-parse", "HEAD~1").stdout.trim()];
    g(repo, "pack-refs", "--all");
    writeFileSync(join(repo, ".git", "packed-refs"), readFileSync(join(repo, ".git", "packed-refs"), "utf-8")
      + `${a} refs/remotes/upstream/sec/x-GHSA-1\n${b} refs/remotes/upstream/sec/x-ghsa-1\n`);
    assert.equal(g(repo, "rev-parse", "refs/remotes/upstream/sec/x-ghsa-1").stdout.trim(), b, "元で 2 本が読める");
    assert.equal(g(repo, "worktree", "add", "-q", "-b", "work", wt).status, 0);
    const { tmp, root } = copyRepo(wt);
    try {
      assert.equal(g(root, "rev-parse", "refs/remotes/upstream/sec/x-GHSA-1").stdout.trim(), a);
      assert.equal(g(root, "rev-parse", "refs/remotes/upstream/sec/x-ghsa-1").stdout.trim(), b);
      assert.equal(g(root, "symbolic-ref", "HEAD").stdout.trim(), "refs/heads/work");
      assert.equal(g(root, "rev-parse", "HEAD").stdout, g(wt, "rev-parse", "HEAD").stdout);
      assert.equal(g(root, "fsck", "--connectivity-only").status, 0);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  } finally {
    rmSync(join(wt, ".."), { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

//   10-05, ratchetreview's review: rebuilding the copy's index from HEAD and the tracked files brought back files unstaged with `git rm --cached`
//   10-05、ratchetreview の査読: 写しの index を HEAD と追跡下の file から作り直すと、`git rm --cached` した file が追跡下に戻った
test("写す段だけ: 作業木で stage した変化（消しただけ・rm --cached・rm・足して add）も、写しの ls-files と status が元と同じ", async () => {
  const repo = fakeRepo(), wt = mkdtempSync(join(tmpdir(), "wt-")) + "/w";
  const g = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf-8" });
  try {
    for (const f of ["keep.txt", "deleted.txt", "rmcached.txt", "rmstaged.txt"]) writeFileSync(join(repo, f), f + "\n");
    g(repo, "init", "-q"); g(repo, "add", "-A"); g(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first");
    assert.equal(g(repo, "worktree", "add", "-q", "--detach", wt).status, 0);
    rmSync(join(wt, "deleted.txt"));
    g(wt, "rm", "-q", "--cached", "rmcached.txt");
    g(wt, "rm", "-q", "rmstaged.txt");
    writeFileSync(join(wt, "new.txt"), "n\n"); g(wt, "add", "new.txt");
    const { tmp, root } = copyRepo(wt);
    try {
      assert.equal(g(root, "ls-files").stdout, g(wt, "ls-files").stdout);
      assert.equal(g(root, "status", "--porcelain").stdout, g(wt, "status", "--porcelain").stdout);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  } finally {
    rmSync(join(wt, ".."), { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

//   Stage 6 B (2026-10-05): short scripts. The same three safety rules as the current Python harness (runner.ts, above sliceOk)
//   段6 B（2026-10-05）: 短い台本。安全装置は今の Python の器と同じ 3 つ（runner.ts の sliceOk の上）
//   Each case uses its own runner id, because the "runs green without the mutation" check is remembered per runner and target
//   「変異なしで緑」の確かめは走らせ役と的ごとに覚えるので、場合ごとに別の走らせ役の id を使う
const writeShort = (body: string) => ["node", "-e", `require("fs").writeFileSync("short.mjs", ${JSON.stringify(body)})`, "{{name}}"];
const SHORT_COPY = { cmd: ["node", "-e", 'require("fs").copyFileSync("check.mjs", "short.mjs")', "{{name}}"], run: ["node", "short.mjs"] };
const SHORT_ALWAYS_PASS = { cmd: writeShort('console.log(JSON.stringify({ test: "TST-1", result: "pass" })); console.log(JSON.stringify({ done: true, count: 1 }));'), run: ["node", "short.mjs"] };
const SHORT_RED = { cmd: writeShort('console.log(JSON.stringify({ test: "TST-1", result: "fail" })); console.log(JSON.stringify({ done: true, count: 1 }));'), run: ["node", "short.mjs"] };
const sliceDecl = (rid: string, slice: Record<string, unknown>) => ({
  runners: { [rid]: { ...decl.runners.check, slice } as never }, tests: { "TST-1": { name: "VALUE", runner: rid }, "TST-2": { name: "always", runner: rid } } });

test("短い台本: 変異なしで緑なら先に短い台本で当て、赤なら sliced で確定する（--slice のときだけ）", async () => {
  const repo = fakeRepo();
  try {
    const o = await runOne(repo, mut({}), sliceDecl("s-use", SHORT_COPY), { slice: true });
    assert.equal(o.result, "red");
    assert.equal(o.sliced, true);
    const off = await runOne(repo, mut({}), sliceDecl("s-off", SHORT_COPY), {});
    assert.equal(off.result, "red");
    assert.equal(off.sliced, undefined, "--slice が無ければ使わない");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("短い台本: 赤くならなければ丸ごとで当て直す／変異なしで緑でなければ使わない", async () => {
  const repo = fakeRepo();
  try {
    const back = await runOne(repo, mut({}), sliceDecl("s-back", SHORT_ALWAYS_PASS), { slice: true });
    assert.equal(back.result, "red", "短い台本は通ったが、丸ごとで赤");
    assert.equal(back.sliced, undefined);
    const bad = await runOne(repo, mut({}), sliceDecl("s-bad", SHORT_RED), { slice: true });
    assert.equal(bad.result, "red", "短い台本が元から赤いので使わず、丸ごとで判じる");
    assert.equal(bad.sliced, undefined);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("短い台本: exact の的・skip_files への変異には使わない", async () => {
  const repo = fakeRepo();
  try {
    const ex = await runOne(repo, mut({ exact: true }), sliceDecl("s-exact", SHORT_COPY), { slice: true });
    assert.equal(ex.sliced, undefined, "exact");
    const sk = await runOne(repo, mut({}), sliceDecl("s-skip", { ...SHORT_COPY, skip_files: ["app.txt"] }), { slice: true });
    assert.equal(sk.sliced, undefined, "skip_files");
    for (const o of [ex, sk]) assert.equal(o.result, "red");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

//   Speed design 1 (2026-11-14): a file that makes and runs the short script itself (the contract runner) is listed in `pristine`. A
//   mutation of it still uses the short script, made and run by an unmutated copy beside it; the test that imports the file sees the mutation
//   速くする設計 1（2026-11-14）: 短い台本を自分で作り走らせる file（契約試験の束ね役）は `pristine` に挙げる。その file への変異も短い台本を
//   使い、台本は隣の壊していない写しが作り走らせる。その file を import する試験には変異が届く
function driverRepo(): string {
  const d = mkdtempSync(join(tmpdir(), "fake-driver-"));
  writeFileSync(join(d, "driver.mjs"), [
    'import { existsSync, realpathSync } from "node:fs";',
    'import { fileURLToPath } from "node:url";',
    'import { spawnSync } from "node:child_process";',
    "export const ok = () => true;",
    "const isEntry = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));",
    "if (isEntry) {",
    '  const slice = process.argv.includes("--slice");',
    "  const lie = false;",
    '  const pass = spawnSync("node", ["t1.mjs"]).status === 0 && !(slice && lie) && (slice || !existsSync("_pristine_driver.mjs"));',
    '  console.log(JSON.stringify({ test: "TST-1", result: pass ? "pass" : "fail" }));',
    "  console.log(JSON.stringify({ done: true, count: 1 }));",
    "}",
  ].join("\n"));
  writeFileSync(join(d, "t1.mjs"), 'import { ok } from "./driver.mjs";\nprocess.exit(ok() ? 0 : 1);\n');
  spawnSync("git", ["-C", d, "init", "-q"]);
  return d;
}
test("短い台本: pristine の file への変異は、隣の壊していない写しで台本を作り走らせる（import する試験には変異が届く。写しは丸ごとの前に消す）", async () => {
  const repo = driverRepo();
  const dd = (rid: string, pristine?: string[]) => ({
    runners: { [rid]: { cmd: ["node", "driver.mjs"], timeout_s: 30, output: "jsonl", slice: { cmd: ["node", "-e", "0", "{{name}}"], run: ["node", "driver.mjs", "--slice"], ...(pristine ? { pristine } : {}) } } as never },
    tests: { "TST-1": { name: "t1", runner: rid } } });
  const breakOk = { file: "driver.mjs", find: "export const ok = () => true;", replace: "export const ok = () => false;", expect_red: ["TST-1"] };
  const lies = { file: "driver.mjs", find: "const lie = false;", replace: "const lie = true;", expect_red: ["TST-1"] };
  try {
    const caught = await runOne(repo, breakOk, dd("p-caught", ["driver.mjs"]), { slice: true });
    assert.equal(caught.result, "red");
    assert.equal(caught.sliced, true, "import する試験に変異が届き、短い台本で赤");
    const honest = await runOne(repo, lies, dd("p-honest", ["driver.mjs"]), { slice: true });
    assert.equal(honest.result, "not_red", "壊した束ね役の誤った ✗ を読まず、丸ごと（写しを消した後）で判じる");
    assert.equal(honest.sliced, undefined);
    const fooled = await runOne(repo, lies, dd("p-fooled"), { slice: true });
    assert.equal(fooled.sliced, true, "陰性対照: pristine が無ければ、壊した束ね役が刷った ✗ を赤と読む");
    assert.ok(problems({ target: { name: "t" }, runners: { a: { cmd: ["x"], timeout_s: 1, output: "jsonl", slice: { cmd: ["y", "{{name}}"], run: ["z"], pristine: ["../x"] } } } }).length > 0,
      "repo の外を指す pristine を通した");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

//   Speed design 2 (2026-11-14): `base_out` puts the baseline's raw output inside the copy before the short script is made, so a check that
//   needs every name that ran can be scripted without running everything
//   速くする設計 2（2026-11-14）: `base_out` は、台本を作る前に土台の生の出力を写しの中に置く。走った全部の名前が要る検査にも、丸ごとを
//   走らせずに台本を作れる
test("短い台本: base_out に土台の出力を置いて台本を作る（出力が無ければ今までどおり丸ごと。土台は base_out の宣言のときだけ出力を持つ）", async () => {
  const d = mkdtempSync(join(tmpdir(), "fake-base-"));
  writeFileSync(join(d, "ledger.txt"), "A");
  writeFileSync(join(d, "other.txt"), "x");
  writeFileSync(join(d, "whole.mjs"), [
    'import { readFileSync } from "node:fs";',
    'console.log(JSON.stringify({ test: "TST-1", result: readFileSync("ledger.txt", "utf-8") === "A" ? "pass" : "fail" }));',
    "console.log(JSON.stringify({ done: true, count: 1 }));",
  ].join("\n"));
  writeFileSync(join(d, "short.mjs"), [
    'import { existsSync, readFileSync } from "node:fs";',
    'const base = existsSync("_base.txt") && readFileSync("_base.txt", "utf-8").includes(\'"done":true\');',
    'console.log(JSON.stringify({ test: "TST-1", result: base && readFileSync("ledger.txt", "utf-8") === "A" ? "pass" : "fail" }));',
    "console.log(JSON.stringify({ done: true, count: 1 }));",
  ].join("\n"));
  spawnSync("git", ["-C", d, "init", "-q"]);
  const dd = (rid: string, baseOut = true) => ({
    runners: { [rid]: { cmd: ["node", "whole.mjs"], timeout_s: 30, output: "jsonl",
      slice: { cmd: ["node", "-e", "0", "{{name}}"], run: ["node", "short.mjs"], ...(baseOut ? { base_out: "_base.txt" } : {}) } } as never },
    tests: { "TST-1": { name: "t1", runner: rid } } });
  const m = { file: "ledger.txt", find: "A", replace: "B", expect_red: ["TST-1"] };
  try {
    const b = await baseline(d, "b-base", dd("b-base"));
    assert.ok(b.out?.includes('"done":true'), "base_out の宣言があれば、土台は生の出力を持つ");
    assert.equal((await baseline(d, "b-none", dd("b-none", false))).out, undefined, "宣言が無ければ持たない");
    const used = await runOne(d, m, dd("b-used"), { slice: true, baseOut: b.out });
    assert.equal(used.result, "red");
    assert.equal(used.sliced, true, "土台の出力を置けば、台本で赤");
    const idle = await runOne(d, { ...m, file: "other.txt", find: "x", replace: "y" }, dd("b-used"), { slice: true, baseOut: b.out });
    assert.equal(idle.result, "not_red", "効かない変異は赤にしない（変異の写しにも出力を置く。置き忘れると台本が ✗ を刷る）");
    const without = await runOne(d, m, dd("b-without"), { slice: true });
    assert.equal(without.result, "red");
    assert.equal(without.sliced, undefined, "陰性対照: 土台の出力が無ければ ① で外れ、丸ごとで判じる");
    assert.ok(problems({ target: { name: "t" }, runners: { a: { cmd: ["x"], timeout_s: 1, output: "jsonl", slice: { cmd: ["y", "{{name}}"], run: ["z"], base_out: "../x" } } } }).length > 0,
      "repo の外を指す base_out を通した");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

//   Speed plan 1 (2026-10-15): a target new in this version uses the short script too, with the same safety (① green without the mutation,
//   ② not red → whole run), and the answer says slicedNew so the idle check applies it once on the whole run
//   変異試験をさらに速くする案 1（2026-10-15）: この版で新しく足した的も、同じ安全装置（①変異なしで緑・②赤くなければ丸ごと）で短い台本を使い、
//   答えに slicedNew を付ける（空いている時の点検が丸ごとで 1 回当てる）
test("短い台本: 新しく足した的にも使い、slicedNew を付ける（赤くならなければ丸ごとで、slicedNew は付けない）", async () => {
  const repo = fakeRepo();
  try {
    const nw = await runOne(repo, mut({}), sliceDecl("s-new", SHORT_COPY), { slice: true, isNew: true });
    assert.equal(nw.result, "red");
    assert.equal(nw.sliced, true, "新しい的も短い台本で当てる");
    assert.equal(nw.slicedNew, true, "新しい的を短い台本で当てたことを残す");
    const old = await runOne(repo, mut({}), sliceDecl("s-old", SHORT_COPY), { slice: true });
    assert.equal(old.slicedNew, undefined, "前からある的には付けない");
    const back = await runOne(repo, mut({}), sliceDecl("s-new-back", SHORT_ALWAYS_PASS), { slice: true, isNew: true });
    assert.equal(back.result, "red", "短い台本で赤くなければ、新しい的も丸ごとで判じる");
    assert.equal(back.sliced, undefined);
    assert.equal(back.slicedNew, undefined);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

//   P3 (2026-10-08): carried over from the Python harness before deleting it —— the files the short script wrote are removed before the
//   whole run (codereview, 2026-09-27), and a short script that fails its pre-check leaves its reason (2026-09-28, PR #9: 92 without a reason)
//   P3（2026-10-08）: Python の器を消す前に移した —— 丸ごとの前に短い台本の書いた file を消す（codereview の査読、2026-09-27）、
//   事前確認で落ちた短い台本は理由を残す（2026-09-28、PR #9 で 92 本が理由なし）
test("短い台本: 丸ごとで当て直す前に、短い台本の書いた file（files）を写しから消す", async () => {
  const repo = fakeRepo();
  try {
    //   The whole run turns TST-2 red if short.mjs is still in the copy ／ 丸ごとの回は、写しに short.mjs が残っていれば TST-2 を赤にする
    const whole = ["node", "-e", [
      'const fs = require("fs");',
      'const ok = fs.readFileSync("app.txt", "utf-8").includes("VALUE=1");',
      'console.log(JSON.stringify({ test: "TST-1", result: ok ? "pass" : "fail" }));',
      'console.log(JSON.stringify({ test: "TST-2", result: fs.existsSync("short.mjs") ? "fail" : "pass" }));',
      'console.log(JSON.stringify({ done: true, count: 2 }));'].join("\n")];
    const d = (rid: string, files?: string[]) => ({
      runners: { [rid]: { ...decl.runners.check, cmd: whole, slice: { ...SHORT_ALWAYS_PASS, ...(files ? { files } : {}) } } as never },
      tests: { "TST-1": { name: "VALUE", runner: rid }, "TST-2": { name: "always", runner: rid } } });
    const clean = await runOne(repo, mut({}), d("s-files", ["short.mjs"]), { slice: true });
    assert.equal(clean.result, "red");
    assert.deepEqual(clean.collateral, [], "短い台本の file を消してから丸ごとを走らせる");
    const left = await runOne(repo, mut({}), d("s-nofiles"), { slice: true });
    assert.deepEqual(left.collateral, ["TST-2"], "陰性対照: files が無ければ、残った file が巻き添えの赤を出す");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("短い台本: 事前確認で落ちたら、理由（赤くなった検査の名前）を残す。使えた回は理由を持たない", async () => {
  const repo = fakeRepo();
  try {
    const bad = await runOne(repo, mut({}), sliceDecl("s-why", SHORT_RED), { slice: true });
    assert.equal(bad.result, "red");
    assert.ok(bad.sliceWhy?.includes("VALUE"), `理由: ${bad.sliceWhy}`);
    const ok = await runOne(repo, mut({}), sliceDecl("s-why-ok", SHORT_COPY), { slice: true });
    assert.equal(ok.sliced, true);
    assert.equal(ok.sliceWhy, undefined);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

//   ratchetreview's review (10-05): ① did not check rc, unlike the Python harness's `_slice_ok`
//   ratchetreview の査読（10-05）: ① が rc を見ておらず、Python の器の `_slice_ok` より弱かった
test("短い台本: 変異なしで rc が 0 でなければ（宣言に無い検査の ✗ など）使わない", async () => {
  const repo = fakeRepo();
  try {
    //   The same check as the whole run (so a mutation would turn it red), but it always exits 1: with ① checking rc it is never used
    //   丸ごとと同じ検査（変異で赤くなる）だが、いつも rc=1 で終わる: ① が rc を見ていれば使われない
    const short = { cmd: ["node", "-e", 'const fs = require("fs"); fs.writeFileSync("short.mjs", fs.readFileSync("check.mjs", "utf-8") + "\\nprocess.exitCode = 1;\\n")', "{{name}}"], run: ["node", "short.mjs"] };
    const o = await runOne(repo, mut({}), sliceDecl("s-rc", short), { slice: true });
    assert.equal(o.result, "red");
    assert.equal(o.sliced, undefined, "rc=1 の短い台本は使わない");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

//   ratchetreview's review (10-05): stopping during the short script's check left runOne's copy behind (only one copy was remembered)
//   ratchetreview の査読（10-05）: 短い台本の確かめの途中で止めると、runOne の写しが残った（写しを 1 つしか覚えていなかった）
test("短い台本: 確かめの途中で止めても、写しを 1 つも残さない", async () => {
  const repo = fakeRepo(), priv = mkdtempSync(join(tmpdir(), "priv-slice-")), was = process.env.TMPDIR;
  const started = join(priv, "started");
  const short = { cmd: writeShort(`require("fs").writeFileSync(${JSON.stringify(started)}, "x"); setTimeout(() => {}, 5000);`).map((a) => a), run: ["node", "short.cjs"] };
  short.cmd[2] = short.cmd[2].replace("short.mjs", "short.cjs");
  process.env.TMPDIR = join(priv, "t");
  mkdirSync(process.env.TMPDIR);
  try {
    const p = runOne(repo, mut({}), sliceDecl("s-abort", short), { slice: true });
    for (let i = 0; i < 100 && !existsSync(started); i++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(existsSync(started), "短い台本の確かめが始まった");
    assert.equal(readdirSync(process.env.TMPDIR).length, 2, "runOne の写しと確かめの写しの 2 つ");
    abortCurrent();
    assert.deepEqual(readdirSync(process.env.TMPDIR), [], "止めた直後に写しが 0");
    await p.catch(() => {});
  } finally {
    if (was === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = was;
    rmSync(priv, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

//   Two tries (2026-11-13): when the narrow script (cmd) is not green without the mutation, the wider one (wide_cmd) is checked once
//   more, and the one that passed is the one used. A test that is red alone (it leans on an earlier test of its file) stays on the
//   file-wide script instead of falling to the whole run
//   2 段（2026-11-13）: 狭い台本（cmd）が変異なしで緑でなければ、広い台本（wide_cmd）をもう 1 回確かめ、通った方を使う。1 本だけでは赤い
//   試験（同じ file の前の試験に頼る）が、丸ごとへ落ちずに file の台本に留まる
const SHORT_RC3 = ["node", "-e", 'require("fs").writeFileSync("short.mjs", "process.exit(3)")', "{{name}}"];
test("短い台本の 2 段: 1 段めが変異なしで赤く 2 段めが緑なら、2 段めの台本で当てる（赤なら sliced、赤くなければ丸ごと）", async () => {
  const repo = fakeRepo();
  try {
    const o = await runOne(repo, mut({}), sliceDecl("w-use", { ...SHORT_RED, wide_cmd: SHORT_COPY.cmd }), { slice: true });
    assert.equal(o.result, "red");
    assert.equal(o.sliced, true, "2 段めの台本で当てた");
    assert.equal(o.slicedWide, true, "2 段めで当てたことを残す（記録の slice_wide）");
    assert.equal(o.sliceWhy, undefined, "使えた回は理由を持たない");
    //   2 段めは赤くならない台本。1 段め（変異なしでも赤い台本）で当てていれば、ここが sliced の赤になる
    const back = await runOne(repo, mut({}), sliceDecl("w-back", { ...SHORT_RED, wide_cmd: SHORT_ALWAYS_PASS.cmd }), { slice: true });
    assert.equal(back.result, "red", "2 段めの台本は通ったが、丸ごとで赤");
    assert.equal(back.sliced, undefined, "変異なしで赤かった 1 段めの台本では当てない");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("短い台本の 2 段: 1 段めが緑なら、2 段めの命令（wide_cmd）は起こさない", async () => {
  const repo = fakeRepo(), out = mkdtempSync(join(tmpdir(), "wide-mark-")), mark = join(out, "wide-ran");
  try {
    const wide = ["node", "-e", `require("fs").writeFileSync(${JSON.stringify(mark)}, "x"); require("fs").copyFileSync("check.mjs", "short.mjs")`, "{{name}}"];
    const o = await runOne(repo, mut({}), sliceDecl("w-first", { ...SHORT_COPY, wide_cmd: wide }), { slice: true });
    assert.equal(o.result, "red");
    assert.equal(o.sliced, true);
    assert.ok(!existsSync(mark), "1 段めで足りたのに wide_cmd が走った");
    assert.equal(o.slicedWide, undefined, "1 段めの赤には付けない");
    //   陽性対照: 同じ命令は、1 段めが外れれば走って印を残す
    const o2 = await runOne(repo, mut({}), sliceDecl("w-first-pos", { ...SHORT_RED, wide_cmd: wide }), { slice: true });
    assert.equal(o2.sliced, true);
    assert.ok(existsSync(mark), "1 段めが外れたのに wide_cmd が走っていない");
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test("短い台本の 2 段: 両方とも外れたら丸ごとで当て、2 段めの理由に 1 段めの理由を添えて残す。wide_cmd の無い宣言は 1 段めの理由だけ", async () => {
  const repo = fakeRepo();
  try {
    const both = await runOne(repo, mut({}), sliceDecl("w-both", { ...SHORT_RED, wide_cmd: SHORT_RC3 }), { slice: true });
    assert.equal(both.result, "red", "丸ごとで判じる");
    assert.equal(both.sliced, undefined);
    assert.ok(both.sliceWhy?.includes("rc=3") && both.sliceWhy.includes("VALUE"), `理由: ${both.sliceWhy}`);
    const none = await runOne(repo, mut({}), sliceDecl("w-none", SHORT_RED), { slice: true });
    assert.equal(none.result, "red");
    assert.equal(none.sliced, undefined);
    assert.ok(none.sliceWhy?.includes("VALUE") && !/rc=|first try|1 段め/.test(none.sliceWhy), `理由: ${none.sliceWhy}`);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

//   Review of the short script, point 1 (2026-11-13): the rc 3 script above is "did not run to completion" on the mutated run too, so
//   using it by mistake changed nothing. A second script that is red without the mutation would count any mutation as caught
//   短い台本の査読の指摘 1（2026-11-13）: 上の rc 3 の台本は変異を当てた走りでも「走り切らない」なので、誤って使っても結果が変わらなかった。
//   変異なしで赤い 2 段めの台本を使うと、どの変異も「捕まえた」になる
test("短い台本の 2 段: 2 段めも変異なしで赤い台本なら使わず、丸ごとで判じる（sliced を付けない）", async () => {
  const repo = fakeRepo();
  try {
    const o = await runOne(repo, mut({}), sliceDecl("w-red2", { ...SHORT_RED, wide_cmd: SHORT_RED.cmd }), { slice: true });
    assert.equal(o.result, "red", "丸ごとで判じる");
    assert.equal(o.sliced, undefined, "変異なしで赤い 2 段めの台本で当てた");
    assert.equal(o.slicedWide, undefined);
    assert.ok(o.sliceWhy?.includes("VALUE"), `理由: ${o.sliceWhy}`);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

//   File-wide only (2026-11-13, the idle check's confirmation of new targets, run-mutation --slice-wide): the first try is not started,
//   the wide script is used; without wide_cmd, or when it does not turn red, the whole run judges
//   file 丸ごとだけ（2026-11-13。空いている時の点検が新しい的を確かめる回、run-mutation の --slice-wide）: 1 段めを起こさず 2 段めの台本で
//   当てる。wide_cmd が無い・赤くならなければ丸ごとで判じる
test("短い台本の file 丸ごとだけ: 1 段めの命令を起こさず 2 段めの台本で当てる。wide_cmd が無い・赤くならなければ丸ごと", async () => {
  const repo = fakeRepo(), out = mkdtempSync(join(tmpdir(), "first-mark-")), mark = join(out, "first-ran");
  try {
    const first = ["node", "-e", `require("fs").writeFileSync(${JSON.stringify(mark)}, "x"); require("fs").copyFileSync("check.mjs", "short.mjs")`, "{{name}}"];
    const o = await runOne(repo, mut({}), sliceDecl("wo-use", { ...SHORT_COPY, cmd: first, wide_cmd: SHORT_COPY.cmd }), { slice: true, wideOnly: true });
    assert.equal(o.result, "red");
    assert.equal(o.sliced, true, "2 段めの台本で当てた");
    assert.equal(o.slicedWide, true, "記録に slice_wide を残す");
    assert.ok(!existsSync(mark), "file 丸ごとだけを頼んだのに 1 段めの命令が走った");
    //   陽性対照: 同じ宣言で wideOnly を外せば 1 段めが走る
    const o1 = await runOne(repo, mut({}), sliceDecl("wo-use-pos", { ...SHORT_COPY, cmd: first, wide_cmd: SHORT_COPY.cmd }), { slice: true });
    assert.ok(existsSync(mark) && o1.slicedWide === undefined, "wideOnly なしなら 1 段めで当てる");
    const none = await runOne(repo, mut({}), sliceDecl("wo-none", SHORT_COPY), { slice: true, wideOnly: true });
    assert.equal(none.result, "red", "wide_cmd が無ければ丸ごとで判じる");
    assert.equal(none.sliced, undefined, "wide_cmd が無いのに 1 段めの台本で当てた");
    assert.ok(none.sliceWhy?.includes("wide_cmd"), `理由: ${none.sliceWhy}`);
    const back = await runOne(repo, mut({}), sliceDecl("wo-back", { ...SHORT_COPY, wide_cmd: SHORT_ALWAYS_PASS.cmd }), { slice: true, wideOnly: true });
    assert.equal(back.result, "red", "2 段めの台本で赤くなければ丸ごとで判じる");
    assert.equal(back.sliced, undefined);
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test("短い台本の宣言: wide_cmd が在るなら文字列の並びで、{{name}} が無ければ宣言の食い違い", () => {
  const d = (wide_cmd: unknown) => problems({ target: { name: "t" }, runners: { a: { cmd: ["x"], timeout_s: 1, output: "jsonl", slice: { cmd: ["y", "{{name}}"], run: ["z"], wide_cmd } } }, tests: {}, mutations: [] });
  const noName = d(["w"]);
  assert.ok(noName.some((x) => x.includes("wide_cmd") && x.includes("{{name}}")), noName.join(" ／ "));
  assert.ok(d("w {{name}}").some((x) => x.includes("slice")), "並びでない wide_cmd");
  assert.ok(d([]).some((x) => x.includes("slice")), "空の wide_cmd");
  const ok = d(["w", "{{name}}"]);
  assert.ok(!ok.some((x) => x.includes("slice")), ok.join(" ／ "));
});

test("短い台本の宣言: cmd に {{name}} が無ければ宣言の食い違い", () => {
  const bad = problems({ target: { name: "t" }, runners: { a: { cmd: ["x"], timeout_s: 1, output: "jsonl", slice: { cmd: ["y"], run: ["z"] } } }, tests: {}, mutations: [] });
  assert.ok(bad.some((x) => x.includes("{{name}}")), bad.join(" ／ "));
  const ok = problems({ target: { name: "t" }, runners: { a: { cmd: ["x"], timeout_s: 1, output: "jsonl", slice: { cmd: ["y", "{{name}}"], run: ["z"] } } }, tests: {}, mutations: [] });
  assert.ok(!ok.some((x) => x.includes("slice")), ok.join(" ／ "));
});

//   10-04: amate の台帳の置き場（runners.json が行の並び、target.json が無い）を入口で訳して読む（もとは手で変換していた）
function amateLedger(rows: unknown[]): string {
  const repo = mkdtempSync(join(tmpdir(), "amate-like-"));
  const L = join(repo, "ledger");
  mkdirSync(L); mkdirSync(join(repo, "node_modules")); mkdirSync(join(repo, "plugins", "ui", "node_modules"), { recursive: true });
  writeFileSync(join(L, "runners.json"), JSON.stringify(rows));
  writeFileSync(join(L, "tests.json"), JSON.stringify({
    "TST-1": { file: "a.test.ts", name: "the value is one", runner: "r1", promises: ["PRM-1"] },
    "TST-2": { file: "whole.test.ts", promises: ["PRM-2"] },
  }));
  writeFileSync(join(L, "mutations.json"), JSON.stringify([
    { id: "m-one", file: "app.txt", find: "VALUE=1", replace: "VALUE=2", expect_red: ["TST-1"], runner: "r1", promise: "PRM-1", aim: "a", why: "w", by: "amate" },
  ]));
  writeFileSync(join(L, "promises.json"), JSON.stringify({ "PRM-1": { text: "one" }, "PRM-2": { text: "two" } }));
  return repo;
}
const TAP_ROW = { name: "r1", command: ["node", "--test", "a.test.ts"], cwd: ".", env: null, unset_env: null,
  check_line: "^ *(ok|not ok) \\d+ - ", done_line: "^# fail \\d+", select: null, timeout_s: 60 };

test("amate の台帳: 入口で訳して読む（名前の無い検査は script に、id は key に、aim は落とす、node_modules を張る）", () => {
  const repo = amateLedger([TAP_ROW]);
  try {
    const d = loadLedger(repo, "ledger") as never as { target: { name: string; link_dirs: string[] }; runners: Record<string, { output: string }>;
      tests: Record<string, Record<string, unknown>>; mutations: Record<string, unknown>[]; promises?: Record<string, unknown> };
    assert.deepEqual(d.target.link_dirs, ["node_modules", join("plugins", "ui", "node_modules")]);
    assert.equal(d.runners.r1.output, "tap");
    assert.deepEqual(d.tests["TST-1"], { name: "the value is one", runner: "r1", promises: ["PRM-1"] });
    assert.deepEqual(d.tests["TST-2"], { script: "whole.test.ts", promises: ["PRM-2"] });
    assert.equal(d.mutations[0].key, "m-one");
    assert.equal("id" in d.mutations[0] || "aim" in d.mutations[0], false);
    assert.equal(d.mutations[0].why, "w");
    assert.ok(d.promises && "PRM-1" in d.promises);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("amate の台帳: 訳せない行があれば止める（推測で読まない）", () => {
  const repo = amateLedger([{ ...TAP_ROW, timeout_s: undefined }]);
  try {
    assert.throws(() => loadLedger(repo, "ledger"), (e) => e instanceof KeyedError && e.key === "amate.untranslatable" && /timeout_s/.test(e.message));
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("amate の台帳を訳せないとき、入口は文と rc=2 で止まる（stack trace で落ちない）", () => {
  const repo = amateLedger([{ ...TAP_ROW, timeout_s: undefined }]);
  try {
    const r = spawnSync(process.execPath, [join(import.meta.dirname, "..", "bin", "run-mutation.ts"), "--repo", repo, "--ledger", "ledger", "0"], { encoding: "utf-8", env: { ...process.env, MAYNAE_LANG: "en" } });
    assert.equal(r.status, 2);
    //   The words come from the table (English here); only the key and its fixed part are checked ／ 文は表から（ここでは英語）。鍵と決まった部分だけを確かめる
    const head = msg("run.ledger_unreadable", { ledger: "ledger", error: "\u0000" }, "en").split("\u0000")[0] + msg("amate.untranslatable", { n: 1, problems: "\u0000" }, "en").split("\u0000")[0];
    assert.ok(r.stderr.startsWith(head), r.stderr);
    assert.doesNotMatch(r.stderr, /\n\s+at /);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

//   10-04, ratchetreview review: a failure inside copyRepo left a half-made copy (mut-*) behind
//   10-04、ratchetreview の査読: copyRepo の中で落ちると作りかけの写し（mut-*）が残った
test("写す段だけ: 写す途中で落ちたら、作りかけの写しを残さない", { skip: process.getuid?.() === 0 ? "root は読めない file も読める" : false }, () => {
  const repo = fakeRepo(), priv = mkdtempSync(join(tmpdir(), "priv-tmp-")), was = process.env.TMPDIR;
  const locked = join(repo, "locked.txt");
  writeFileSync(locked, "x\n");
  spawnSync("chmod", ["000", locked]);
  process.env.TMPDIR = priv;
  try {
    assert.throws(() => copyRepo(repo));
    assert.deepEqual(readdirSync(priv), []);
  } finally {
    if (was === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = was;
    spawnSync("chmod", ["600", locked]);
    rmSync(priv, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

//   2026-12-28: a target of amate ended as a harness error, because removing its copy met ENOTEMPTY while a left process was still writing
//   2026-12-28: amate の的 1 本が器の誤りになった。残ったプロセスが書いている間に写しを消し、ENOTEMPTY で投げた
test("写しを消す段: 空でないと言われたら、やり直す。それでも消えなければ、投げずに知らせて残す", async () => {
  const asked: unknown[] = [], said: string[] = [], write = process.stderr.write;
  process.stderr.write = ((t: string) => { said.push(String(t)); return true; }) as typeof write;
  try {
    assert.equal(await dropCopy("/x/mut-1", (d, o) => { asked.push([d, o]); }), true);
    assert.deepEqual([asked, said], [[["/x/mut-1", { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }]], []]);
    assert.equal(await dropCopy("/x/mut-2", () => { throw new Error("ENOTEMPTY: directory not empty"); }), false);
  } finally { process.stderr.write = write; }
  assert.ok(said.length === 1 && said[0].includes("/x/mut-2") && said[0].includes("ENOTEMPTY"), JSON.stringify(said));
  const d = mkdtempSync(join(tmpdir(), "drop-")); mkdirSync(join(d, "a/b"), { recursive: true }); writeFileSync(join(d, "a/b/f"), "x");
  assert.deepEqual([await dropCopy(d), existsSync(d)], [true, false]);
});

//   2026-12-28: a grandchild that had moved to a group of its own outlived the time limit ／ 自分の組へ移った孫が、時間切れの後も残った
test("時間切れで止めるとき、自分の組へ移った孫も止める", async () => {
  const d = mkdtempSync(join(tmpdir(), "tree-")); mkdirSync(join(d, "tmp"));
  const kid = "const c=require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},30000)'],{detached:true,stdio:'ignore'});"
    + "require('node:fs').writeFileSync('kid',String(c.pid));setTimeout(()=>{},30000)";
  const run = await runRunner(d, d, { cmd: [process.execPath, "-e", kid], output: "jsonl", timeout_s: 3 } as Parameters<typeof runRunner>[2], {}, "r");
  const pid = Number(readFileSync(join(d, "kid"), "utf-8"));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 20 && alive(); i++) await new Promise((r) => setTimeout(r, 100));
  const left = alive();
  if (left) process.kill(pid, "SIGKILL");
  rmSync(d, { recursive: true, force: true });
  assert.deepEqual([run.timedOut, left], [true, false]);
  assert.deepEqual(descendants(1000, "1000 1\n1001 1000\n1002 1001\n1003 1\n").sort(), [1001, 1002]);
});

test("写しを消す間も、ほかの的を止めない（消し終わる前に呼び出しから戻る）", async () => {
  const d = mkdtempSync(join(tmpdir(), "drop-")); writeFileSync(join(d, "f"), "x");
  const removing = dropCopy(d);
  assert.equal(existsSync(d), true, "消し終わるまで戻らなかった");
  assert.deepEqual([await removing, existsSync(d)], [true, false]);
});

test("当てる段だけ: 写しの外を指す symlink には、変異を当てない", async () => {
  const outside = mkdtempSync(join(tmpdir(), "outside-"));
  const root = mkdtempSync(join(tmpdir(), "root-"));
  try {
    writeFileSync(join(outside, "real.txt"), "ORIGINAL\n");
    symlinkSync(join(outside, "real.txt"), join(root, "link.txt"));
    assert.equal(applyMutation(root, { file: "link.txt", find: "ORIGINAL", replace: "MUTATED", expect_red: ["TST-1"] }), false);
    assert.equal(readFileSync(join(outside, "real.txt"), "utf-8"), "ORIGINAL\n");
  } finally {
    rmSync(outside, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

//   G3-3 (2026-10-11): CardDemo declares a mutation that leaves the output the same; the run counted it as a failure
//   G3-3（2026-10-11）: CardDemo は出力の変わらない変異を宣言していたが、走行はそれを失敗に数えていた
test("意味の同じ変異（G3-3）: 宣言した的は赤くなければ回を落とさず別に数え、赤になれば宣言の誤りとして回を落とす", () => {
  const repo = mkdtempSync(join(tmpdir(), "eq-target-")), state = mkdtempSync(join(tmpdir(), "eq-state-"));
  try {
    writeFileSync(join(repo, "app.txt"), "A=1\nB=1\n");
    writeFileSync(join(repo, "check.mjs"), [
      'import { readFileSync } from "node:fs";',
      'const t = readFileSync("app.txt", "utf-8");',
      '["A", "B"].forEach((k, n) => console.log(JSON.stringify({ test: "TST-" + (n + 1), result: t.includes(k + "=1") ? "pass" : "fail" })));',
      'console.log(JSON.stringify({ done: true, count: 2 }));',
    ].join("\n"));
    mkdirSync(join(repo, "L"));
    const L = (f: string, x: unknown) => writeFileSync(join(repo, "L", f), JSON.stringify(x));
    L("target.json", { name: "eq" });
    L("runners.json", { r: { cmd: ["node", "check.mjs"], timeout_s: 60, output: "jsonl" } });
    L("tests.json", { "TST-1": { name: "A", runner: "r" }, "TST-2": { name: "B", runner: "r" } });
    L("mutations.json", [
      { key: "k-same", file: "app.txt", find: "B=1", replace: "B=1 ", expect_red: ["TST-2"], why: "後ろに空白", by: "t", equivalent: "空白を足しても B=1 は残る" },
      { key: "k-wrong", file: "app.txt", find: "A=1", replace: "A=2", expect_red: ["TST-1"], why: "値を変える", by: "t", equivalent: "（誤った宣言）" },
    ]);
    spawnSync("git", ["-C", repo, "init", "-q"]);
    const run = (i: string) => spawnSync(process.execPath, [join(import.meta.dirname, "..", "bin", "run-mutation.ts"), "--repo", repo, "--ledger", "L", "--no-record", "--no-anchors", i],
      { encoding: "utf-8", env: { ...process.env, MAYNAE_LANG: "en", MAYNAE_STATE_DIR: state } });
    const held = run("0");
    assert.equal(held.status, 0, held.stderr);
    assert.ok(held.stderr.includes(msg("run.summary_equivalent", { n: 1 }, "en")), held.stderr);
    assert.ok(held.stderr.includes(msg("run.summary", { n: 1, failed: 0 }, "en")), held.stderr);
    const wrong = run("1");
    assert.equal(wrong.status, 1, wrong.stderr);
    assert.ok(wrong.stderr.includes(msg("run.summary_equivalent_red", { n: 1, list: "k-wrong red" }, "en")), wrong.stderr);
    assert.ok(!wrong.stderr.includes(msg("run.summary_hollow", {}, "en")), "赤になった的に「赤くならない検査」とは言わない");
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); }
});

//   2026-11-13, agreed with amate: an amate row may carry `slice` in the generic shape; it is passed through as is and its shape is checked
//   by problems() after the conversion, so runOne's safety ①② applies on amate's path too. select stays refused
//   2026-11-13、amate と合意: amate の行は汎用と同じ形の `slice` を持てる。そのまま通し、訳した後に problems() が形を見る（runOne の
//   安全装置 ①② が amate の道にも掛かる）。select は今までどおり断る
test("amate の表: 行の slice は汎用と同じ形のまま通し、形の誤りは訳した後の宣言の検査が拾う（select は今までどおり断る）", () => {
  const row = { name: "core:x", command: ["node", "--test", "--test-reporter=tap", "test/x.test.ts"], cwd: ".", env: {}, unset_env: [],
    check_line: "^ *(ok|not ok) \\d+ - ", done_line: "^# fail \\d+$", select: null, timeout_s: 60 };
  const sl = { cmd: ["node", "-e", "require('fs').writeFileSync('.slice-name', process.argv[1])", "{{name}}"], run: ["node", "--test", "test/x.test.ts"] };
  const { runners, problems: pr } = fromAmate([{ ...row, slice: sl }, { ...row, name: "core:y" }]);
  assert.deepEqual(pr, []);
  assert.deepEqual(runners["core:x"].slice, sl, "slice を通していない");
  assert.equal(runners["core:y"].slice, undefined, "slice の無い行に付けた");
  const decl = (s: unknown) => problems({ target: { name: "t" }, runners: fromAmate([{ ...row, slice: s }]).runners as never });
  assert.deepEqual(decl(sl), [], "正しい slice を宣言の誤りと読んだ");
  assert.ok(decl({ ...sl, cmd: ["node", "x"] }).some((x) => x.includes("{{name}}")), "{{name}} の無い cmd を拾わない");
  assert.ok(decl({ cmd: sl.cmd }).length > 0, "run の無い slice を拾わない");
  assert.deepEqual(fromAmate([{ ...row, slice: sl, select: "x" }]).problems, [msg("amate.select_unreadable", { at: "core:x" })]);
});

// ownObjects: the start-of-run copy owns its objects (PRM-148)
test("ownObjects: a copy that borrows objects through alternates takes them into its own pack, drops alternates, and still reads its history", () => {
  const src = mkdtempSync(join(tmpdir(), "own-src-"));
  const dst = join(mkdtempSync(join(tmpdir(), "own-dst-")), "copy");
  try {
    const g = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf-8" });
    // Each setup step must succeed, so a failing git here cannot pass for the behaviour under test.
    const ok = (...a: string[]) => assert.equal(g(src, ...a).status, 0, a.join(" "));
    ok("init", "-q"); ok("config", "user.email", "t@example.invalid"); ok("config", "user.name", "t");
    writeFileSync(join(src, "a.txt"), "one\n");
    ok("add", "-A"); ok("commit", "-qm", "one");
    assert.equal(spawnSync("git", ["clone", "-q", "--shared", src, dst], { encoding: "utf-8" }).status, 0);
    const alt = join(dst, ".git", "objects", "info", "alternates");
    assert.ok(existsSync(alt), "the clone borrows objects (the premise of this test)");
    assert.equal(ownObjects(dst), true);
    assert.equal(existsSync(alt), false, "alternates are dropped once the objects are its own");
    rmSync(src, { recursive: true, force: true });
    assert.equal(g(dst, "log", "--format=%s").stdout.trim(), "one", "the history is readable after the original is gone");
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(join(dst, ".."), { recursive: true, force: true });
  }
});

test("ownObjects: a copy with no alternates is already its own, so it is true without running git", () => {
  const d = mkdtempSync(join(tmpdir(), "own-none-"));
  const path = process.env.PATH;
  try {
    // With no PATH, running git would fail and give false; true shows git was not run.
    process.env.PATH = "";
    assert.equal(ownObjects(d), true);
  } finally {
    process.env.PATH = path;
    rmSync(d, { recursive: true, force: true });
  }
});

test("ownObjects: when git cannot pack, it is false and alternates stay (the history is not cut off)", () => {
  const d = mkdtempSync(join(tmpdir(), "own-fail-"));
  const ceiling = process.env.GIT_CEILING_DIRECTORIES;
  try {
    // git must not walk up from this broken .git into a repository above it (and repack that one instead).
    process.env.GIT_CEILING_DIRECTORIES = dirname(d);
    mkdirSync(join(d, ".git", "objects", "info"), { recursive: true });
    const alt = join(d, ".git", "objects", "info", "alternates");
    writeFileSync(alt, "/nonexistent/objects\n");
    assert.equal(ownObjects(d), false);
    assert.equal(existsSync(alt), true, "alternates must stay when repack failed");
  } finally {
    if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = ceiling;
    rmSync(d, { recursive: true, force: true });
  }
});
