import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// systems/<名>/run.sh ごとの、要件詳細の道
const systems: Record<string, string> = {
  "amate-apple": "site/requirements/data/details.json",
  "rust-idp": "site/requirements/data/details.json",
  "req-tools": "requirements/data/details.json",
};

// run-mutation の代わり: 渡された --ledger の道と、その dir の promises.json を書き出す
const fake = `
import { readFileSync, writeFileSync } from "node:fs";
const at = process.argv.indexOf("--ledger");
const dir = process.argv[at + 1];
writeFileSync(process.env.SEEN, JSON.stringify({ dir, promises: JSON.parse(readFileSync(dir + "/promises.json", "utf8")) }));
`;

test("run.sh puts the detail text only into a copy of the ledger outside the tree, passes that copy, and removes it afterwards", () => {
  for (const [name, details] of Object.entries(systems)) {
    const dir = mkdtempSync(join(tmpdir(), "run-"));
    try {
      const wt = join(dir, "wt");
      const ledger = join(wt, ".vicara", "ledger");
      mkdirSync(ledger, { recursive: true });
      mkdirSync(join(wt, details, ".."), { recursive: true });
      const cards = JSON.stringify({ _why: ["x"], "PRM-1": { detail: "RD-1", state: "active" } });
      writeFileSync(join(ledger, "promises.json"), cards);
      writeFileSync(join(ledger, "tests.json"), "{}");
      writeFileSync(join(wt, details), JSON.stringify({ RD: [{ id: "RD-1", ja: "文の原本" }] }));
      const vicara = join(dir, "vicara");
      mkdirSync(join(vicara, "packages/core/bin"), { recursive: true });
      writeFileSync(join(vicara, "packages/core/bin/run-mutation.ts"), fake);
      const seen = join(dir, "seen.json");
      execFileSync("bash", [`systems/${name}/run.sh`, wt, "--baseline"], {
        env: { ...process.env, VICARA_DIR: vicara, SEEN: seen, CARGO_TARGET_DIR: join(dir, "target") },
      });
      const got = JSON.parse(readFileSync(seen, "utf8"));
      assert.equal(got.promises["PRM-1"].text, "文の原本", name);
      assert.ok(!got.dir.startsWith(wt), name);
      assert.equal(readFileSync(join(ledger, "promises.json"), "utf8"), cards, name);
      assert.equal(readFileSync(join(ledger, "tests.json"), "utf8"), "{}", name);
      assert.equal(existsSync(got.dir), false, name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
