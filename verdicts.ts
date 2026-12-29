// Checks an answer sheet that a reader (a cheaper model, usually) filled in for ledger promises, before any answer goes into the ledger.
// A sheet is tab-separated, one row per promise and question: the promise id, the question, the answer, then the columns named by
// --columns. The tool finds rows that cannot be taken (an unknown or retired promise, a second answer to one question, a value
// outside --allow, a wrong number of cells), counts the answers, lists the rows the reader was not sure of, and picks a sample for a
// second reader that is the same on every run. It writes nothing to the ledger and judges no answer.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { isMain } from "./main.ts";
import { ReadError } from "./ledger.ts";
import { isActive, pairs } from "./bundle.ts";

type Json = Record<string, unknown>;

/** Columns of a sheet when --columns is not given: the shape of the first sheets read for amate. */
export const COLUMNS = ["id", "question", "answer", "target", "why", "confidence", "tag"] as const;

export type Row = { line: number; id: string; question: string; answer: string; cells: Record<string, string> };
export type Problem = { line: number; id: string; what: string };
export type Tally = {
  rows: number;
  problems: Problem[];
  /** Answers per question, most common first within a question. */
  answers: Record<string, Record<string, number>>;
  /** Rows whose --low column holds the --low value, in sheet order. */
  low: { line: number; id: string; question: string }[];
  /** Rows picked for a second reader: the first ceil(share × rows) by sha256 of "id<TAB>question". */
  sample: { line: number; id: string; question: string }[];
};

/** Splits a sheet into rows; blank lines and lines starting with "#" are skipped. A row with another number of cells is a problem. */
export function parse(text: string, columns: readonly string[]): { rows: Row[]; problems: Problem[] } {
  const rows: Row[] = [];
  const problems: Problem[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    if (raw.trim() === "" || raw.startsWith("#")) return;
    const parts = raw.split("\t");
    const id = parts[0]?.trim() ?? "";
    if (parts.length !== columns.length) return problems.push({ line, id, what: `${parts.length} cells, expected ${columns.length}` });
    const cells = Object.fromEntries(columns.map((c, k) => [c, parts[k].trim()]));
    const question = cells[columns[1]];
    const answer = cells[columns[2]];
    if (id === "" || question === "" || answer === "") return problems.push({ line, id, what: "empty id, question or answer" });
    rows.push({ line, id, question, answer, cells });
  });
  return { rows, problems };
}

/** A value matches a pattern when it is equal, or when the pattern ends in "*" and the value starts with the rest. */
const allowed = (value: string, patterns: string[]) => patterns.some((p) => (p.endsWith("*") ? value.startsWith(p.slice(0, -1)) : value === p));

/** Rows that cannot be taken: unknown or retired promise, a second answer to the same question, or a value outside `allow`. */
export function check(rows: Row[], promises: Map<string, Json>, allow: Map<string, string[]>): Problem[] {
  const problems: Problem[] = [];
  const seen = new Map<string, number>();
  for (const r of rows) {
    const p = promises.get(r.id);
    if (p === undefined) problems.push({ line: r.line, id: r.id, what: "not in the ledger" });
    else if (!isActive(p)) problems.push({ line: r.line, id: r.id, what: `promise is ${String(p.state ?? "without a state")}` });
    const key = `${r.id}\t${r.question}`;
    const first = seen.get(key);
    if (first !== undefined) problems.push({ line: r.line, id: r.id, what: `second answer to ${r.question} (first on line ${first})` });
    else seen.set(key, r.line);
    for (const [column, patterns] of allow) {
      const v = r.cells[column];
      if (!allowed(v, patterns)) problems.push({ line: r.line, id: r.id, what: `${column} "${v}" is not one of ${patterns.join(",")}` });
    }
  }
  return problems.sort((a, b) => a.line - b.line);
}

const hash = (s: string) => createHash("sha256").update(s).digest("hex");

/** Counts the answers, lists the rows marked low, and picks the sample. */
export function tally(rows: Row[], problems: Problem[], low: { column: string; value: string } | undefined, share: number): Tally {
  const answers: Record<string, Record<string, number>> = {};
  for (const r of rows) {
    const q = (answers[r.question] ??= {});
    q[r.answer] = (q[r.answer] ?? 0) + 1;
  }
  for (const q of Object.keys(answers)) answers[q] = Object.fromEntries(Object.entries(answers[q]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
  const brief = (r: Row) => ({ line: r.line, id: r.id, question: r.question });
  const sample = [...rows]
    .sort((a, b) => (hash(`${a.id}\t${a.question}`) < hash(`${b.id}\t${b.question}`) ? -1 : 1))
    .slice(0, Math.ceil(share * rows.length))
    .sort((a, b) => a.line - b.line)
    .map(brief);
  return {
    rows: rows.length,
    problems,
    answers,
    low: low === undefined ? [] : rows.filter((r) => r.cells[low.column] === low.value).map(brief),
    sample,
  };
}

export function report(t: Tally): string {
  const lines = [`# verdicts: ${t.rows} rows, ${t.problems.length} problems, ${t.low.length} low, ${t.sample.length} in the sample`, ""];
  if (t.problems.length > 0) lines.push("## problems", ...t.problems.map((p) => `- line ${p.line} ${p.id}: ${p.what}`), "");
  lines.push("## answers", "| question | answer | rows |", "|---|---|---|");
  for (const [q, as] of Object.entries(t.answers)) for (const [a, n] of Object.entries(as)) lines.push(`| ${q} | ${a} | ${n} |`);
  lines.push("", "## sample", ...t.sample.map((s) => `- line ${s.line} ${s.id} ${s.question}`));
  return lines.join("\n");
}

export function main(argv: string[]): number {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        ledger: { type: "string" },
        answers: { type: "string" },
        columns: { type: "string" },
        allow: { type: "string", multiple: true, default: [] },
        low: { type: "string", default: "confidence=low" },
        sample: { type: "string", default: "0.05" },
        json: { type: "boolean" },
      },
    }));
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  const usage = "usage: node verdicts.ts --ledger <.vicara/ledger> --answers <sheet.tsv> [--columns id,question,answer,...] [--allow <column>=<value>[,<prefix>*...]]... [--low <column>=<value>] [--sample 0.05] [--json]";
  const columns = values.columns === undefined ? [...COLUMNS] : values.columns.split(",").map((c) => c.trim());
  const share = Number(values.sample);
  const pair = (s: string) => {
    const at = s.indexOf("=");
    return at > 0 && columns.includes(s.slice(0, at)) ? [s.slice(0, at), s.slice(at + 1)] : undefined;
  };
  const allow = new Map<string, string[]>();
  for (const a of values.allow) {
    const p = pair(a);
    if (p === undefined || p[1] === "") {
      console.error(`${usage}\n--allow ${a}: name a column of the sheet and at least one value`);
      return 2;
    }
    allow.set(p[0], [...(allow.get(p[0]) ?? []), ...p[1].split(",").filter((v) => v !== "")]);
  }
  const low = values.low === "" ? undefined : pair(values.low);
  if (!values.ledger || !values.answers || columns.length < 3 || new Set(columns).size !== columns.length || (values.low !== "" && low === undefined) || !(share >= 0 && share <= 1)) {
    console.error(usage);
    return 2;
  }
  let text: string;
  try {
    text = readFileSync(values.answers, "utf8");
  } catch (e) {
    console.error(`cannot read ${values.answers} (${(e as Error).message})`);
    return 2;
  }
  if (!existsSync(join(values.ledger, "promises.json"))) {
    console.error(`no promises.json in ${values.ledger}`);
    return 2;
  }
  try {
    const { rows, problems } = parse(text, columns);
    const all = [...problems, ...check(rows, new Map(pairs(values.ledger, "promises.json")), allow)].sort((a, b) => a.line - b.line);
    const t = tally(rows, all, low && { column: low[0], value: low[1] }, share);
    console.log(values.json ? JSON.stringify(t, null, 1) : report(t));
    return t.problems.length > 0 ? 1 : 0;
  } catch (e) {
    if (e instanceof ReadError) {
      console.error(e.message);
      return 2;
    }
    throw e;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
