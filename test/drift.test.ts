import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { main, textHash } from "../drift.ts";
import type { DriftConfig } from "../types.ts";

// 試験の一覧は、木の中の file を cat で出す（cargo などは呼ばない）
const runner = (name: string) => ({
  list: ["cat", `lists/${name}.txt`],
  ignored: ["cat", `lists/${name}-ignored.txt`],
  line: "^(.*): test$",
});

const drift: DriftConfig = {
  name: "sys",
  links: "links.json",
  runners: { r1: runner("r1") },
  skipped: "#[ignore]",
  ledgerOnly: ["kani:"],
  code: "src/",
  howto: "README",
};

const links = {
  words: { promise: "要件詳細", nonfunctional: "非機能" },
  data: { lists: ["data/rows.json", "data/screens.json"], steps: "data/steps.json" },
  promises: { file: "data/details.json", key: "RD", from: "from", outside: ["P-"] },
  nonfunctional: { file: "data/nf.json", key: "NF", manual: "manual" },
  lists: [{ name: "操作", items: "ROWS[]", ops: [], places: [] }],
  routes: {
    file: "docs/routes.md",
    line: "^\\| (base) \\| ([A-Z]+) \\| `([^`]+)` \\|",
    list: "操作",
    field: "children[].route",
    parts: ["place", "method", "path"],
  },
  places: { extensions: ["rs"], names: [] },
};

type Files = Record<string, unknown>;

const system = (): Files => ({
  "data/rows.json": {
    ROWS: [
      { id: "A-1", children: [{ route: { place: "base", method: "GET", path: "/a" } }] },
      { id: "A-2", children: [{ route: { place: "base", method: "GET", path: "/c" } }] },
    ],
  },
  "data/screens.json": { SCREENS: [{ id: "S-1" }] },
  "data/steps.json": [{ id: "T-1", steps: [{ id: "T-1-1" }] }],
  "data/details.json": { RD: [{ id: "RD-1", from: ["A-1", "P-1"], ja: "文" }, { id: "RD-3", from: ["S-1"], ja: "文" }] },
  "docs/routes.md": "| base | GET | `/a` |\n| base | GET | `/b` |\n| base | GET | `/c` |\n",
  "src/a.rs": "fn f(x: u8) -> u8 { x + 1 }\n",
  "lists/r1.txt": "m::one: test\nm::two: test\nskip::x: test\nm::off: test\nm::new: test\n2 tests, 0 benchmarks\n",
  "lists/r1-ignored.txt": "m::off: test\n",
});

const ledger = (): Files => ({
  "promises.json": {
    _why: ["読まない"],
    "PRM-1": { detail: "RD-1", from: ["A-1", "P-1", "kani:h"], check: "m::one", no_target: "例" },
    "PRM-2": { state: "retired", text: "引退した文", from: ["A-2"], retirement: { successors: ["PRM-1"] } },
    "PRM-3": { no_target: "例", detail: "RD-3", from: ["S-1"] },
  },
  "tests.json": {
    "TST-1": { name: "m::one", runner: "r1", promises: ["PRM-1"] },
    "TST-2": { name: "m::two", runner: "r1", promises: ["PRM-3"] },
  },
  "mutations.json": [{ promise: "PRM-1", file: "src/a.rs", find: "x + 1", replace: "x", expect_red: ["TST-1"] }],
  "runners.json": { _why: [], r1: { cmd: ["true"] } },
  "unbound.json": { tests: { "skip::": "外す" }, routes: { "base GET /b": "外す" } },
});

const write = (root: string, files: Files) => {
  for (const [f, body] of Object.entries(files)) {
    if (body === undefined) continue;
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), typeof body === "string" ? body : JSON.stringify(body));
  }
};

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

type Run = { code: number; out: string; err: string; md: string; before: Record<string, string>; after: Record<string, string> };

// dir の下の file（.git を除く）を道→中身で並べる
const snapshot = (dir: string): Record<string, string> => {
  const all: Record<string, string> = {};
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue;
    const f = join(e.parentPath, e.name);
    if (f.split("/").includes(".git")) continue;
    all[f.slice(dir.length + 1)] = readFileSync(f, "utf8");
  }
  return all;
};

// 木を git に入れて synced の commit を作り、その後に src/ を変える commit を 1 つ積む
function check(
  change: { system?: Files; ledger?: Files; synced?: string; config?: Record<string, unknown>; merge?: boolean; hashes?: boolean } = {},
): Run {
  const dir = mkdtempSync(join(tmpdir(), "drift-"));
  try {
    const root = join(dir, "sys");
    write(root, { ...system(), ...change.system });
    sh(root, "init", "-q");
    const commit = (m: string) =>
      sh(root, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", m);
    sh(root, "add", ".");
    commit("first");
    const synced = sh(root, "rev-parse", "HEAD");
    write(root, { "src/b.rs": "fn g() {}\n" });
    sh(root, "add", ".");
    commit("add | g");
    if (change.merge) {
      // 両方の側で src/ を変えた merge は、どちらの親とも木が違うので、--no-merges が無ければ log に出る
      sh(root, "checkout", "-q", "-b", "side", synced);
      write(root, { "src/c.rs": "fn h() {}\n" });
      sh(root, "add", ".");
      commit("side");
      sh(root, "checkout", "-q", "-");
      sh(root, "-c", "user.name=t", "-c", "user.email=t@example.com", "merge", "-q", "--no-ff", "-m", "merge side", "side");
    }
    write(join(dir, "ledger"), {
      ...ledger(),
      "target.json": { synced: { commit: change.synced ?? synced } },
      ...change.ledger,
    });
    write(dir, { "drift.json": { ...drift, ...change.config }, "links.json": links });
    let out = "";
    let err = "";
    const stdout = process.stdout.write;
    const stderr = process.stderr.write;
    process.stdout.write = ((s: string) => ((out += s), true)) as typeof stdout;
    process.stderr.write = ((s: string) => ((err += s), true)) as typeof stderr;
    let code: number;
    const before = snapshot(dir);
    try {
      const last = change.hashes ? ["--hashes"] : ["--new-out", join(dir, "new.md")];
      code = main(["--config", join(dir, "drift.json"), "--root", root, "--ledger", join(dir, "ledger"), ...last]);
    } finally {
      process.stdout.write = stdout;
      process.stderr.write = stderr;
    }
    const after = snapshot(dir);
    let md = "";
    try {
      md = readFileSync(join(dir, "new.md"), "utf8");
    } catch {}
    return { code, out, err, md, before, after };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const driftLines = (r: Run) => r.out.split("\n").filter((l) => l.includes("\t"));

test("a clean tree has no drift, exits 0, and lists the new test, the untraced route and the commit after synced", () => {
  const r = check();
  assert.equal(r.err, "");
  assert.deepEqual(driftLines(r), []);
  assert.equal(r.out, "# 文の hash（text_sha256）の無い約束 2 件は、文の書き換えを照らしていない\n# 約束 3・試験 2・的 1 を照らした。食い違い 0 件\n");
  assert.equal(r.code, 0);
  assert.match(r.md, /^<!-- unbound: 3 -->\n# sys の台帳にまだ結ばれていないもの\n/);
  assert.match(r.md, /\| `m` \| 1 \| `new` \|/);
  assert.match(r.md, /\| `base GET \/c` \| A-2 \|/);
  assert.doesNotMatch(r.md, /\/b`/);
  assert.match(r.md, /\| add ｜ g \| `b\.rs` \|/);
  assert.match(r.md, /7 覧の行（`rows\.json`）/);
});

test("drift.ts writes only the --new-out file and leaves the ledger and the system tree as they were", () => {
  for (const r of [check(), check({ ledger: { "mutations.json": [{ promise: "PRM-1", file: "src/a.rs", find: "x + 2", replace: "x", expect_red: ["TST-1"] }] } })]) {
    const { "new.md": made, ...rest } = r.after;
    assert.ok(made !== undefined);
    assert.deepEqual(rest, r.before);
  }
  const h = check({ hashes: true });
  assert.deepEqual(h.after, h.before);
});

const one = (r: Run, kind: string, where: string, msg: string) => {
  assert.deepEqual(driftLines(r), [`${kind}\t${where}\t${msg}`]);
  assert.match(r.out, /食い違い 1 件\n$/);
  assert.equal(r.code, 1);
};

test("(a) a find that is not exactly once in its file", () => {
  one(check({ system: { "src/a.rs": "fn f(x: u8) -> u8 { x + 2 }\n" } }), "的", "的 0（PRM-1）", "find が src/a.rs に 0 回（1 回でない）: x + 1");
});

test("(b) a test name missing from its runner's list, or ignored there", () => {
  one(
    check({ system: { "lists/r1.txt": "m::one: test\nskip::x: test\n" } }),
    "試験",
    "TST-2",
    "runner r1 の一覧に無い: m::two",
  );
  one(check({ system: { "lists/r1-ignored.txt": "m::two: test\n" } }), "試験", "TST-2", "#[ignore] で回っていない: m::two");
});

test("(c) a test that points at a retired promise", () => {
  const tests = { ...(ledger()["tests.json"] as object), "TST-2": { name: "m::two", runner: "r1", promises: ["PRM-2"] } };
  one(check({ ledger: { "tests.json": tests } }), "指し先", "TST-2", "引退した約束を指す: PRM-2");
});

test("(d) a promise from that is not a row of the seven lists", () => {
  const promises = { ...(ledger()["promises.json"] as object), "PRM-3": { no_target: "例", detail: "RD-3", from: ["S-9"] } };
  const details = { RD: [{ id: "RD-1", from: ["A-1", "P-1"] }, { id: "RD-3", from: ["S-9"] }] };
  one(check({ ledger: { "promises.json": promises }, system: { "data/details.json": details } }), "7 覧", "PRM-3", "from の行が 7 覧に無い: S-9");
});

test("(e) an unbound test that no runner lists, and a synced commit outside the history", () => {
  one(
    check({ ledger: { "unbound.json": { tests: { "gone::": "外す" }, routes: {} } } }),
    "外した",
    "unbound.json",
    "外した試験が runner の一覧に無い: gone::",
  );
  const bogus = "0".repeat(40);
  const r = check({ synced: bogus });
  one(r, "synced", "target.json", `synced の commit が sys の HEAD の履歴に無い（浅い clone なら全部の履歴を取る）: ${bogus}`);
  assert.match(r.md, /\?（synced を読めない）/);
});

test("(f) a promise whose from differs from its detail", () => {
  const details = { RD: [{ id: "RD-1", from: ["A-1"] }, { id: "RD-3", from: ["S-1"] }] };
  one(
    check({ system: { "data/details.json": details } }),
    "要件詳細",
    "PRM-1",
    "from が RD-1 と違う: 台帳 ['A-1', 'P-1']・sys ['A-1']",
  );
});

test("a failing or empty list command exits 2", () => {
  const failing = check({ config: { runners: { r1: { ...runner("r1"), list: ["cat", "lists/none.txt"] } } } });
  assert.equal(failing.code, 2);
  assert.match(failing.err, /試験の一覧の命令（runner r1）が落ちた/);
  const empty = check({ system: { "lists/r1.txt": "" } });
  assert.equal(empty.code, 2);
  assert.match(empty.err, /runner r1 の一覧が空だった/);
});

test("missing arguments exit 2", () => {
  const stderr = process.stderr.write;
  process.stderr.write = (() => true) as typeof stderr;
  try {
    assert.equal(main(["--root", "."]), 2);
  } finally {
    process.stderr.write = stderr;
  }
});

const promisesOf = (over: Record<string, unknown>) => ({ ...(ledger()["promises.json"] as object), ...over });
const testsOf = (over: Record<string, unknown>) => ({ ...(ledger()["tests.json"] as object), ...over });
const mutation = (over: Record<string, unknown>) => [{ ...(ledger()["mutations.json"] as object[])[0], ...over }];
const details = (...rd: Array<Record<string, unknown>>) => ({ RD: rd });
const rd1 = { id: "RD-1", from: ["A-1", "P-1"] };
const rd3 = { id: "RD-3", from: ["S-1"] };

test("(a) a target whose file does not exist", () => {
  one(check({ ledger: { "mutations.json": mutation({ file: "src/none.rs" }) } }), "的", "的 0（PRM-1）", "file が無い: src/none.rs");
});

test("(b) a test whose runner has no list", () => {
  one(
    check({ ledger: { "tests.json": testsOf({ "TST-2": { name: "m::two", runner: "r9", promises: ["PRM-3"] } }) } }),
    "試験",
    "TST-2",
    "知らない runner: r9",
  );
});

test("(b) a runner in the config that the ledger's runners.json does not name", () => {
  const r2 = { r1: runner("r1"), r2: runner("r2") };
  one(
    check({ config: { runners: r2 }, system: { "lists/r2.txt": "n::a: test\n", "lists/r2-ignored.txt": "" } }),
    "試験",
    "runner r2",
    "台帳の runners.json に無い（この一覧の試験は数えられない）",
  );
});

test("(c) every pointer inside the ledger is checked", () => {
  one(
    check({ ledger: { "tests.json": testsOf({ "TST-2": { name: "m::two", runner: "r1", promises: ["PRM-9"] } }) } }),
    "指し先",
    "TST-2",
    "在らない約束を指す: PRM-9",
  );
  one(check({ ledger: { "mutations.json": mutation({ promise: "PRM-9" }) } }), "指し先", "的 0（PRM-9）", "在らない約束を指す: PRM-9");
  one(check({ ledger: { "mutations.json": mutation({ promise: "PRM-2" }) } }), "指し先", "的 0（PRM-2）", "引退した約束を指す: PRM-2");
  one(
    check({ ledger: { "mutations.json": mutation({ expect_red: ["TST-1", "TST-9"] }) } }),
    "指し先",
    "的 0（PRM-1）",
    "在らない試験を待つ: TST-9",
  );
  one(
    check({ ledger: { "promises.json": promisesOf({ "PRM-3": { no_target: "例", detail: "RD-3", from: ["S-1"], check: "m::gone" } }) } }),
    "指し先",
    "PRM-3",
    "check の試験が tests.json に無い: m::gone",
  );
  const retired = { state: "retired", text: "引退した文", from: ["A-2"], retirement: { successors: ["PRM-9"] } };
  one(check({ ledger: { "promises.json": promisesOf({ "PRM-2": retired }) } }), "指し先", "PRM-2", "在らない後継を指す: PRM-9");
});

test("a key that only the object prototype has is not a promise or a test", () => {
  const r = check({
    ledger: {
      "tests.json": testsOf({ "TST-2": { name: "m::two", runner: "r1", promises: ["PRM-3", "constructor"] } }),
      "mutations.json": mutation({ promise: "constructor", expect_red: ["TST-1", "toString"] }),
      "promises.json": promisesOf({
        "PRM-2": { state: "retired", text: "引退した文", from: ["A-2"], retirement: { successors: ["hasOwnProperty"] } },
      }),
    },
  });
  assert.deepEqual(driftLines(r), [
    "指し先\tTST-2\t在らない約束を指す: constructor",
    "指し先\t的 0（constructor）\t在らない約束を指す: constructor",
    "指し先\t的 0（constructor）\t在らない試験を待つ: toString",
    "指し先\tPRM-2\t在らない後継を指す: hasOwnProperty",
  ]);
  assert.equal(r.code, 1);
});

test("(d) rows of the steps file count as rows of the seven lists", () => {
  const ok = check({
    ledger: { "promises.json": promisesOf({ "PRM-3": { no_target: "例", detail: "RD-3", from: ["S-1", "T-1-1"] } }) },
    system: { "data/details.json": details(rd1, { id: "RD-3", from: ["S-1", "T-1-1"] }) },
  });
  assert.deepEqual(driftLines(ok), []);
  assert.equal(ok.code, 0);
  one(
    check({
      ledger: { "promises.json": promisesOf({ "PRM-3": { no_target: "例", detail: "RD-3", from: ["S-1", "T-1-9"] } }) },
      system: { "data/details.json": details(rd1, { id: "RD-3", from: ["S-1", "T-1-9"] }) },
    }),
    "7 覧",
    "PRM-3",
    "from の行が 7 覧に無い: T-1-9",
  );
});

test("(d) the D-xxx number of a data model table counts as a row of the seven lists", () => {
  const screens = { SCREENS: [{ id: "S-1" }], DMR: [{ id: "drafts", did: "D-2" }] };
  const ok = check({
    ledger: { "promises.json": promisesOf({ "PRM-3": { no_target: "例", detail: "RD-3", from: ["S-1", "D-2"] } }) },
    system: { "data/screens.json": screens, "data/details.json": details(rd1, { id: "RD-3", from: ["S-1", "D-2"] }) },
  });
  assert.deepEqual(driftLines(ok), []);
  assert.equal(ok.code, 0);
  one(
    check({
      ledger: { "promises.json": promisesOf({ "PRM-3": { no_target: "例", detail: "RD-3", from: ["S-1", "D-9"] } }) },
      system: { "data/screens.json": screens, "data/details.json": details(rd1, { id: "RD-3", from: ["S-1", "D-9"] }) },
    }),
    "7 覧",
    "PRM-3",
    "from の行が 7 覧に無い: D-9",
  );
});

test("(d) seven lists without any id, and a routes file without any route, exit 2", () => {
  const noIds = check({
    system: { "data/rows.json": { ROWS: [] }, "data/screens.json": { SCREENS: [] }, "data/steps.json": [] },
  });
  assert.equal(noIds.code, 2);
  assert.match(noIds.err, /7 覧（data\/rows\.json・data\/screens\.json・data\/steps\.json）の id が 1 つも読めない/);
  const noRoutes = check({ system: { "docs/routes.md": "# 経路\n" } });
  assert.equal(noRoutes.code, 2);
  assert.match(noRoutes.err, /docs\/routes\.md から経路が 1 つも読めない/);
});

test("(e) an unbound test that is also in the ledger, an unbound route that is not in the routes file, and a missing synced", () => {
  one(
    check({ ledger: { "unbound.json": { tests: { "skip::": "外す", "m::one": "外す" }, routes: { "base GET /b": "外す" } } } }),
    "外した",
    "unbound.json",
    "外した試験が tests.json にも在る: m::one",
  );
  one(
    check({ ledger: { "unbound.json": { tests: { "skip::": "外す" }, routes: { "base GET /b": "外す", "base GET /z": "外す" } } } }),
    "外した",
    "unbound.json",
    "外した経路が docs/routes.md に無い: base GET /z",
  );
  const r = check({ ledger: { "target.json": {} } });
  one(r, "synced", "target.json", "synced.commit が無い");
  assert.match(r.md, /synced は `\?`/);
});

test("(3) merge commits are not listed among the commits after synced", () => {
  const r = check({ merge: true });
  assert.deepEqual(driftLines(r), []);
  assert.match(r.md, /\| \(3\) synced の後に src\/ を変えた commit \| 2 \|/);
  assert.match(r.md, /\| side \| `c\.rs` \|/);
  assert.doesNotMatch(r.md, /merge side/);
});

test("(f) every side of the one-to-one between promises and details is checked", () => {
  one(check({ system: { "data/details.json": undefined } }), "要件詳細", "data/details.json", "sys に要件詳細が無い");
  one(
    check({ system: { "data/details.json": details(rd1, { id: "RD-2", from: ["A-2"] }, rd3) } }),
    "要件詳細",
    "PRM-2",
    "引退した約束の番号が sys に出ている: RD-2",
  );
  one(check({ ledger: { "promises.json": promisesOf({ "PRM-3": { no_target: "例", from: ["S-1"] } }) } }), "要件詳細", "PRM-3", "detail が RD-3 でない: None");
  one(
    check({ ledger: { "promises.json": promisesOf({ "PRM-3": { no_target: "例", detail: "RD-3", from: ["S-1"], text: "文" } }) } }),
    "要件詳細",
    "PRM-3",
    "有効な約束が text を持つ（文の原本は sys の要件詳細）",
  );
  one(check({ system: { "data/details.json": details(rd1) } }), "要件詳細", "PRM-3", "sys に RD-3 が無い");
  one(
    check({ system: { "data/details.json": details(rd1, rd3, { id: "RD-4", from: [] }) } }),
    "要件詳細",
    "RD-4",
    "sys の RD-4 に当たる約束が台帳に無い",
  );
});

test("a failing ignored-list command exits 2", () => {
  const r = check({ config: { runners: { r1: { ...runner("r1"), ignored: ["cat", "lists/none.txt"] } } } });
  assert.equal(r.code, 2);
  assert.match(r.err, /回らない試験の一覧の命令（runner r1）が落ちた/);
});

test("a drift.json with a missing or malformed field exits 2 and names the field", () => {
  const bad = (config: Record<string, unknown>, field: RegExp) => {
    const r = check({ config });
    assert.equal(r.code, 2);
    assert.match(r.err, /drift\.json の欄が欠けているか形が違う: /);
    assert.match(r.err, field);
    assert.equal(r.out, "");
  };
  bad({ name: undefined }, /name（文字列）/);
  bad({ ledgerOnly: "kani:" }, /ledgerOnly（文字列の配列）/);
  bad({ runners: {} }, /runners（1 つ以上の runner の object）/);
  bad({ runners: { r1: { ...runner("r1"), list: "cat lists/r1.txt" } } }, /runners\.r1\.list（空でない文字列の配列）/);
  bad({ runners: { r1: { ...runner("r1"), ignored: [] } } }, /runners\.r1\.ignored（空でない文字列の配列）/);
  bad({ runners: { r1: { ...runner("r1"), line: "(" } } }, /runners\.r1\.line（正規表現）/);
  bad({ code: "" }, /code（空でない文字列か、その空でない配列）/);
  bad({ code: [] }, /code（空でない文字列か、その空でない配列）/);
  bad({ code: ["src/", ""] }, /code（空でない文字列か、その空でない配列）/);
  bad({ newRoutes: { show: "none" } }, /newRoutes（show が all か count の object）/);
  for (const textLang of ["en", [], ["fr"], ["en", "en"]]) bad({ textLang }, /textLang（ja・en を重ねずに並べた、空でない配列）/);
});

test("a code path that is not in the tree, or that git log refuses, exits 2 instead of listing no commits", () => {
  const typo = check({ config: { code: "scr/" } });
  assert.equal(typo.code, 2);
  assert.match(typo.err, /drift\.json の code の道が sys の木に無い: scr\//);
  assert.equal(typo.out, "");
  // 木の外を指す道は在るが、git log が断る
  const outside = check({ config: { code: "../" } });
  assert.equal(outside.code, 2);
  assert.match(outside.err, /git log が落ちた/);
  assert.equal(outside.out, "");
});

test("a code list lists commits that change any of its paths, with paths from the root, and checks every path is in the tree", () => {
  const r = check({ config: { code: ["src/", "lists/"] }, merge: true });
  assert.deepEqual(driftLines(r), []);
  assert.match(r.md, /\| \(3\) synced の後に src\/・lists\/ を変えた commit \| 2 \|/);
  assert.match(r.md, /\| 題 \| 変えた src\/・lists\/ \|/);
  assert.match(r.md, /\| add ｜ g \| `src\/b\.rs` \|/);
  assert.match(r.md, /\| side \| `src\/c\.rs` \|/);
  const typo = check({ config: { code: ["src/", "scr/"] } });
  assert.equal(typo.code, 2);
  assert.match(typo.err, /drift\.json の code の道が sys の木に無い: scr\//);
});

test("newRoutes.show count gives only the number of untraced routes and leaves them out of the total", () => {
  const r = check({ config: { newRoutes: { show: "count" } } });
  assert.deepEqual(driftLines(r), []);
  assert.equal(r.code, 0);
  assert.match(r.md, /^<!-- unbound: 2 -->\n/);
  assert.match(r.md, /\| \(2\) 約束からたどれない経路 \| 1（合計に入れない） \|/);
  assert.match(r.md, /1 件。drift\.json の `newRoutes\.show` が `count` なので並べない。/);
  assert.doesNotMatch(r.md, /base GET \/c/);
  const all = check({ config: { newRoutes: { show: "all" } } });
  assert.match(all.md, /^<!-- unbound: 3 -->\n/);
  assert.match(all.md, /\| `base GET \/c` \| A-2 \|/);
});

test("(f) a promise with text_sha256 is checked against the ja of its detail; one without it is only counted", () => {
  const ja = "認可コードは 1 度だけ token に換えられる";
  const prm1 = (ledger()["promises.json"] as Record<string, object>)["PRM-1"];
  const hashed = (over: Record<string, unknown> = {}) => promisesOf({ "PRM-1": { ...prm1, text_sha256: textHash(ja), ...over } });
  const same = check({ ledger: { "promises.json": hashed() }, system: { "data/details.json": details({ ...rd1, ja }, rd3) } });
  assert.deepEqual(driftLines(same), []);
  assert.equal(same.code, 0);
  assert.match(same.out, /^# 文の hash（text_sha256）の無い約束 1 件は、文の書き換えを照らしていない\n/);
  assert.match(same.md, /文の hash（`text_sha256`）を持たない有効な約束が 1 件ある。/);

  // 前後の空白と改行の違いは同じ文とみなす
  const padded = check({
    ledger: { "promises.json": hashed() },
    system: { "data/details.json": details({ ...rd1, ja: ` ${ja}\r\n` }, rd3) },
  });
  assert.deepEqual(driftLines(padded), []);

  // 1 字変えると食い違い
  const changed = ja.replace("1 度", "2 度");
  one(
    check({ ledger: { "promises.json": hashed() }, system: { "data/details.json": details({ ...rd1, ja: changed }, rd3) } }),
    "文",
    "PRM-1",
    `RD-1 の ja が台帳の text_sha256 と違う（台帳 ${textHash(ja).slice(0, 12)}・いま ${textHash(changed).slice(0, 12)}）: ${changed}`,
  );
  one(
    check({ ledger: { "promises.json": hashed({ text_sha256: "abc" }) }, system: { "data/details.json": details({ ...rd1, ja }, rd3) } }),
    "文",
    "PRM-1",
    "text_sha256 が sha256 の 16 進 64 字でない: abc",
  );
  one(check({ ledger: { "promises.json": hashed() }, system: { "data/details.json": details(rd1, rd3) } }), "文", "PRM-1", "RD-1 が ja を持たない");

  // 全部の約束が hash を持てば、数の行は出ない
  const all = promisesOf({
    "PRM-1": { ...prm1, text_sha256: textHash(ja) },
    "PRM-3": { no_target: "例", detail: "RD-3", from: ["S-1"], text_sha256: textHash("文") },
  });
  const quiet = check({ ledger: { "promises.json": all }, system: { "data/details.json": details({ ...rd1, ja }, { ...rd3, ja: "文" }) } });
  assert.equal(quiet.out, "# 約束 3・試験 2・的 1 を照らした。食い違い 0 件\n");
  assert.doesNotMatch(quiet.md, /text_sha256/);
});

test("--hashes prints text_sha256 of every active promise from the ja of its detail, without running the runners", () => {
  const r = check({
    hashes: true,
    system: { "data/details.json": details({ ...rd1, ja: "一" }, { ...rd3, ja: " 三\n" }), "lists/r1.txt": "" },
  });
  assert.equal(r.err, "");
  assert.equal(r.code, 0);
  // 台帳に書いた値が道具の版で変わらないよう、1 つは固定の値で見る
  assert.deepEqual(JSON.parse(r.out), {
    "PRM-1": textHash("一"),
    "PRM-3": "a4c3313deb180960469d0e79a770b9deee47fdeed74fe0f74d0bf51006fcc4f0",
  });
});

test("textLang picks the detail field(s) text_sha256 is checked against; any listed field may match, and --hashes uses the first", () => {
  const ja = "認可コードは 1 度だけ token に換えられる";
  const en = "An authorization code can be exchanged for a token only once";
  const prm1 = (ledger()["promises.json"] as Record<string, object>)["PRM-1"];
  const hashed = (text: string) => promisesOf({ "PRM-1": { ...prm1, text_sha256: textHash(text) } });
  const sys = { "data/details.json": details({ ...rd1, ja, en }, rd3) };
  const run = (text: string, textLang?: string[]) =>
    check({ ledger: { "promises.json": hashed(text) }, system: sys, ...(textLang ? { config: { textLang } } : {}) });

  // 既定は ja だけ: en の hash は食い違い
  assert.deepEqual(driftLines(run(ja)), []);
  one(run(en), "文", "PRM-1", `RD-1 の ja が台帳の text_sha256 と違う（台帳 ${textHash(en).slice(0, 12)}・いま ${textHash(ja).slice(0, 12)}）: ${ja}`);
  // en だけ: ja の hash は食い違い、いまの文は en で出す
  assert.deepEqual(driftLines(run(en, ["en"])), []);
  one(run(ja, ["en"]), "文", "PRM-1", `RD-1 の en が台帳の text_sha256 と違う（台帳 ${textHash(ja).slice(0, 12)}・いま ${textHash(en).slice(0, 12)}）: ${en}`);
  // 移りの間: どちらでも合う。どちらとも違えば、並べた欄の名と先頭の欄の文を出す
  assert.deepEqual(driftLines(run(en, ["en", "ja"])), []);
  assert.deepEqual(driftLines(run(ja, ["en", "ja"])), []);
  one(run("x", ["en", "ja"]), "文", "PRM-1", `RD-1 の en か ja が台帳の text_sha256 と違う（台帳 ${textHash("x").slice(0, 12)}・いま ${textHash(en).slice(0, 12)}）: ${en}`);
  // 並べた欄をどれも持たない
  one(
    check({ ledger: { "promises.json": hashed(en) }, system: { "data/details.json": details({ ...rd1, ja }, rd3) }, config: { textLang: ["en"] } }),
    "文",
    "PRM-1",
    "RD-1 が en を持たない",
  );
  one(
    check({ ledger: { "promises.json": hashed(en) }, system: { "data/details.json": details(rd1, rd3) }, config: { textLang: ["en", "ja"] } }),
    "文",
    "PRM-1",
    "RD-1 が en も ja も持たない",
  );

  // --hashes は先頭の欄から。その欄を持たない約束は出さない
  const hs = (textLang: string[]) =>
    JSON.parse(
      check({
        hashes: true,
        config: { textLang },
        system: { "data/details.json": details({ ...rd1, ja: "一", en: "one" }, { ...rd3, ja: "三" }), "lists/r1.txt": "" },
      }).out,
    );
  assert.deepEqual(hs(["en", "ja"]), { "PRM-1": textHash("one") });
  assert.deepEqual(hs(["ja", "en"]), { "PRM-1": textHash("一"), "PRM-3": textHash("三") });
});

test("unboundMax turns a kind red only when its count goes over the cap, and names the kinds whose cap can go down", () => {
  // The clean tree has 1 new test, 1 untraced route and 1 commit after synced.
  const at = check({ config: { unboundMax: { tests: 1, routes: 1, commits: 1 } } });
  assert.deepEqual(driftLines(at), []);
  assert.equal(at.code, 0);
  assert.doesNotMatch(at.out, /unboundMax/);

  const over = check({ config: { unboundMax: { tests: 0, commits: 5 } } });
  assert.deepEqual(driftLines(over), ["結ばれていない\tdrift.json\tunboundMax.tests の 0 を超えた: 1"]);
  assert.equal(over.code, 1);
  assert.match(over.out, /食い違い 1 件/);
  assert.match(over.out, /# unboundMax より少ない（drift\.json の上限を下げてよい）: commits 1\/5\n/);

  // One kind going down does not make room for another: each kind has its own cap.
  const shifted = check({ config: { unboundMax: { tests: 3, routes: 0 } } });
  assert.deepEqual(driftLines(shifted), ["結ばれていない\tdrift.json\tunboundMax.routes の 0 を超えた: 1"]);
  assert.equal(shifted.code, 1);

  for (const bad of [{ tests: -1 }, { tests: 1.5 }, { targets: 1 }, [1]]) {
    const r = check({ config: { unboundMax: bad } });
    assert.equal(r.code, 2);
    assert.match(r.err, /unboundMax（tests・routes・commits を 0 以上の整数で持つ object）/);
  }
});

test("without links and code, drift checks only the ledger against the tests and the code: no seven lists, details, routes or synced", () => {
  // A tool whose promises keep their own text and numbers, and that has no routes (maynae, vicara).
  const own = {
    "promises.json": {
      "PRM-1": { text: "自分の文", from: ["X-9"], check: "m::one" },
      "PRM-3": { no_target: "例", text: "自分の文", detail: "Z-7" },
    },
  };
  const bare = { links: undefined, code: undefined };
  const ok = check({ config: bare, ledger: { ...own, "unbound.json": { tests: { "skip::": "外す" } }, "target.json": {} } });
  assert.deepEqual(driftLines(ok), []);
  assert.equal(ok.code, 0);
  assert.match(ok.md, /\| \(1\) 新しい試験 \| 1 \|/);
  assert.doesNotMatch(ok.md, /\(2\)|\(3\)|synced/);

  // What is still checked: the target's find, the test names, what the ledger points at, and what unbound.json leaves out.
  const red = check({
    config: { ...bare, unboundMax: { tests: 0 } },
    ledger: {
      ...own,
      "mutations.json": [{ promise: "PRM-1", file: "src/a.rs", find: "x + 2", replace: "x", expect_red: ["TST-1"] }],
      "tests.json": { "TST-1": { name: "m::gone", runner: "r1", promises: ["PRM-1"] } },
      "unbound.json": { tests: { "skip::": "外す" }, routes: { "base GET /b": "外す" } },
    },
  });
  assert.equal(red.code, 1);
  const kinds = driftLines(red).map((l) => l.split("\t")[0]);
  assert.deepEqual([...new Set(kinds)].sort(), ["外した", "指し先", "的", "結ばれていない", "試験"].sort());
  assert.ok(driftLines(red).some((l) => l.includes("links が無いので経路は外せない: base GET /b")));

  // Caps and options that need links or code are refused, and so is --hashes.
  for (const [config, msg] of [
    [{ ...bare, unboundMax: { routes: 0 } }, /unboundMax\.routes は links が要る/],
    [{ ...bare, unboundMax: { commits: 0 } }, /unboundMax\.commits は code が要る/],
    [{ ...bare, newRoutes: { show: "count" } }, /newRoutes は links が要る/],
  ] as const) {
    const r = check({ config, ledger: own });
    assert.equal(r.code, 2);
    assert.match(r.err, msg);
  }
  const h = check({ config: bare, ledger: own, hashes: true });
  assert.equal(h.code, 2);
  assert.match(h.err, /--hashes は links が要る/);
});

test("(g) an active promise with no target and no no_target reason; (h) one with no requirement number", () => {
  const prm3 = { detail: "RD-3", from: ["S-1"] };
  one(check({ ledger: { "promises.json": promisesOf({ "PRM-3": prm3 }) } }), "的", "PRM-3", "的が無く、的の無い理由（no_target）も無い");
  one(
    check({ ledger: { "promises.json": promisesOf({ "PRM-3": { ...prm3, no_target: " " } }) } }),
    "的",
    "PRM-3",
    "的が無く、的の無い理由（no_target）も無い",
  );
  // a target that guards the promise is enough, and so is a reason; retired and candidate promises are not checked
  const guarded = [...(ledger()["mutations.json"] as object[]), { promise: "PRM-3", file: "src/a.rs", find: "x + 1", expect_red: ["TST-2"] }];
  assert.deepEqual(driftLines(check({ ledger: { "promises.json": promisesOf({ "PRM-3": prm3 }), "mutations.json": guarded } })), []);
  assert.deepEqual(driftLines(check({ ledger: { "promises.json": promisesOf({ "PRM-3": { ...prm3, state: "candidate" } }) } })), []);
  // (h): from, requirement, spec or detail names the requirement; current is read as active
  const own = (over: Record<string, unknown>) =>
    check({
      config: { links: undefined },
      ledger: {
        "promises.json": { "PRM-1": { text: "自分の文", check: "m::one", ...over }, "PRM-3": { text: "自分の文", no_target: "例", from: ["S-1"] } },
        "unbound.json": { tests: { "skip::": "外す" } },
      },
    });
  one(own({ state: "current" }), "番号", "PRM-1", "要件の番号（from・requirement・spec・detail のどれか）が無い");
  one(own({ from: [] }), "番号", "PRM-1", "要件の番号（from・requirement・spec・detail のどれか）が無い");
  for (const f of ["from", "requirement", "spec"]) assert.deepEqual(driftLines(own({ [f]: ["X-1"] })), []);
  assert.deepEqual(driftLines(own({ requirement: "REQ-1" })), []);
  assert.deepEqual(driftLines(own({ state: "candidate" })), []);
});
