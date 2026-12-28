import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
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

test("every skill is named after its folder and says when to use it, and each file and section it points to in the plugin is there", () => {
  const names = readdirSync(join(ROOT, "skills"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.ok(names.includes("requirements-manners"));
  for (const name of names) {
    const text = readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8");
    const head = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
    assert.match(head, new RegExp(`^name: ${name}$`, "m"));
    assert.match(head, /^description: *(?:[>|]-?\n +\S|"[^"]|'[^']|[^\s"'>|])/m, `${name} has no description`);
    let sections = 0;
    for (const m of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]*\w)`?((?:(?:[,:]| or)? section "[^"\n]+")*)/g)) {
      assert.ok(existsSync(join(ROOT, m[1])), `${name} points to ${m[1]}, which is not in the plugin`);
      for (const s of m[2].matchAll(/section "([^"]+)"/g)) {
        sections++;
        assert.ok(readFileSync(join(ROOT, m[1]), "utf8").split("\n").some((l) => /^#+ /.test(l) && l.replace(/^#+ /, "") === s[1]), `${m[1]} has no section "${s[1]}", named by ${name}`);
      }
    }
    assert.equal(sections, text.match(/section "/g)?.length ?? 0, `${name} names a section without the file it is in, as \${CLAUDE_PLUGIN_ROOT}/<file>`);
  }
});
