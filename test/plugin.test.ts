import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (name: string) => JSON.parse(readFileSync(join(ROOT, ".claude-plugin", name), "utf8"));

test("the marketplace lists one plugin, req-tools, whose source is the whole repo, and no file pins a version", () => {
  const plugin = read("plugin.json");
  const market = read("marketplace.json");
  assert.equal(plugin.name, "req-tools");
  assert.deepEqual(market.plugins.map((p: { name: string; source: string }) => [p.name, p.source]), [["req-tools", "./"]]);
  for (const [where, o] of [["plugin.json", plugin], ["marketplace.json", market], ["the marketplace's entry", market.plugins[0]]] as const) {
    assert.ok(!("version" in o), `${where} has a version, so a change on main reaches nobody until it is raised`);
  }
});
