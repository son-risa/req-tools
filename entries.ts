// The entry points requirements/inventory.sh lists in section 1 (commands, sh scripts,
// workflow jobs) against requirements/routes.md and the outside list of rows.json.
// An entry with neither a route nor a reason is a way in that no promise can reach.

export interface OutsideEntry {
  entry: string;
  why?: string;
}

function section(inventory: string, head: string): string {
  return inventory.split(head)[1]?.split("\n## ")[0] ?? "";
}

/** The entry points of section 1, as routes.md names them: `cli <file>`, `sh <file>`, `job <workflow>#<job>`. */
export function inventoryEntries(inventory: string): string[] {
  const out: string[] = [];
  for (const m of section(inventory, "## 1. 入口: 命令").matchAll(/^- (\S+)/gm)) out.push(`cli ${m[1]}`);
  for (const m of section(inventory, "## 1. 入口: 台本").matchAll(/^- (\S+)/gm)) out.push(`sh ${m[1]}`);
  for (const m of section(inventory, "## 1. 入口: 内部のきっかけ").matchAll(/^- \.github\/workflows\/(\S+) .*\/ job: (.*)$/gm)) {
    for (const job of m[2].trim().split(/\s+/)) out.push(`job ${m[1]}#${job}`);
  }
  return out;
}

/** The route keys in the first column of routes.md. */
export function routeKeys(routesMd: string): string[] {
  return [...routesMd.matchAll(/^\| `([^`]+)`/gm)].map((m) => m[1]);
}

/** Entry points with no route and no outside reason. A route counts when it is the entry or starts with it and a space.
 * An outside row counts only when its `why` is not blank; the note after the entry, in （ or (, is not part of the entry. */
export function uncoveredEntries(inventory: string, routesMd: string, outside: OutsideEntry[]): string[] {
  const routes = routeKeys(routesMd);
  const reasons = outside.filter((o) => (o.why ?? "").trim() !== "").map((o) => o.entry.split(/[（(]/)[0].trim());
  const covered = (e: string) =>
    routes.some((r) => r === e || r.startsWith(`${e} `)) ||
    reasons.some((k) => k === e || `cli ${k}` === e || `sh ${k}` === e);
  return inventoryEntries(inventory).filter((e) => !covered(e));
}
