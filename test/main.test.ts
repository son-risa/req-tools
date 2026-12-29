import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMain } from "../main.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("isMain: the real path and a symlink to it are main; another file and no argv[1] are not", () => {
  const dir = mkdtempSync(join(tmpdir(), "main-"));
  try {
    const real = join(dir, "tool.ts");
    writeFileSync(real, "");
    const link = join(dir, "link.ts");
    symlinkSync(real, link);
    const other = join(dir, "other.ts");
    writeFileSync(other, "");
    const url = pathToFileURL(real).href;
    assert.equal(isMain(url, real), true);
    assert.equal(isMain(url, link), true);
    assert.equal(isMain(url, other), false);
    assert.equal(isMain(url, undefined), false);
    assert.equal(isMain(url, ""), false);
    assert.equal(isMain(url, join(dir, "missing.ts")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a tool started through a symlink does its work, as when started by its own path", () => {
  const dir = mkdtempSync(join(tmpdir(), "main-run-"));
  try {
    const link = join(dir, "ledger.ts");
    symlinkSync(join(ROOT, "ledger.ts"), link);
    const args = ["--ledger", join(ROOT, ".vicara", "ledger")];
    const direct = execFileSync(process.execPath, [join(ROOT, "ledger.ts"), ...args], { encoding: "utf8" });
    const through = execFileSync(process.execPath, [link, ...args], { encoding: "utf8" });
    assert.ok(direct.trim().length > 0, "ledger.ts printed nothing when started directly");
    assert.equal(through, direct);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const TOOLS = [
  "build.ts", "bundle.ts", "drift.ts", "facts.ts", "ledger.ts", "links.ts", "pages.ts", "placement-check.ts", "placement-table.ts", "places.ts",
  "qa/generate.ts", "qa/questions-check.ts", "rules/build.ts", "source-check.ts", "tablefit.ts", "tasktext.ts", "verdicts.ts",
];

test("every tool started through a symlink answers an unknown flag instead of ending with 0 in silence", () => {
  const dir = mkdtempSync(join(tmpdir(), "main-all-"));
  try {
    const silent: string[] = [];
    for (const t of TOOLS) {
      const link = join(dir, t.replace("/", "-"));
      symlinkSync(join(ROOT, t), link);
      const r = spawnSync(process.execPath, [link, "--no-such-flag-for-main-test"], { cwd: ROOT, encoding: "utf8" });
      if (r.status === 0 || (r.stdout + r.stderr).trim() === "") silent.push(`${t} (rc ${r.status})`);
    }
    assert.deepEqual(silent, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const sourceFiles = (): string[] => {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".ts") && !p.startsWith(join(ROOT, "test"))) out.push(relative(ROOT, p));
    }
  };
  walk(ROOT);
  return out;
};

test("the tools checked through a symlink are exactly the files that ask isMain whether they are run", () => {
  const using = sourceFiles()
    .filter((f) => /isMain\(\s*import\.meta\.url\s*\)/.test(readFileSync(join(ROOT, f), "utf8")))
    .sort();
  assert.deepEqual(using, [...TOOLS].sort());
});

test("no tool decides it is main by comparing import.meta.url with argv[1] as typed", () => {
  const found: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".ts") && !p.includes(`${join(ROOT, "test")}`)) {
        if (/import\.meta\.url\s*===\s*pathToFileURL\(\s*process\.argv\[1\]/.test(readFileSync(p, "utf8"))) found.push(relative(ROOT, p));
      }
    }
  };
  walk(ROOT);
  assert.deepEqual(found, []);
});

test("the inventory runs to its end and lists every tool that asks isMain as a command", () => {
  const r = spawnSync("bash", [join(ROOT, "requirements", "inventory.sh")], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const section = r.stdout.split("## 1. 入口: 命令")[1]?.split("\n## ")[0] ?? "";
  const listed = [...section.matchAll(/^- (\S+)/gm)].map((m) => m[1]);
  assert.deepEqual(TOOLS.filter((t) => !listed.includes(t)), []);
  assert.ok(!listed.includes("main.ts"), "main.ts is the shared check, not a command");
});
