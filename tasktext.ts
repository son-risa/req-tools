// Checks the text of a task before it is handed to many readers (a cheaper model, usually), against a table of rules learned
// from earlier runs. Each rule says what the text must say, or must not say, as a regular expression, why, and where it was
// learned. A rule missed in the text costs once per reader, so the tool is run before the readers start. It reads the text and
// the table only; it judges neither the task nor the answers.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { isMain } from "./main.ts";

export type Rule = { line: number; id: string; rule: "must" | "must_not"; pattern: RegExp; why: string; from: string };
export type Result = { id: string; rule: "must" | "must_not"; ok: boolean; why: string; from: string; at: number[] };
export class TableError extends Error {}

/**
 * Reads a rule table: tab-separated, one rule a line, five cells: id, must or must_not, pattern, why, from. Empty lines and lines
 * starting with # are skipped. A pattern is a JavaScript regular expression matched without case, line by line.
 */
export function parseRules(text: string): Rule[] {
  const rules: Rule[] = [];
  const seen = new Set<string>();
  text.split("\n").forEach((raw, i) => {
    const line = i + 1;
    const l = raw.replace(/\r$/, "");
    if (l.trim() === "" || l.startsWith("#")) return;
    const cells = l.split("\t").map((c) => c.trim());
    if (cells.length !== 5) throw new TableError(`line ${line}: ${cells.length} cells, expected 5`);
    const [id, rule, source, why, from] = cells;
    if (id === "" || source === "" || why === "") throw new TableError(`line ${line}: empty id, pattern or why`);
    if (rule !== "must" && rule !== "must_not") throw new TableError(`line ${line}: rule "${rule}" is not must or must_not`);
    if (seen.has(id)) throw new TableError(`line ${line}: id ${id} given twice`);
    seen.add(id);
    let pattern: RegExp;
    try {
      pattern = new RegExp(source, "iu");
    } catch (e) {
      throw new TableError(`line ${line}: bad pattern (${(e as Error).message})`);
    }
    rules.push({ line, id, rule, pattern, why, from });
  });
  return rules;
}

/** Applies each rule to the task text: the lines where its pattern matches, and whether the rule holds. */
export function check(task: string, rules: Rule[]): Result[] {
  const lines = task.split("\n");
  return rules.map((r) => {
    const at = lines.flatMap((l, i) => (r.pattern.test(l) ? [i + 1] : []));
    const ok = r.rule === "must" ? at.length > 0 : at.length === 0;
    return { id: r.id, rule: r.rule, ok, why: r.why, from: r.from, at };
  });
}

export function report(results: Result[]): string {
  const bad = results.filter((r) => !r.ok);
  const out = [`rules ${results.length}, broken ${bad.length}`];
  for (const r of bad) {
    out.push(r.rule === "must" ? `missing ${r.id}: ${r.why} (from ${r.from})` : `forbidden ${r.id} at line ${r.at.join(", ")}: ${r.why} (from ${r.from})`);
  }
  return out.join("\n");
}

export function main(argv: string[]): number {
  const usage = "usage: node tasktext.ts --task <task.md> --rules <rules.tsv> [--json]";
  let values: { task?: string; rules?: string; json?: boolean };
  try {
    ({ values } = parseArgs({ args: argv, options: { task: { type: "string" }, rules: { type: "string" }, json: { type: "boolean" } } }));
  } catch (e) {
    console.error(`${(e as Error).message}\n${usage}`);
    return 2;
  }
  if (!values.task || !values.rules) {
    console.error(usage);
    return 2;
  }
  let task: string;
  let table: string;
  try {
    task = readFileSync(values.task, "utf8");
    table = readFileSync(values.rules, "utf8");
  } catch (e) {
    console.error(`cannot read (${(e as Error).message})`);
    return 2;
  }
  let rules: Rule[];
  try {
    rules = parseRules(table);
  } catch (e) {
    if (e instanceof TableError) {
      console.error(`${values.rules}: ${e.message}`);
      return 2;
    }
    throw e;
  }
  const results = check(task, rules);
  console.log(values.json ? JSON.stringify(results, null, 1) : report(results));
  return results.some((r) => !r.ok) ? 1 : 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
