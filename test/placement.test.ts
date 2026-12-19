import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { END, splice, START, table, type Placement } from "../placement-table.ts";
import { checkAll, type Get } from "../placement-check.ts";
import { checkOne, mayWrite, sourceHash } from "../source-check.ts";

const row = (over = {}) => ({
  what: { en: "W", ja: "物" },
  where: { en: "R", ja: "所" },
  public: { en: "Public", ja: "公開" },
  ...over,
});

test("table writes a header and one line per row, per language", () => {
  const p: Placement = { rows: [row(), row({ what: { en: "W2", ja: "物2" } })] };
  assert.equal(table(p, "en"), "| What | Where | Public |\n|---|---|---|\n| W | R | Public |\n| W2 | R | Public |");
  assert.match(table(p, "ja"), /^\| 置くもの \| 置き場 \| 公開 \|/);
});

test("table refuses a missing text and a cell with a pipe", () => {
  assert.throws(() => table({ rows: [row({ where: { en: "", ja: "所" } })] }, "en"), /where\.en/);
  assert.throws(() => table({ rows: [row({ what: { en: "a|b", ja: "x" } })] }, "en"), /\|/);
  assert.throws(() => table({ rows: [] }, "en"), /no rows/);
});

test("splice replaces only between the markers, and needs exactly one pair", () => {
  const doc = `a\n${START}\nold\n${END}\nb`;
  assert.equal(splice(doc, "new", "d"), `a\n${START}\nnew\n${END}\nb`);
  assert.throws(() => splice("a", "x", "d"), /exactly one/);
  assert.throws(() => splice(`${doc}\n${START}\n${END}`, "x", "d"), /exactly one/);
});

test("the documents in this repo match placement.json", () => {
  const p = JSON.parse(readFileSync("placement.json", "utf8")) as Placement;
  for (const [f, lang] of [["placement.md", "en"], ["placement_ja.md", "ja"]] as const) {
    const doc = readFileSync(f, "utf8");
    assert.equal(splice(doc, table(p, lang), f), doc, f);
  }
});

function fake(repos: Record<string, boolean | null>, paths: string[], status: Record<string, number> = {}): Get {
  return async (path) => {
    const m = /^\/repos\/([^/]+\/[^/]+)(?:\/contents\/([^?]+))?/.exec(path)!;
    const key = m[2] ? `${m[1]}:${decodeURIComponent(m[2])}` : m[1];
    if (status[key] !== undefined) return { status: status[key], body: null };
    const priv = repos[m[1]];
    if (priv === undefined || priv === null) return { status: 404, body: null };
    if (!m[2]) return { status: 200, body: { private: priv } };
    return paths.includes(`${m[1]}:${decodeURIComponent(m[2])}`) ? { status: 200, body: {} } : { status: 404, body: null };
  };
}

test("checkAll: visibility and paths hold", async () => {
  const p: Placement = { rows: [row({ checks: [{ repo: "o/pub", visibility: "public", paths: ["a/b.ts"] }, { repo: "o/sec", visibility: "private", paths: ["x"] }] })] };
  const r = await checkAll(p, fake({ "o/pub": false, "o/sec": null }, ["o/pub:a/b.ts"]));
  assert.deepEqual(r.problems, []);
  assert.equal(r.notes.length, 1);
});

test("checkAll: a repo said private that is public, a missing path, a public repo not found", async () => {
  const p: Placement = {
    rows: [
      row({ checks: [{ repo: "o/v", visibility: "private" }] }),
      row({ checks: [{ repo: "o/pub", visibility: "public", paths: ["gone.ts"] }] }),
      row({ checks: [{ repo: "o/none", visibility: "public" }] }),
    ],
  };
  const r = await checkAll(p, fake({ "o/v": false, "o/pub": false }, []));
  assert.equal(r.problems.length, 3);
  assert.match(r.problems[0], /said private, but GitHub says public/);
  assert.match(r.problems[1], /gone\.ts is not on main/);
  assert.match(r.problems[2], /said public, but not found/);
});

test("checkAll: a private repo the token can see is checked for its paths", async () => {
  const p: Placement = { rows: [row({ checks: [{ repo: "o/sec", visibility: "private", paths: ["x", "y"] }] })] };
  const r = await checkAll(p, fake({ "o/sec": true }, ["o/sec:x"]));
  assert.deepEqual(r.problems.map((s) => s.replace(/^.*: /, "")), ["y is not on main"]);
});

test("source-check: hash rule, stale and wrong lines", () => {
  const src = "# T\r\n\nbody\n\n";
  const h = sourceHash(src);
  assert.equal(h, sourceHash("# T\n\nbody"));
  const read = (n: string) => (n === "X.md" ? src : null);
  assert.equal(checkOne("X_ja.md", `<!-- source: X.md@${h} -->\n# 訳`, read), null);
  const stale = checkOne("X_ja.md", "<!-- source: X.md@000000000000 -->\n", read);
  assert.ok(stale, "a stale hash must be reported");
  assert.match(stale.problem, /X\.md changed/);
  assert.match(checkOne("X_ja.md", "# 訳\n", read)!.problem, /first line/);
  const other = checkOne("X_ja.md", `<!-- source: Y.md@${h} -->\n`, read);
  assert.ok(other, "a line naming another file must be reported");
  assert.match(other.problem, /expected X\.md/);
  assert.match(checkOne("Z_ja.md", "x", read)!.problem, /not next to it/);
  assert.equal(checkOne("X_ja.md", "<!-- source: X.md@000000000000 -->\n", read)!.fix, `<!-- source: X.md@${h} -->`);
});

test("checkAll: a private repo the token cannot see gives exactly one note, with or without paths", async () => {
  for (const paths of [undefined, ["x", "y"]]) {
    const p: Placement = { rows: [row({ checks: [{ repo: "o/sec", visibility: "private", ...(paths ? { paths } : {}) }] })] };
    const r = await checkAll(p, fake({}, []));
    assert.deepEqual(r.problems, []);
    assert.equal(r.notes.length, 1);
    assert.match(r.notes[0], /said private; not visible to this token/);
  }
});

test("checkAll: other answers from GitHub, a bad repo name and a bad visibility are problems", async () => {
  const p: Placement = {
    rows: [
      row({ checks: [{ repo: "o/limited", visibility: "public" }] }),
      row({ checks: [{ repo: "o/pub", visibility: "public", paths: ["a.ts"] }] }),
      row({ checks: [{ repo: "bad name", visibility: "public" }] }),
      row({ checks: [{ repo: "o/pub", visibility: "Public" as "public" }] }),
    ],
  };
  const r = await checkAll(p, fake({ "o/pub": false }, [], { "o/limited": 403, "o/pub:a.ts": 500 }));
  assert.equal(r.problems.length, 4);
  assert.match(r.problems[0], /GitHub answered 403 \(rate limit\?/);
  assert.match(r.problems[1], /a\.ts: GitHub answered 500/);
  assert.match(r.problems[2], /not owner\/name/);
  assert.match(r.problems[3], /public or private/);
});

test("source-check --write: only when the translation changed since HEAD, the file is new, or --force", () => {
  const head = "<!-- source: X.md@000000000000 -->\n# 訳\n本文\n";
  assert.equal(mayWrite(head, head, false), false);
  assert.equal(mayWrite("<!-- source: X.md@111111111111 -->\r\n# 訳\r\n本文\r\n", head, false), false);
  assert.equal(mayWrite(head.replace("本文", "直した本文"), head, false), true);
  assert.equal(mayWrite(head, null, false), true);
  assert.equal(mayWrite(head, head, true), true);
});

test("checkAll: --self-repo checks that repo's paths on its own ref, and others on the main ref", async () => {
  const p: Placement = { rows: [row({ checks: [{ repo: "o/self", visibility: "public", paths: ["new.ts"] }, { repo: "o/other", visibility: "public", paths: ["x.ts"] }] })] };
  const asked: string[] = [];
  const get: Get = async (path) => {
    asked.push(path);
    if (!path.includes("/contents/")) return { status: 200, body: { private: false } };
    const ok = path === "/repos/o/self/contents/new.ts?ref=abc123" || path === "/repos/o/other/contents/x.ts?ref=main";
    return ok ? { status: 200, body: {} } : { status: 404, body: null };
  };
  const r = await checkAll(p, get, "main", { repo: "o/self", ref: "abc123" });
  assert.deepEqual(r.problems, []);
  assert.ok(asked.includes("/repos/o/self/contents/new.ts?ref=abc123"));
  assert.ok(asked.includes("/repos/o/other/contents/x.ts?ref=main"));
  const without = await checkAll(p, get, "main");
  assert.deepEqual(without.problems.map((x) => x.replace(/^.*: /, "")), ["new.ts is not on main"]);
});
