import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFacts, render } from "../facts.ts";
import { countLedger } from "../ledger.ts";
import type { LinksConfig } from "../types.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG = join(ROOT, "systems", "req-tools", "links.json");
const LEDGER = join(ROOT, "." + "vicara", "ledger");
const config = (): LinksConfig => JSON.parse(readFileSync(CONFIG, "utf8"));
const run = (args: string[]) => spawnSync(process.execPath, [join(ROOT, "facts.ts"), ...args], { cwd: ROOT, encoding: "utf8" });

/** A copy of this repo's ledger whose promises.json is replaced, in a folder of its own. */
const ledgerWith = (promises: unknown): string => {
  const dir = mkdtempSync(join(tmpdir(), "facts-"));
  const copy = join(dir, "ledger");
  cpSync(LEDGER, copy, { recursive: true });
  writeFileSync(join(copy, "promises.json"), JSON.stringify(promises));
  return copy;
};

test("facts count this repo's promises, tests and mutations as the ledger does, and order promises by number", () => {
  const f = buildFacts({ root: ROOT, ledger: LEDGER, config: config(), repo: "son-risa/req-tools" });
  const ledger = countLedger(LEDGER);
  const promises = Object.values(f.counts.promises).reduce((a, b) => a + b, 0);
  assert.equal(promises, ledger.promises);
  assert.equal(f.promises.length, ledger.promises);
  const tests = Object.keys(JSON.parse(readFileSync(join(LEDGER, "tests.json"), "utf8"))).filter((k) => !k.startsWith("_"));
  assert.equal(f.counts.tests, tests.length);
  assert.equal(f.counts.mutations, JSON.parse(readFileSync(join(LEDGER, "mutations.json"), "utf8")).length);
  const numbers = f.promises.map((p) => Number(p.id.replace("PRM-", "")));
  assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b));
  assert.ok(f.promises.every((p) => p.state !== "active" || (p.en !== undefined && p.ja !== undefined)), "an active promise lacks its text");
});

test("the same tree gives the same file, and the file names no commit or date", () => {
  const args = { root: ROOT, ledger: LEDGER, config: config(), repo: "son-risa/req-tools" };
  const a = render(buildFacts(args));
  assert.equal(render(buildFacts(args)), a);
  assert.deepEqual(Object.keys(JSON.parse(a)), ["format", "repo", "counts", "promises"]);
  assert.ok(a.endsWith("}\n"));
});

test("a promise takes its text from its requirement detail, or from its own en/name and ja/text, and current counts as active", () => {
  const ledger = ledgerWith({
    _note: "notes are skipped",
    "PRM-10": { state: "current", detail: "RD-1" },
    "PRM-2": { state: "active", en: "Inline English.", text: "日本語の文" },
    "PRM-3": { state: "retired", detail: "RD-999", name: "old name" },
    "PRM-4": { state: "active", name: "Named only.", ja: "ja の欄の文", text: "text の欄は ja に負ける" },
  });
  try {
    const f = buildFacts({ root: ROOT, ledger, config: config(), repo: "son-risa/req-tools" });
    const details = JSON.parse(readFileSync(join(ROOT, "requirements", "data", "details.json"), "utf8")).RD;
    const rd1 = details.find((d: { id: string }) => d.id === "RD-1");
    assert.deepEqual(f.promises, [
      { id: "PRM-2", state: "active", en: "Inline English.", ja: "日本語の文" },
      { id: "PRM-3", state: "retired", detail: "RD-999" },
      { id: "PRM-4", state: "active", en: "Named only.", ja: "ja の欄の文" },
      { id: "PRM-10", state: "active", detail: "RD-1", en: rd1.en, ja: rd1.ja },
    ]);
    assert.deepEqual(f.counts.promises, { active: 3, retired: 1 });
  } finally {
    rmSync(dirname(ledger), { recursive: true, force: true });
  }
});

test("an active promise whose requirement detail is missing stops the tool with 2 and names both", () => {
  const ledger = ledgerWith({ "PRM-1": { state: "active", detail: "RD-999" } });
  const dir = mkdtempSync(join(tmpdir(), "facts-out-"));
  try {
    const out = join(dir, "facts.json");
    const r = run(["--config", CONFIG, "--root", ROOT, "--ledger", ledger, "--repo", "son-risa/req-tools", "--out", out]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /PRM-1 points to RD-999/);
    assert.equal(existsSync(out), false);
  } finally {
    rmSync(dirname(ledger), { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an active promise whose detail has an empty from stops the tool with 2, unless the detail gives a no_row reason in en and ja", () => {
  const dir = mkdtempSync(join(tmpdir(), "facts-from-"));
  try {
    cpSync(join(ROOT, "requirements"), join(dir, "requirements"), { recursive: true });
    const file = join(dir, "requirements", "data", "details.json");
    const data = JSON.parse(readFileSync(file, "utf8"));
    const ledger = ledgerWith({ "PRM-1": { state: "active", detail: "RD-1" }, "PRM-2": { state: "retired", detail: "RD-2" } });
    const out = join(dir, "facts.json");
    const args = ["--config", CONFIG, "--root", dir, "--ledger", ledger, "--repo", "son-risa/req-tools", "--out", out];
    try {
      const rd = (id: string) => data.RD.find((d: { id: string }) => d.id === id);
      // A retired promise may keep a detail with an empty from; only the active one stops the tool.
      rd("RD-2").from = [];
      for (const empty of [[], undefined]) {
        rd("RD-1").from = empty;
        writeFileSync(file, JSON.stringify(data));
        const r = run(args);
        assert.equal(r.status, 2, `from ${JSON.stringify(empty)}`);
        assert.match(r.stderr, /empty from and no no_row reason.*PRM-1 → RD-1/);
        assert.doesNotMatch(r.stderr, /PRM-2/);
        assert.equal(existsSync(out), false);
      }
      rd("RD-1").from = [];
      for (const half of [{ en: "Only English." }, { en: "", ja: "空の en" }, "not an object"]) {
        rd("RD-1").no_row = half;
        writeFileSync(file, JSON.stringify(data));
        assert.equal(run(args).status, 2, `no_row ${JSON.stringify(half)}`);
      }
      rd("RD-1").no_row = { en: "An assurance requirement with no list row.", ja: "表の行を持たない保証の要件" };
      writeFileSync(file, JSON.stringify(data));
      const r = run(args);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(existsSync(out), true);
    } finally {
      rmSync(dirname(ledger), { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check writes nothing, ends with 0 when the file matches, and 1 when it differs or is missing", () => {
  const dir = mkdtempSync(join(tmpdir(), "facts-check-"));
  try {
    const out = join(dir, "facts.json");
    const args = ["--config", CONFIG, "--root", ROOT, "--ledger", LEDGER, "--repo", "son-risa/req-tools", "--out", out];
    const missing = run([...args, "--check"]);
    assert.equal(missing.status, 1);
    assert.equal(existsSync(out), false);
    assert.equal(run(args).status, 0);
    const written = readFileSync(out, "utf8");
    assert.equal(run([...args, "--check"]).status, 0);
    writeFileSync(out, written.replace('"format": 1', '"format": 0'));
    const differs = run([...args, "--check"]);
    assert.equal(differs.status, 1);
    assert.match(differs.stderr, /differs from the tree/);
    assert.notEqual(readFileSync(out, "utf8"), written);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing or unknown argument and a repo that is not owner/name end with 2", () => {
  const base = ["--config", CONFIG, "--root", ROOT, "--ledger", LEDGER, "--out", join(tmpdir(), "facts-never.json")];
  assert.equal(run(base).status, 2);
  assert.equal(run([...base, "--repo", "son-risa/req-tools", "--bogus"]).status, 2);
  const bad = run([...base, "--repo", "not a repo"]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /owner\/name/);
});

test("a promise whose state is not a ledger word, or whose detail is not an id, stops the tool with 2", () => {
  for (const [promise, said] of [
    [{ state: "actve", detail: "RD-1" }, /PRM-1 has state "actve"/],
    [{ detail: "RD-1" }, /PRM-1 has state undefined/],
    [{ state: "active", detail: 5 }, /PRM-1 has a detail that is not an id: 5/],
  ] as const) {
    const ledger = ledgerWith({ "PRM-1": promise });
    try {
      const r = run(["--config", CONFIG, "--root", ROOT, "--ledger", ledger, "--repo", "son-risa/req-tools", "--out", join(dirname(ledger), "facts.json")]);
      assert.equal(r.status, 2, JSON.stringify(promise));
      assert.match(r.stderr, said);
    } finally {
      rmSync(dirname(ledger), { recursive: true, force: true });
    }
  }
});

test("a ledger without tests.json or mutations.json stops the tool with 2 instead of counting 0", () => {
  for (const file of ["tests.json", "mutations.json"]) {
    const ledger = ledgerWith(JSON.parse(readFileSync(join(LEDGER, "promises.json"), "utf8")));
    try {
      rmSync(join(ledger, file));
      const r = run(["--config", CONFIG, "--root", ROOT, "--ledger", ledger, "--repo", "son-risa/req-tools", "--out", join(dirname(ledger), "facts.json")]);
      assert.equal(r.status, 2, file);
      assert.match(r.stderr, new RegExp(`no .*${file}`));
    } finally {
      rmSync(dirname(ledger), { recursive: true, force: true });
    }
  }
});

test("each list carries the items path of links.json as a key that does not change with the language", () => {
  const f = buildFacts({ root: ROOT, ledger: LEDGER, config: config(), repo: "son-risa/req-tools" });
  assert.deepEqual(f.counts.lists.map((l) => [l.key, l.name]), config().lists.map((l) => [l.items, l.name]));
});

test("an --out that cannot be read or written ends with 2, not with the 1 of a file that differs", () => {
  const dir = mkdtempSync(join(tmpdir(), "facts-dir-"));
  try {
    const args = ["--config", CONFIG, "--root", ROOT, "--ledger", LEDGER, "--repo", "son-risa/req-tools", "--out", dir];
    for (const extra of [[], ["--check"]]) {
      const r = run([...args, ...extra]);
      assert.equal(r.status, 2, extra.join(" "));
      assert.match(r.stderr, /^cannot (read|write) /);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a links.json that the tool cannot use ends with 2 and keeps the stack, instead of the 1 of a file that differs", () => {
  const dir = mkdtempSync(join(tmpdir(), "facts-config-"));
  try {
    const broken: Array<[string, (c: Record<string, unknown>) => void]> = [
      ["no promises", (c) => delete c.promises],
      ["lists not a list", (c) => (c.lists = 5)],
      ["no promises.file", (c) => delete (c.promises as Record<string, unknown>).file],
    ];
    for (const [what, breakIt] of broken) {
      const c = JSON.parse(readFileSync(CONFIG, "utf8"));
      breakIt(c);
      const file = join(dir, "links.json");
      writeFileSync(file, JSON.stringify(c));
      for (const extra of [[], ["--check"]]) {
        const r = run(["--config", file, "--root", ROOT, "--ledger", LEDGER, "--repo", "son-risa/req-tools", "--out", join(dir, "facts.json"), ...extra]);
        assert.equal(r.status, 2, `${what} ${extra.join(" ")}`);
        assert.doesNotMatch(r.stderr, /^cannot (read|write) /, what);
        assert.match(r.stderr, /\n    at /, what);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
