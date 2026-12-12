import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { main } from "../places.ts";

type Run = { code: number; out: string; err: string; rows: string };

const config = { data: { lists: ["data/rows.json"] } };

function run(rows: unknown, args: string[] = [], files: Record<string, string> = { "src/a.ts": "one\ntwo\nthree\n" }): Run {
  const dir = mkdtempSync(join(tmpdir(), "places-"));
  try {
    for (const [f, body] of Object.entries({ ...files, "data/rows.json": `${JSON.stringify(rows, null, 1)}\n`, "links.json": JSON.stringify(config) })) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), body);
    }
    let out = "";
    let err = "";
    const stdout = process.stdout.write;
    const stderr = process.stderr.write;
    process.stdout.write = ((s: string) => ((out += s), true)) as typeof stdout;
    process.stderr.write = ((s: string) => ((err += s), true)) as typeof stderr;
    let code: number;
    try {
      code = main(["--config", join(dir, "links.json"), "--root", dir, ...args]);
    } finally {
      process.stdout.write = stdout;
      process.stderr.write = stderr;
    }
    return { code, out, err, rows: readFileSync(join(dir, "data/rows.json"), "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a mark that is once in its file becomes the file:line of the field, also inside arrays", () => {
  const r = run({ ROWS: [{ id: "A-1", at_mark: { file: "src/a.ts", find: "three" }, kids: [{ e_mark: [{ file: "src/a.ts", find: "two" }] }] }] });
  assert.equal(r.code, 0);
  const rows = JSON.parse(r.rows).ROWS[0];
  assert.equal(rows.at, "src/a.ts:3");
  assert.deepEqual(rows.kids[0].e, ["src/a.ts:2"]);
});

test("a mark that is not exactly once in its file, or whose file is missing, ends with 1 and names the row", () => {
  for (const [mark, files, msg] of [
    [{ file: "src/a.ts", find: "o" }, undefined, /A-1\.at_mark: src\/a\.ts に "o" がちょうど 1 回でない/],
    [{ file: "src/a.ts", find: "four" }, undefined, /がちょうど 1 回でない/],
    [{ file: "src/b.ts", find: "one" }, undefined, /src\/b\.ts が無い/],
    [{ file: "src/a.ts", find: "" }, undefined, /空でない file と find/],
    [{ file: "../a.ts", find: "one" }, undefined, /\.\.\/a\.ts は木の根の外を指す/],
    [[], undefined, /目印の配列が空/],
  ] as const) {
    const r = run({ ROWS: [{ id: "A-1", at_mark: mark }] }, [], files);
    assert.equal(r.code, 1, String(mark.find));
    assert.match(r.err, msg);
  }
});

test("a lists file that is not JSON ends with 1 and names the file", () => {
  const dir = mkdtempSync(join(tmpdir(), "places-"));
  try {
    mkdirSync(join(dir, "data"));
    writeFileSync(join(dir, "data/rows.json"), "{");
    writeFileSync(join(dir, "links.json"), JSON.stringify(config));
    let err = "";
    const stderr = process.stderr.write;
    process.stderr.write = ((s: string) => ((err += s), true)) as typeof stderr;
    let code: number;
    try {
      code = main(["--config", join(dir, "links.json"), "--root", dir]);
    } finally {
      process.stderr.write = stderr;
    }
    assert.equal(code, 1);
    assert.match(err, /data\/rows\.json が JSON として読めない/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("only the lists files that differ from their marks are rewritten, and none is written when any mark fails", () => {
  const ok = { ROWS: [{ id: "A-1", at: "src/a.ts:3", at_mark: { file: "src/a.ts", find: "three" } }] };
  const stale = { ROWS: [{ id: "A-2", at: "src/a.ts:1", at_mark: { file: "src/a.ts", find: "two" } }] };
  // 目印が無い・2 回以上当たる（"t" は two と three）・木の根の外を指す
  const bads = [
    { file: "src/a.ts", find: "four" },
    { file: "src/a.ts", find: "t" },
    { file: "../a.ts", find: "one" },
  ].map((m) => ({ ROWS: [{ id: "A-3", at_mark: m }] }));
  const lists = ["data/ok.json", "data/stale.json", "data/bad.json"];
  const old = new Date(0);
  for (const bad of bads) for (const [used, code] of [[lists.slice(0, 2), 0], [lists, 1]] as const) {
    const dir = mkdtempSync(join(tmpdir(), "places-"));
    try {
      mkdirSync(join(dir, "data"));
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src/a.ts"), "one\ntwo\nthree\n");
      for (const [f, rows] of [[lists[0], ok], [lists[1], stale], [lists[2], bad]] as const) {
        writeFileSync(join(dir, f), `${JSON.stringify(rows, null, 1)}\n`);
        utimesSync(join(dir, f), old, old);
      }
      writeFileSync(join(dir, "links.json"), JSON.stringify({ data: { lists: used } }));
      const stdout = process.stdout.write;
      const stderr = process.stderr.write;
      process.stdout.write = (() => true) as typeof stdout;
      process.stderr.write = (() => true) as typeof stderr;
      let got: number;
      try {
        got = main(["--config", join(dir, "links.json"), "--root", dir]);
      } finally {
        process.stdout.write = stdout;
        process.stderr.write = stderr;
      }
      assert.equal(got, code);
      assert.equal(statSync(join(dir, lists[0])).mtimeMs, 0, `${lists[0]} は合うので書かない`);
      const staleAt = JSON.parse(readFileSync(join(dir, lists[1]), "utf8")).ROWS[0].at;
      assert.equal(staleAt, code === 0 ? "src/a.ts:2" : "src/a.ts:1");
      if (code === 1) assert.equal(statSync(join(dir, lists[1])).mtimeMs, 0, `目印が外れたら（${bad.ROWS[0].at_mark.find}）、合わない file も書かない`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("--check writes nothing, ends with 1 when a place differs from its mark and with 0 when all agree", () => {
  const stale = { ROWS: [{ id: "A-1", at: "src/a.ts:1", at_mark: { file: "src/a.ts", find: "three" } }] };
  const r = run(stale, ["--check"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /data\/rows\.json の在処か書き方/);
  assert.equal(r.rows, `${JSON.stringify(stale, null, 1)}\n`);
  const ok = run({ ROWS: [{ id: "A-1", at: "src/a.ts:3", at_mark: { file: "src/a.ts", find: "three" } }] }, ["--check"]);
  assert.equal(ok.code, 0);
});

test("missing arguments or a config without data.lists end with 2", () => {
  assert.equal(main([]), 2);
  const dir = mkdtempSync(join(tmpdir(), "places-"));
  try {
    writeFileSync(join(dir, "links.json"), JSON.stringify({ data: { lists: [] } }));
    assert.equal(main(["--config", join(dir, "links.json"), "--root", dir]), 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
