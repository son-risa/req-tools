import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// systems/<名>/run.sh ごとの、要件詳細の道（在っても写しに文を入れない）
const systems: Record<string, string> = {
  "amate-apple": "site/requirements/data/details.json",
  "rust-idp": "site/requirements/data/details.json",
  "req-tools": "requirements/data/details.json",
};

// run-mutation の代わり: 渡された --ledger の道を書き出す
const fake = `
import { writeFileSync } from "node:fs";
const at = process.argv.indexOf("--ledger");
writeFileSync(process.env.SEEN, JSON.stringify({ dir: process.argv[at + 1] }));
`;

test("run.sh passes the tracked ledger itself to run-mutation and does not write it", () => {
  for (const [name, details] of Object.entries(systems)) {
    const dir = mkdtempSync(join(tmpdir(), "run-"));
    try {
      const wt = join(dir, "wt");
      const ledger = join(wt, ".vicara", "ledger");
      mkdirSync(ledger, { recursive: true });
      const cards = JSON.stringify({ _why: ["x"], "PRM-1": { detail: "RD-1", state: "active" } });
      writeFileSync(join(ledger, "promises.json"), cards);
      writeFileSync(join(ledger, "tests.json"), "{}");
      mkdirSync(join(wt, details, ".."), { recursive: true });
      writeFileSync(join(wt, details), JSON.stringify({ RD: [{ id: "RD-1", ja: "文の原本" }] }));
      const vicara = join(dir, "vicara");
      mkdirSync(join(vicara, "packages/core/bin"), { recursive: true });
      writeFileSync(join(vicara, "packages/core/bin/run-mutation.ts"), fake);
      const seen = join(dir, "seen.json");
      execFileSync("bash", [`systems/${name}/run.sh`, wt, "--baseline"], {
        env: { ...process.env, VICARA_DIR: vicara, SEEN: seen, CARGO_TARGET_DIR: join(dir, "target") },
      });
      assert.equal(JSON.parse(readFileSync(seen, "utf8")).dir, ".vicara/ledger", name);
      assert.equal(readFileSync(join(ledger, "promises.json"), "utf8"), cards, name);
      assert.equal(readFileSync(join(ledger, "tests.json"), "utf8"), "{}", name);
      assert.deepEqual(readdirSync(ledger).sort(), ["promises.json", "tests.json"], name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
