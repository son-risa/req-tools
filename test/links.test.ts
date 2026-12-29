import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPlaces, countHoles, deriveLinks, fileLines, loadLinks, main, renderLinks } from "../links.ts";
import type { LinksConfig } from "../types.ts";

const config: LinksConfig = {
  words: { promise: "約束", nonfunctional: "非機能" },
  data: { lists: ["data/rows.json", "data/other.json"], steps: "data/steps.json" },
  promises: { file: "data/promises.json", key: "P", from: "from", outside: ["P-"] },
  nonfunctional: { file: "data/nf.json", key: "NF", manual: "manual" },
  lists: [
    { name: "操作", items: "ROWS[]", ops: [], places: ["ROWS[].children[].at"] },
    { name: "画面", items: "SCREENS[]", ops: [{ field: "ops" }], places: ["SCREENS[].file"] },
    { name: "設定", items: "ST[]", ops: [{ map: "GPID" }, { inverse: "GATE" }], places: [] },
    { name: "表", items: "DMR[]", ops: [{ map: "DMOP", field: "o" }], places: ["DMR[].at"], alias: "did" },
    { name: "手順", items: "TJ[].steps[]", ops: [{ field: "ops" }], places: [] },
  ],
  routes: {
    file: "docs/routes.md",
    line: "^\\| (base) \\| ([A-Z]+) \\| `([^`]+)` \\|",
    list: "操作",
    field: "children[].route",
    parts: ["place", "method", "path"],
  },
  places: { extensions: ["rs", "md"], names: ["Dockerfile"] },
};

const route = (method: string, path: string) => ({ place: "base", method, path });

const rows = (over: Record<string, unknown> = {}) => ({
  ROWS: [
    { id: "A-1", children: [{ route: route("GET", "/a"), at: ["src/a.rs:2"] }] },
    {
      id: "A-2",
      children: [{ route: route("POST", "/b"), at: ["src/a.rs:1-3", "Dockerfile"], why: "src/none.rs:9" }],
    },
    { id: "A-3", children: [] },
  ],
  ...over,
});

const other = (over: Record<string, unknown> = {}) => ({
  SCREENS: [{ id: "S-1", ops: ["A-1"], file: "src/a.rs:3" }, { id: "S-2" }, { id: "S-3", ops: ["A-2"] }],
  ST: [{ id: "ST-1" }, { id: "ST-2" }, { id: "ST-3" }],
  GPID: { "ST-1": ["A-1#2"] },
  GATE: { "A-2#1": ["ST-2"] },
  DMR: [
    { id: "users", did: "D-001", at: ["docs/routes.md:1"] },
    { id: "logs", did: "D-002" },
    { id: "audit", did: "D-003" },
  ],
  DMOP: { users: { o: ["A-3"], e: 0 }, logs: { o: ["A-2"], e: 0 }, audit: { o: [], e: 0 } },
  ...over,
});

const promises = (extra: Array<{ id: string; from: string[] }> = []) => ({
  P: [
    { id: "R-1", from: ["A-1", "P-9"] },
    { id: "R-2", from: ["A-2", "D-001"] },
    { id: "R-3", from: ["S-1"] },
    ...extra,
  ],
});

const nf = (extra: Array<Record<string, unknown>> = []) => ({
  NF: [
    { id: "NF-1", links: ["ST-3", "D-002", "D-003", "R-1"], verify: [{ how: "ci" }] },
    { id: "NF-2", links: ["T-1-2", "NF-1"], verify: [] },
    { id: "NF-3", verify: [{ how: "manual" }] },
    { id: "NF-4", verify: [{ how: "manual" }, { how: "ci" }] },
    ...extra,
  ],
});

function tree(over: Record<string, unknown> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "links-"));
  mkdirSync(join(root, "data"));
  mkdirSync(join(root, "docs"));
  mkdirSync(join(root, "src"));
  const files: Record<string, unknown> = {
    "data/rows.json": rows(),
    "data/other.json": other(),
    "data/steps.json": [
      {
        id: "T-1",
        steps: [
          { id: "T-1-1", ops: ["A-2"] },
          { id: "T-1-2", ops: [] },
        ],
      },
    ],
    "data/promises.json": promises(),
    "data/nf.json": nf(),
    "docs/routes.md": [
      "# 経路",
      "",
      "| base | GET | `/a` |",
      "| base | POST | `/b` |",
      "| base | GET | `/c` |",
      "| base | PUT | `/d` |",
    ].join("\n"),
    "src/a.rs": "a\nb\nc\n",
    Dockerfile: "FROM x\n",
    ...over,
  };
  for (const [f, body] of Object.entries(files)) {
    writeFileSync(join(root, f), typeof body === "string" ? body : JSON.stringify(body));
  }
  return root;
}

const withTree = <T>(over: Record<string, unknown>, fn: (root: string) => T): T => {
  const root = tree(over);
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

const derive = (over: Record<string, unknown> = {}, cfg: LinksConfig = config) =>
  withTree(over, (root) => deriveLinks(loadLinks(root, cfg), cfg));

const places = (over: Record<string, unknown> = {}) =>
  withTree(over, (root) => checkPlaces(loadLinks(root, config).lists, config, fileLines(root)));

test("rows are covered directly, through their operations, through a verified nonfunctional row, or counted as holes, each row once", () => {
  const byName = Object.fromEntries(derive().holes.rows.map((l) => [l.name, l]));
  assert.deepEqual(byName["操作"], { name: "操作", total: 3, direct: 2, viaOps: 0, viaNf: 0, settled: 0, without: ["A-3"] });
  assert.deepEqual(byName["画面"], { name: "画面", total: 3, direct: 1, viaOps: 1, viaNf: 0, settled: 0, without: ["S-2"] });
  assert.deepEqual(byName["設定"], { name: "設定", total: 3, direct: 0, viaOps: 2, viaNf: 1, settled: 0, without: [] });
  assert.deepEqual(byName["表"], { name: "表", total: 3, direct: 1, viaOps: 1, viaNf: 1, settled: 0, without: [] });
  assert.deepEqual(byName["手順"], { name: "手順", total: 2, direct: 0, viaOps: 1, viaNf: 0, settled: 0, without: ["T-1-2"] });
});

test("routes without a row and routes whose rows have no promise are counted, and nonfunctional rows without a check or with only manual checks are listed", () => {
  const report = derive({
    "data/rows.json": rows({
      ROWS: [
        { id: "A-1", children: [{ route: route("GET", "/a") }] },
        { id: "A-2", children: [{ route: route("POST", "/b") }] },
        { id: "A-3", children: [{ route: route("GET", "/c") }] },
      ],
    }),
  });
  assert.equal(report.routes, 4);
  assert.deepEqual(report.holes.routesWithoutRow, ["base PUT /d"]);
  assert.deepEqual(report.holes.routesWithoutPromise, [{ route: "base GET /c", rows: ["A-3"] }]);
  assert.deepEqual(report.holes.nfWithoutVerify, ["NF-2"]);
  assert.deepEqual(report.holes.nfManualOnly, ["NF-3"]);
});

test("the word for a manual check comes from the config", () => {
  const cfg = { ...config, nonfunctional: { ...config.nonfunctional, manual: "hand" } };
  const report = derive({ "data/nf.json": nf([{ id: "NF-5", verify: [{ how: "hand" }] }]) }, cfg);
  assert.deepEqual(report.holes.nfManualOnly, ["NF-5"]);
});

test("a configured field that the ledger never fills is an error", () => {
  const unread = (over: Record<string, unknown>, message: RegExp) => assert.throws(() => derive(over), message);
  const screens = [{ id: "S-1" }, { id: "S-2" }];
  unread({ "data/other.json": other({ SCREENS: screens }) }, /画面の操作の欄 ops が台帳から 1 件も読めない/);
  unread({ "data/other.json": other({ GPID: undefined }) }, /設定の操作の欄 GPID が台帳から/);
  unread({ "data/other.json": other({ GATE: undefined }) }, /設定の操作の欄 GATE が台帳から/);
  unread({ "data/other.json": other({ GPID: { "ST-9": ["A-1#2"] } }) }, /設定の操作の欄 GPID が台帳から/);
  unread({ "data/other.json": other({ GATE: { "A-2#1": ["ST-9"] } }) }, /設定の操作の欄 GATE が台帳から/);
  unread({ "data/other.json": other({ DMOP: { users: { e: 0 } } }) }, /表の操作の欄 DMOP\.\*\.o が台帳から/);
  unread({ "data/other.json": other({ DMR: [{ id: "users" }, { id: "logs" }] }) }, /表の alias did が台帳から/);
  unread(
    {
      "data/rows.json": rows({
        ROWS: [
          { id: "A-1", children: [] },
          { id: "A-2", children: [] },
          { id: "A-3", children: [] },
        ],
      }),
    },
    /経路の欄 children\[\]\.route が台帳から/,
  );
});

const settledConfig: LinksConfig = { ...config, settled: { file: "data/settled.json", key: "S", reason: "ja" } };
const settled = (...ids: string[]) => ({ S: ids.map((id) => ({ id, ja: `${id} の理由 | 縦棒`, en: "why" })) });

test("a route whose rows were all decided to have no promise is not a hole, but one with an undecided row still is", () => {
  const report = derive(
    {
      "data/rows.json": rows({
        ROWS: [
          { id: "A-1", children: [{ route: route("GET", "/a") }] },
          { id: "A-2", children: [{ route: route("POST", "/b") }] },
          { id: "A-3", children: [{ route: route("GET", "/c") }, { route: route("PUT", "/d") }] },
          { id: "A-4", children: [{ route: route("PUT", "/d") }] },
        ],
      }),
      "data/settled.json": settled("A-3"),
    },
    settledConfig,
  );
  assert.deepEqual(report.holes.routesWithoutPromise, [{ route: "base PUT /d", rows: ["A-3", "A-4"] }]);
});

test("rows and nonfunctional rows decided to have no promise are not holes and are listed with their list and reason", () => {
  const nfNoTable = nf().NF.map((n) => (n.id === "NF-1" ? { ...n, links: ["ST-3", "D-002", "R-1"] } : n));
  const over = { "data/settled.json": settled("A-3", "T-1-2", "D-003", "NF-2", "NF-3"), "data/nf.json": { NF: nfNoTable } };
  const report = derive(over, settledConfig);
  const byName = Object.fromEntries(report.holes.rows.map((l) => [l.name, l]));
  assert.deepEqual(byName["操作"], { name: "操作", total: 3, direct: 2, viaOps: 0, viaNf: 0, settled: 1, without: [] });
  assert.deepEqual(byName["表"], { name: "表", total: 3, direct: 1, viaOps: 1, viaNf: 0, settled: 1, without: [] });
  assert.deepEqual(byName["手順"], { name: "手順", total: 2, direct: 0, viaOps: 1, viaNf: 0, settled: 1, without: [] });
  assert.deepEqual(byName["画面"]!.without, ["S-2"]);
  assert.deepEqual(report.holes.nfWithoutVerify, []);
  assert.deepEqual(report.holes.nfManualOnly, []);
  assert.deepEqual(
    report.settled.map((x) => [x.list, x.id]),
    [
      ["操作", "A-3"],
      ["手順", "T-1-2"],
      ["表", "D-003"],
      ["非機能", "NF-2"],
      ["非機能", "NF-3"],
    ],
  );
  const md = renderLinks(report, settledConfig);
  assert.match(md, /## 約束を付けないと決めた行（5）/);
  assert.match(md, /\| 操作 \| A-3 \| A-3 の理由 \\\| 縦棒 \|/);
  assert.doesNotMatch(md, /約束の無い行（操作）/);
});

test("a row decided to have no promise must exist and must not have a promise, also when named by its alias", () => {
  const bad = (ids: string[], message: RegExp) =>
    assert.throws(() => derive({ "data/settled.json": settled(...ids) }, settledConfig), message);
  bad(["A-3", "X-9", "NF-9"], /約束を付けないと決めた行に、7 覧の行にも非機能にも無い id がある: X-9・NF-9/);
  bad(["A-1"], /約束を付けないと決めた行に、約束がある: A-1/);
  bad(["users"], /約束を付けないと決めた行に、約束がある: users/);
  bad(["D-001"], /約束を付けないと決めた行に、約束がある: D-001/);
  assert.throws(() => derive({}, settledConfig), /data\/settled\.json が読めない/);
});

test("a nonfunctional link that names no row, promise or nonfunctional row is an error", () => {
  assert.throws(
    () => derive({ "data/nf.json": nf([{ id: "NF-5", links: ["X-9"], verify: [] }]) }),
    /非機能の links に、7 覧の行・約束・非機能のどれにも無い id がある: NF-5→X-9/,
  );
});

test("a nonfunctional verify that is not an array of {how, ref} is an error, not a row without a check", () => {
  const bad = (verify: unknown) =>
    assert.throws(
      () => derive({ "data/nf.json": nf([{ id: "NF-5", links: ["A-1"], verify }]) }),
      /data\/nf\.json の verify が \{how, ref\} の配列でない: NF-5/,
    );
  bad({ how: "ci", ref: "ci.yml#test" });
  bad("ci");
  bad([{ ref: "ci.yml#test" }]);
  bad([null]);
});

test("places are read only from the configured fields, and a missing file or a line outside the file is reported", () => {
  assert.deepEqual(places(), { places: 5, errors: [] });
  const bad = places({
    "data/rows.json": rows({
      ROWS: [{ id: "A-1", children: [{ at: ["src/a.rs:0", "src/a.rs:3-1", "src/a.rs:1, 9", "src/a.rs:2-4"] }] }],
    }),
    "data/other.json": other({ SCREENS: [{ id: "S-1", file: "src/gone.rs:1" }] }),
  });
  assert.deepEqual(bad.errors, [
    "操作 A-1.at: 在処 src/a.rs:0 の行 0 が file（3 行）に収まらない",
    "操作 A-1.at: 在処 src/a.rs:3-1 の行 3-1 が file（3 行）に収まらない",
    "操作 A-1.at: 在処 src/a.rs:1, 9 の行 9 が file（3 行）に収まらない",
    "操作 A-1.at: 在処 src/a.rs:2-4 の行 2-4 が file（3 行）に収まらない",
    "画面 S-1.file: 在処 src/gone.rs:1 の file が無い",
  ]);
});

test("a configured place field that the ledger never fills is reported by its path", () => {
  const report = places({
    "data/other.json": other({
      DMR: [
        { id: "users", did: "D-001" },
        { id: "logs", did: "D-002" },
      ],
    }),
  });
  assert.deepEqual(report.errors, ["設定の在処の欄 DMR[].at が台帳から 1 件も読めない"]);
});

const runWith = (cfgBody: LinksConfig, over: Record<string, unknown>, ...args: string[]): number =>
  withTree(over, (root) => {
    const cfg = join(root, "links.json");
    writeFileSync(cfg, JSON.stringify(cfgBody));
    const write = process.stdout.write;
    const werr = process.stderr.write;
    process.stdout.write = () => true;
    process.stderr.write = () => true;
    try {
      return main(["--config", cfg, "--root", root, ...args]);
    } finally {
      process.stdout.write = write;
      process.stderr.write = werr;
    }
  });

const run = (over: Record<string, unknown>, ...args: string[]): number => runWith(config, over, ...args);

test("the tool ends with 0 when there are holes, and with 1 when the data cannot be read or names an unknown row", () => {
  assert.equal(run({}, "--json"), 0);
  assert.equal(run({}), 0);
  assert.equal(run({ "data/nf.json": "{" }), 1);
  assert.equal(run({ "docs/routes.md": "# 経路\n" }), 1);
  assert.equal(run({ "data/other.json": other({ ST: [] }), "data/nf.json": { NF: [] } }), 1);
  assert.equal(run({ "data/promises.json": promises([{ id: "R-9", from: ["A-9"] }]) }), 1);
});

test("the place check ends with 1 when a place is missing, when no place can be read, or when a promise names an unknown row", () => {
  assert.equal(run({}, "--places"), 0);
  const gone = rows({
    ROWS: [
      { id: "A-1", children: [{ route: route("GET", "/a"), at: ["src/gone.rs"] }] },
      { id: "A-2", children: [] },
      { id: "A-3", children: [] },
    ],
  });
  assert.equal(run({ "data/rows.json": gone }, "--places"), 1);
  const words = {
    "data/rows.json": rows({
      ROWS: [
        { id: "A-1", children: [{ route: route("GET", "/a"), at: ["なし"] }] },
        { id: "A-2", children: [] },
        { id: "A-3", children: [] },
      ],
    }),
    "data/other.json": other({
      SCREENS: [{ id: "S-1", ops: ["A-1"], file: "なし" }],
      DMR: [{ id: "users", did: "D-001", at: "なし" }],
    }),
    "data/promises.json": { P: [{ id: "R-1", from: ["A-1"] }] },
    "data/nf.json": { NF: [] },
  };
  assert.equal(
    withTree(words, (root) => checkPlaces(loadLinks(root, config).lists, config, fileLines(root))).errors.join(),
    "在処の欄から在処が 1 つも読めない",
  );
  assert.equal(run(words, "--places"), 1);
  assert.equal(run({ "data/promises.json": promises([{ id: "R-9", from: ["A-9"] }]) }, "--places"), 1);
});

test("the hole count adds rows without a promise, routes without a row or a promise, and nonfunctional rows without a check, but not manual-only ones", () => {
  const report = derive({
    "data/rows.json": rows({
      ROWS: [
        { id: "A-1", children: [{ route: route("GET", "/a") }] },
        { id: "A-2", children: [{ route: route("POST", "/b") }] },
        { id: "A-3", children: [{ route: route("GET", "/c") }] },
      ],
    }),
  });
  const h = report.holes;
  const rowHoles = h.rows.reduce((n, l) => n + l.without.length, 0);
  assert.ok(rowHoles > 0);
  assert.equal(h.routesWithoutRow.length, 1);
  assert.equal(h.routesWithoutPromise.length, 1);
  assert.equal(h.nfWithoutVerify.length, 1);
  assert.equal(h.nfManualOnly.length, 1);
  assert.equal(countHoles(report), rowHoles + 3);
});

test("--holes ends with 1 when holesMax is missing or not a whole number at or above 0, or when the holes pass it, and with 0 at or below it", () => {
  const n = countHoles(derive());
  assert.equal(runWith(config, {}, "--holes"), 1);
  assert.equal(runWith({ ...config, holesMax: -1 }, {}, "--holes"), 1);
  assert.equal(runWith({ ...config, holesMax: 1.5 }, {}, "--holes"), 1);
  assert.equal(runWith({ ...config, holesMax: n - 1 }, {}, "--holes"), 1);
  assert.equal(runWith({ ...config, holesMax: n }, {}, "--holes"), 0);
  assert.equal(runWith({ ...config, holesMax: n + 1 }, {}, "--holes"), 0);
  assert.equal(runWith({ ...config, holesMax: n }, { "data/nf.json": "{" }, "--holes"), 1);
});

test("with upstream, routes and route-list rows held by the other system's promises are not holes and are listed on their own", () => {
  const cfg: LinksConfig = { ...config, upstream: { file: "data/up.json", path: "path", method: "method" } };
  const up = {
    source: { repo: "o/up", commit: "abc" },
    routes: {
      "GET /c": { promises: ["PRM-1"] },
      "PUT /d": { promises: [] },
      "POST /x/:name": { promises: ["PRM-2"] },
      "POST /d": { promises: ["PRM-3"] },
    },
  };
  const report = derive(
    {
      "data/up.json": up,
      "data/rows.json": rows({
        ROWS: [
          { id: "A-1", children: [{ route: route("GET", "/a") }] },
          { id: "A-2", children: [{ route: route("POST", "/b") }] },
          { id: "A-3", children: [{ route: route("GET", "/c") }, { route: route("POST", "/x/:id") }] },
          { id: "A-4", children: [{ route: route("GET", "/c") }, { route: route("PUT", "/d") }] },
        ],
      }),
    },
    cfg,
  );
  assert.deepEqual(report.holes.routesWithoutPromise, [{ route: "base PUT /d", rows: ["A-4"] }]);
  const ops = report.holes.rows.find((l) => l.name === "操作")!;
  assert.equal(ops.viaUpstream, 1, "A-3 has every route held; A-4 has /d without a promise");
  assert.deepEqual(ops.without, ["A-4"]);
  assert.deepEqual(report.upstream, { source: "o/up@abc", rows: ["A-3"], routes: ["base GET /c"] }, "POST /d upstream does not hold PUT /d");
  assert.match(renderLinks(report, cfg), /上流（o\/up@abc）の約束だけが守る経路（穴に数えない） \| 1 \/ 4/);
});

test("without method, any method of the path is held; without upstream the report has no upstream fields", () => {
  const cfg: LinksConfig = { ...config, upstream: { file: "data/up.json", path: "path" } };
  const up = { source: { repo: "o/up", commit: "abc" }, routes: { "DELETE /c": { promises: ["PRM-1"] } } };
  const over = { "data/up.json": up, "data/rows.json": rows({ ROWS: [{ id: "A-1", children: [] }, { id: "A-2", children: [] }, { id: "A-3", children: [{ route: route("GET", "/c") }] }] }) };
  assert.deepEqual(derive(over, cfg).upstream?.routes, ["base GET /c"]);
  const colon = {
    "data/up.json": { source: { repo: "o/up", commit: "abc" }, routes: { "POST /e/:id:cancel": { promises: ["PRM-1"] } } },
    "data/rows.json": rows({ ROWS: [{ id: "A-1", children: [] }, { id: "A-2", children: [] }, { id: "A-3", children: [{ route: route("POST", "/e/:id:delete") }] }] }),
  };
  assert.deepEqual(derive(colon, cfg).upstream?.rows, [], "a segment with a second colon is compared as written");
  const plain = derive(over);
  assert.equal(plain.upstream, undefined);
  assert.equal("viaUpstream" in plain.holes.rows[0]!, false);
});

test("an upstream file of the wrong shape, or a part that routes.parts lacks, is an error", () => {
  const cfg: LinksConfig = { ...config, upstream: { file: "data/up.json", path: "path" } };
  assert.throws(() => derive({ "data/up.json": { routes: {} } }, cfg), /source: \{repo, commit\}/);
  assert.throws(() => derive({ "data/up.json": { source: { repo: "r", commit: "c" }, routes: { "/a": { promises: [] } } } }, cfg), /METHOD/);
  const bad: LinksConfig = { ...config, upstream: { file: "data/up.json", path: "nope" } };
  assert.throws(() => derive({ "data/up.json": { source: { repo: "r", commit: "c" }, routes: { "GET /a": { promises: ["P"] } } } }, bad), /routes\.parts/);
});
