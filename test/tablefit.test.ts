import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadLinks, readUpstream } from "../links.ts";
import { fit, main, report } from "../tablefit.ts";
import type { LinksConfig } from "../types.ts";

const config: LinksConfig = {
  words: { promise: "promise", nonfunctional: "nonfunctional" },
  data: { lists: ["data/rows.json"] },
  promises: { file: "data/p.json", key: "P", from: "from", outside: [] },
  nonfunctional: { file: "data/nf.json", key: "NF", manual: "manual" },
  lists: [{ name: "ops", items: "ROWS[]", ops: [], places: [] }],
  routes: { file: "docs/routes.md", line: "^\\| ([A-Z]+) \\| `([^`]+)` \\|", list: "ops", field: "children[].route", parts: ["method", "path"] },
  places: { extensions: ["ts"], names: [] },
};

const r = (method: string, path: string) => ({ route: { method, path } });
const table = (routes: Record<string, string[]>) => ({
  source: { repo: "o/up", commit: "abc" },
  routes: Object.fromEntries(Object.entries(routes).map(([k, ps]) => [k, { promises: ps }])),
});

// A-1 holds GET /a with its own promise; A-2 calls GET /c, A-3 calls PUT /d, A-4 calls both. Five holes: A-2, A-3, A-4, GET /c, PUT /d.
function tree(files: Record<string, unknown> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "tablefit-"));
  mkdirSync(join(root, "data"));
  mkdirSync(join(root, "docs"));
  const all: Record<string, unknown> = {
    "data/rows.json": {
      ROWS: [
        { id: "A-1", children: [r("GET", "/a")] },
        { id: "A-2", children: [r("GET", "/c")] },
        { id: "A-3", children: [r("PUT", "/d")] },
        { id: "A-4", children: [r("GET", "/c"), r("PUT", "/d")] },
      ],
    },
    "data/p.json": { P: [{ id: "R-1", from: ["A-1"] }] },
    "data/nf.json": { NF: [] },
    "docs/routes.md": ["| GET | `/a` |", "| GET | `/c` |", "| PUT | `/d` |"].join("\n"),
    ...files,
  };
  for (const [f, body] of Object.entries(all)) writeFileSync(join(root, f), typeof body === "string" ? body : JSON.stringify(body));
  return root;
}

function inTree<T>(files: Record<string, unknown>, fn: (root: string) => T): T {
  const root = tree(files);
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const tryTable = (cfg: LinksConfig, files: Record<string, unknown>, method?: string) =>
  inTree(files, (root) =>
    fit(loadLinks(root, cfg), cfg, readUpstream(join(root, "data/cand.json")), { path: "path", ...(method ? { method } : {}) }),
  );

test("fit counts the holes before and after a candidate table and names the rows and routes it closes", () => {
  const f = tryTable(config, { "data/cand.json": table({ "GET /c": ["X-1"] }) }, "method");
  assert.deepEqual(f, { table: "o/up@abc", tableRoutes: 1, before: 5, after: 3, rows: ["A-2"], routes: ["GET /c"] }, "A-4 also calls PUT /d");
  assert.equal(report(f), "table o/up@abc (1 routes with promises): holes 5 -> 3, closes 2\nrows closed: A-2\nroutes closed: GET /c");
});

test("fit adds the candidate to the upstream routes the system already has, so a row needing both closes and routes held before stay held", () => {
  const cfg: LinksConfig = { ...config, upstream: { file: "data/up.json", path: "path", method: "method" } };
  const f = tryTable(cfg, { "data/up.json": table({ "PUT /d": ["X-2"] }), "data/cand.json": table({ "GET /c": ["X-1"] }) });
  assert.deepEqual(f, { table: "o/up@abc", tableRoutes: 1, before: 3, after: 0, rows: ["A-2", "A-4"], routes: ["GET /c"] });
});

test("a candidate route without promises, or with another method when the method is compared, closes nothing", () => {
  const cand = { "data/cand.json": table({ "GET /c": [], "POST /c": ["X-1"] }) };
  const f = tryTable(config, cand, "method");
  assert.deepEqual(f, { table: "o/up@abc", tableRoutes: 1, before: 5, after: 5, rows: [], routes: [] });
  assert.equal(report(f), "table o/up@abc (1 routes with promises): holes 5 -> 5, closes 0");
  assert.deepEqual(tryTable(config, cand).rows, ["A-2"], "without --method, POST /c holds any method of /c");
});

test("main ends with 0 when the table closes a hole, 1 when it closes none, and 2 on a missing or unknown flag or a table that cannot be read", () => {
  const files = {
    "cfg.json": config,
    "data/good.json": table({ "GET /c": ["X-1"] }),
    "data/none.json": table({ "GET /z": ["X-1"] }),
    "data/bad.json": { routes: {} },
  };
  inTree(files, (root) => {
    const run = (...args: string[]) => main(["--config", join(root, "cfg.json"), "--root", root, ...args]);
    const log = console.log;
    const err = process.stderr.write;
    const out: string[] = [];
    console.log = (s: string) => void out.push(s);
    process.stderr.write = () => true;
    try {
      assert.equal(run("--table", join(root, "data/good.json"), "--method", "method"), 0);
      assert.equal(run("--table", join(root, "data/none.json"), "--json"), 1);
      assert.equal(JSON.parse(out[1]!).after, 5);
      assert.equal(run(), 2);
      assert.equal(run("--table", join(root, "data/good.json"), "--nope"), 2);
      assert.equal(run("--table", join(root, "data/missing.json")), 2);
      assert.equal(run("--table", join(root, "data/bad.json")), 2);
    } finally {
      console.log = log;
      process.stderr.write = err;
    }
  });
});
