import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { codeSpan } from "../pages.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = (args: string[]) => spawnSync(process.execPath, [join(ROOT, "pages.ts"), ...args], { cwd: ROOT, encoding: "utf8" });

/** A git tree in a folder of its own; commit() writes files and commits them with a fixed author and growing dates. */
const tree = () => {
  const dir = mkdtempSync(join(tmpdir(), "pages-"));
  let n = 0;
  const git = (...args: string[]) => {
    const date = `2026-01-01T00:00:${String(n).padStart(2, "0")}Z`;
    const r = spawnSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid", GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init", "-q", "-b", "main");
  const commit = (subject: string, files: Record<string, string>): string => {
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), text);
    }
    git("add", "-A");
    n++;
    git("commit", "-q", "-m", subject);
    return git("rev-parse", "--short", "HEAD");
  };
  return { dir, commit, done: () => rmSync(dir, { recursive: true, force: true }) };
};

const map = (pages: Record<string, unknown>, extra: Record<string, unknown> = {}) => JSON.stringify({ pages, ...extra });

test("each page counts the commits to its sources after its last change, and the first line counts the pages that have any", () => {
  const t = tree();
  try {
    t.commit("start", { "src/a.rs": "1", "src/b.rs": "1", "site/en/a.md": "a", "site/ja/a.md": "a", "site/en/b.md": "b", "site/ja/b.md": "b", "site/en/rules.md": "r", "site/ja/rules.md": "r" });
    t.commit("map", { "site/doc-sources.json": map({ a: { sources: ["src/a.rs"], reviewed: null }, b: { sources: ["src/b.rs"], reviewed: null }, rules: { sources: [], reason: "made from the lists" } }) });
    t.commit("change a once", { "src/a.rs": "2" });
    t.commit("change a twice", { "src/a.rs": "3" });
    t.commit("change b", { "src/b.rs": "2" });
    t.commit("rewrite page b", { "site/en/b.md": "b2", "site/ja/b.md": "b2" });
    const r = run(["--root", t.dir, "--label", "sys"]);
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.split("\n");
    assert.equal(lines[0], "<!-- pages: 1 -->");
    assert.match(r.stdout, /^\| a \| 頁 \w+ 2026-01-01 \| 2 \|$/m);
    assert.match(r.stdout, /^\| b \| 頁 \w+ 2026-01-01 \| 0 \|$/m);
    assert.match(r.stdout, /^\| rules \| 頁 \w+ 2026-01-01 \| 対象外 \|$/m);
    assert.match(r.stdout, /## a（基準 頁 \w+ 2026-01-01）\n\n- `\w+` 2026-01-01 `change a twice`\n- `\w+` 2026-01-01 `change a once`/);
    assert.doesNotMatch(r.stdout, /## b/);
  } finally {
    t.done();
  }
});

test("the base is the older of the page's language files, and a reviewed commit the base does not contain moves it forward", () => {
  const t = tree();
  try {
    t.commit("start", { "src/a.rs": "1", "site/en/a.md": "a", "site/ja/a.md": "a" });
    t.commit("change a before the English page", { "src/a.rs": "2" });
    t.commit("English page only", { "site/en/a.md": "a2" });
    const reviewedAt = t.commit("change a after", { "src/a.rs": "3" });
    t.commit("change a last", { "src/a.rs": "4" });
    t.commit("map", { "site/doc-sources.json": map({ a: { sources: ["src/a.rs"], reviewed: null } }) });
    const before = run(["--root", t.dir]);
    assert.equal(before.status, 0, before.stderr);
    // The Japanese page is older, so the change before the English page still counts.
    assert.match(before.stdout, /^\| a \| 頁 \w+ 2026-01-01 \| 3 \|$/m);
    t.commit("review", { "site/doc-sources.json": map({ a: { sources: ["src/a.rs"], reviewed: reviewedAt } }) });
    const after = run(["--root", t.dir]);
    assert.equal(after.status, 0, after.stderr);
    assert.match(after.stdout, new RegExp(`^\\| a \\| reviewed ${reviewedAt} 2026-01-01 \\| 1 \\|$`, "m"));
    assert.match(after.stdout, /- `\w+` 2026-01-01 `change a last`\n/);
    assert.doesNotMatch(after.stdout, /change a after|before the English page/);
  } finally {
    t.done();
  }
});

test("a wrong map ends with 1 and names every problem: pages missing on either side, a missing path, no reason, a reviewed that is not a commit", () => {
  const t = tree();
  try {
    t.commit("start", { "src/a.rs": "1", "site/en/a.md": "a", "site/ja/a.md": "a", "site/en/extra.md": "x" });
    t.commit("map", {
      "site/doc-sources.json": map({
        a: { sources: ["src/a.rs", "src/gone.rs"], reviewed: "0000000000000000000000000000000000000000" },
        ghost: { sources: [] },
      }),
    });
    const r = run(["--root", t.dir]);
    assert.equal(r.status, 1);
    for (const said of [
      /- extra: site\/doc-sources.json にない/,
      /- ghost: site\/en にも site\/ja にも頁がない/,
      /- a: 道 src\/gone.rs が実在しない/,
      /- ghost: sources が空なのに reason がない/,
      /- a: reviewed "0{40}" が commit として引けない/,
    ])
      assert.match(r.stdout, said);
  } finally {
    t.done();
  }
});

test("dirs in the map name the folders of each language, and --sources names the map", () => {
  const t = tree();
  try {
    t.commit("start", { "src/a.rs": "1", "docs/en/a.md": "a", "docs/fr/a.md": "a" });
    t.commit("map", { "docs/map.json": map({ a: { sources: ["src/a.rs"] } }, { dirs: { en: "docs/en", fr: "docs/fr" } }) });
    t.commit("change a", { "src/a.rs": "2" });
    const r = run(["--root", t.dir, "--sources", "docs/map.json", "--out", join(t.dir, "out.md")]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "");
    assert.equal(run(["--root", t.dir]).status, 1, "the default map is site/doc-sources.json");
  } finally {
    t.done();
  }
});

test("a missing or unknown argument, and a root that is not a git tree, end with 2", () => {
  const dir = mkdtempSync(join(tmpdir(), "pages-nogit-"));
  try {
    assert.equal(run([]).status, 2);
    assert.equal(run(["--root", ROOT, "--bogus"]).status, 2);
    const r = run(["--root", dir]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /is not a git tree/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a shallow clone ends with 2 and asks for the whole history, instead of counting from its shallow end", () => {
  const t = tree();
  const shallow = mkdtempSync(join(tmpdir(), "pages-shallow-"));
  try {
    t.commit("start", { "src/a.rs": "1", "site/en/a.md": "a", "site/ja/a.md": "a" });
    t.commit("map", { "site/doc-sources.json": map({ a: { sources: ["src/a.rs"] } }) });
    t.commit("change a", { "src/a.rs": "2" });
    assert.equal(run(["--root", t.dir]).stdout.split("\n")[0], "<!-- pages: 1 -->");
    const c = spawnSync("git", ["clone", "-q", "--depth", "1", `file://${t.dir}`, join(shallow, "c")], { encoding: "utf8" });
    assert.equal(c.status, 0, c.stderr);
    const r = run(["--root", join(shallow, "c")]);
    assert.equal(r.status, 2);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /shallow clone: fetch its whole history/);
  } finally {
    t.done();
    rmSync(shallow, { recursive: true, force: true });
  }
});

test("a reviewed that names HEAD or a branch instead of a commit's sha is a wrong map", () => {
  const t = tree();
  try {
    t.commit("start", { "src/a.rs": "1", "site/en/a.md": "a", "site/ja/a.md": "a", "site/en/b.md": "b", "site/ja/b.md": "b" });
    t.commit("map", { "site/doc-sources.json": map({ a: { sources: ["src/a.rs"], reviewed: "HEAD" }, b: { sources: ["src/a.rs"], reviewed: "main" } }) });
    const r = run(["--root", t.dir]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /- a: reviewed "HEAD" が commit として引けない/);
    assert.match(r.stdout, /- b: reviewed "main" が commit として引けない/);
  } finally {
    t.done();
  }
});

test("a failure that is not a problem of the map ends with 2 and keeps the stack, instead of the 1 of a wrong map", () => {
  const t = tree();
  try {
    t.commit("start", { "src/a.rs": "1", "site/en/a.md": "a", "site/ja/a.md": "a" });
    t.commit("map", { "site/doc-sources.json": map({ a: { sources: [".."] } }) });
    const r = run(["--root", t.dir]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /\n\s+at /);
  } finally {
    t.done();
  }
});

test("an --out that cannot be written ends with 2 and keeps the stack, instead of the 1 of a wrong map", () => {
  const t = tree();
  try {
    t.commit("start", { "src/a.rs": "1", "site/en/a.md": "a", "site/ja/a.md": "a" });
    t.commit("map", { "site/doc-sources.json": map({ a: { sources: ["src/a.rs"] } }) });
    for (const out of [join(t.dir, "site"), join(t.dir, "no-such-folder", "out.md")]) {
      const r = run(["--root", t.dir, "--out", out]);
      assert.equal(r.status, 2, out);
      assert.match(r.stderr, /\n\s+at /);
    }
  } finally {
    t.done();
  }
});

test("each commit subject is a code span, so #12 and @name in it neither link nor notify in the issue", () => {
  const t = tree();
  try {
    t.commit("start", { "src/a.rs": "1", "site/en/a.md": "a", "site/ja/a.md": "a" });
    t.commit("map", { "site/doc-sources.json": map({ a: { sources: ["src/a.rs"] } }) });
    t.commit("Merge pull request #12 from @someone/x", { "src/a.rs": "2" });
    const r = run(["--root", t.dir]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^- `[0-9a-f]+` \d{4}-\d{2}-\d{2} `Merge pull request #12 from @someone\/x`$/m);
    assert.equal(codeSpan("a `b` c"), "``a `b` c``");
    assert.equal(codeSpan("`x"), "`` `x ``");
  } finally {
    t.done();
  }
});
