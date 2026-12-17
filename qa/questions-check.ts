// Checks a system's fixed questions against its generated QA files, without asking a model.
// node qa/questions-check.ts --qa <requirements/qa> --questions <questions.json>
// The questions file sits outside the QA folder (the folder is read as a skill, and the expected answers must not be in it).
// Each question names the file the index should route to and the facts a right answer rests on. The facts are written by hand,
// not taken from the seven lists, so a change to a value in the lists turns this red until the question is updated too.
// Checks, per question: the route is a file in the QA folder; index.md names it in backticks (or it is index.md); every
// must_contain string is in that file; no must_not_contain string is in it; every id in rows is in it. Exits 1 on any failure.
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export type Question = {
  id: string;
  question: string;
  route: string;
  must_contain: string[];
  must_not_contain?: string[];
  rows?: string[];
  note?: string;
};

const KEYS = new Set(["id", "question", "route", "must_contain", "must_not_contain", "rows", "note"]);

/** Returns the problems in the questions file's shape. */
export function shapeProblems(data: unknown): string[] {
  const out: string[] = [];
  if (!data || typeof data !== "object" || !Array.isArray((data as { questions?: unknown }).questions)) {
    return ['the file must be {"questions": [...]}'];
  }
  for (const k of Object.keys(data)) if (k !== "questions") out.push(`unknown key ${k} at the top`);
  if (!(data as { questions: unknown[] }).questions.length) out.push("questions is empty: a file with no questions checks nothing");
  const seen = new Set<string>();
  const strings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === "string" && s.length > 0);
  (data as { questions: unknown[] }).questions.forEach((q, i) => {
    const at = `questions[${i}]`;
    if (!q || typeof q !== "object") return out.push(`${at}: not an object`);
    const r = q as Record<string, unknown>;
    for (const k of Object.keys(r)) if (!KEYS.has(k)) out.push(`${at}: unknown key ${k}`);
    for (const k of ["id", "question", "route"]) if (typeof r[k] !== "string" || !(r[k] as string).length) out.push(`${at}: ${k} must be a non-empty string`);
    if (!strings(r.must_contain) || !(r.must_contain as string[]).length) out.push(`${at}: must_contain must be a non-empty list of strings`);
    for (const k of ["must_not_contain", "rows"]) if (r[k] !== undefined && !strings(r[k])) out.push(`${at}: ${k} must be a list of non-empty strings`);
    if (typeof r.route === "string") {
      const n = normalize(r.route);
      if (isAbsolute(r.route) || n.startsWith("..") || n !== r.route) out.push(`${at}: route must be a plain relative path inside the QA folder`);
    }
    if (typeof r.id === "string") {
      if (seen.has(r.id)) out.push(`${at}: id ${r.id} repeats`);
      seen.add(r.id);
    }
  });
  return out;
}

/** Returns the failures of one question against the QA folder. */
export function questionFailures(q: Question, read: (rel: string) => string | undefined): string[] {
  const out: string[] = [];
  const index = read("index.md");
  if (index === undefined) return [`${q.id}: index.md is missing`];
  const body = read(q.route);
  if (body === undefined) return [`${q.id}: route ${q.route} is not a file in the QA folder`];
  if (q.route !== "index.md" && !index.includes("`" + q.route + "`")) out.push(`${q.id}: index.md does not name \`${q.route}\``);
  for (const s of q.must_contain) if (!body.includes(s)) out.push(`${q.id}: ${q.route} lacks ${JSON.stringify(s)}`);
  for (const s of q.must_not_contain ?? []) if (body.includes(s)) out.push(`${q.id}: ${q.route} still has ${JSON.stringify(s)}`);
  for (const id of q.rows ?? []) if (!hasId(body, id)) out.push(`${q.id}: ${q.route} lacks row ${id}`);
  return out;
}

/** True when id appears as a whole id: not inside a longer one (A-03 is not found in A-034). */
export function hasId(body: string, id: string): boolean {
  const esc = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9_-])${esc}(?![A-Za-z0-9_-])`).test(body);
}

export function run(qa: string, questionsPath: string): { ok: boolean; lines: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(questionsPath, "utf8"));
  } catch (e) {
    return { ok: false, lines: [`cannot read ${questionsPath}: ${(e as Error).message}`] };
  }
  const shape = shapeProblems(data);
  if (shape.length) return { ok: false, lines: shape.map((s) => `shape: ${s}`) };
  const read = (rel: string) => {
    const p = join(qa, rel);
    return existsSync(p) && statSync(p).isFile() ? readFileSync(p, "utf8") : undefined;
  };
  const qs = (data as { questions: Question[] }).questions;
  const lines = qs.flatMap((q) => questionFailures(q, read));
  lines.push(`${qs.length} questions. ${lines.length} failures`);
  return { ok: lines.length === 1, lines };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let values: { qa?: string; questions?: string } = {};
  try {
    values = parseArgs({ options: { qa: { type: "string" }, questions: { type: "string" } } }).values;
  } catch (e) {
    console.error((e as Error).message);
  }
  if (!values.qa || !values.questions) {
    console.error("usage: node qa/questions-check.ts --qa <requirements/qa> --questions <questions.json>");
    process.exit(2);
  }
  const r = run(values.qa, values.questions);
  for (const l of r.lines) console.log(l);
  process.exit(r.ok ? 0 : 1);
}
