import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inventoryEntries, uncoveredEntries } from "../entries.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const INVENTORY = [
  "## 0. 前置き",
  "- not-an-entry.ts --x",
  "## 1. 入口: 命令（直に走らせる .ts）とその引数",
  "- drift.ts --config --pr ",
  "- qa/generate.ts --check ",
  "- tools/extra.ts ",
  "## 1. 入口: 台本（sh）",
  "- systems/a/run.sh",
  "- systems/b/intake.sh",
  "## 1. 入口: 内部のきっかけ（workflow の job と起こり方）",
  "- .github/workflows/test.yml 起こり: pull_request push / job: test ",
  "- .github/workflows/pages.yml 起こり: push / job: check deploy ",
  "## 2. 設定の読み口",
  "- later.ts --y",
].join("\n");

test("the entries are the commands, scripts and jobs of section 1, and nothing from other sections", () => {
  assert.deepEqual(inventoryEntries(INVENTORY), [
    "cli drift.ts", "cli qa/generate.ts", "cli tools/extra.ts",
    "sh systems/a/run.sh", "sh systems/b/intake.sh",
    "job test.yml#test", "job pages.yml#check", "job pages.yml#deploy",
  ]);
});

test("an entry with neither a route nor an outside reason is named, one of each kind", () => {
  const routes = [
    "| Entry point |", "|---|",
    "| `cli drift.ts --pr` |", "| `cli qa/generate.ts` |",
    "| `sh systems/a/run.sh` |", "| `job test.yml#test drift.ts --pr` |",
    "| `job pages.yml#checker x.ts` |",
  ].join("\n");
  const outside = [{ entry: "systems/b/intake.sh", why: "取り込みだけ" }, { entry: "job pages.yml#deploy (公開)", why: "公開だけ" }];
  assert.deepEqual(uncoveredEntries(INVENTORY, routes, outside), ["cli tools/extra.ts", "job pages.yml#check"]);
  assert.deepEqual(uncoveredEntries(INVENTORY, routes + "\n| `cli tools/extra.ts` |\n| `job pages.yml#check a.ts` |", outside), []);
  assert.deepEqual(uncoveredEntries(INVENTORY, routes, [...outside, { entry: "tools/extra.ts", why: "試し" }, { entry: "job pages.yml#check（読む）", why: "読むだけ" }]), []);
  assert.deepEqual(uncoveredEntries(INVENTORY, routes, [{ entry: "systems/b/intake.sh", why: " " }, { entry: "job pages.yml#deploy（公開）" }]),
    ["cli tools/extra.ts", "sh systems/b/intake.sh", "job pages.yml#check", "job pages.yml#deploy"]);
  assert.deepEqual(uncoveredEntries(INVENTORY, routes, []), ["cli tools/extra.ts", "sh systems/b/intake.sh", "job pages.yml#check", "job pages.yml#deploy"]);
});

test("every entry point of this repo's inventory has a route in routes.md or a reason in the outside list", () => {
  const r = spawnSync("bash", [join(ROOT, "requirements", "inventory.sh")], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const entries = inventoryEntries(r.stdout);
  assert.ok(entries.some((e) => e.startsWith("cli ")) && entries.some((e) => e.startsWith("sh ")) && entries.some((e) => e.startsWith("job ")), entries.join(", "));
  const workflows = readdirSync(join(ROOT, ".github", "workflows")).filter((f) => f.endsWith(".yml")).sort();
  assert.deepEqual([...new Set(entries.filter((e) => e.startsWith("job ")).map((e) => e.slice(4).split("#")[0]))].sort(), workflows);
  assert.deepEqual(entries.filter((e) => e.startsWith("job systems.yml#")), ["job systems.yml#rust-idp", "job systems.yml#amate-apple", "job systems.yml#req-tools"]);
  assert.ok(entries.includes("sh systems/req-tools/run.sh") && entries.includes("cli drift.ts"), entries.join(", "));
  const routes = readFileSync(join(ROOT, "requirements", "routes.md"), "utf8");
  const outside = JSON.parse(readFileSync(join(ROOT, "requirements", "data", "rows.json"), "utf8")).outside;
  assert.deepEqual(uncoveredEntries(r.stdout, routes, outside), []);
});
