// Checks that each translation X_ja.md names the current hash of its source X.md on its first line.
// node source-check.ts [--root <dir>] [--write [--force]]
//   First line: <!-- source: X.md@<hash> -->, <hash> = first 12 hex of sha256 of X.md
//   (line ends changed to LF, leading and trailing whitespace removed). X.md is next to X_ja.md.
//   Files are the *_ja.md tracked by git. --write rewrites a stale first line, but refuses a file whose body
//   (all but the first line) is the same as in HEAD: update the translation first. --force writes anyway.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export function sourceHash(text: string): string {
  return createHash("sha256").update(text.replace(/\r\n/g, "\n").trim()).digest("hex").slice(0, 12);
}

const LINE = /^<!-- source: ([^@\s]+)@([0-9a-f]{12}) -->$/;

export type Finding = { file: string; problem: string; fix?: string };

/** The body of a translation: all but its first line. --write refuses when this equals the body in HEAD. */
export function body(text: string): string {
  return text.replace(/\r\n/g, "\n").split("\n").slice(1).join("\n");
}

/** Whether --write may rewrite the first line: the body changed since HEAD, the file is new to git, or --force. */
export function mayWrite(now: string, inHead: string | null, force: boolean): boolean {
  return force || inHead === null || body(now) !== body(inHead);
}

export function checkOne(jaPath: string, ja: string, readSource: (name: string) => string | null): Finding | null {
  const want = basename(jaPath).replace(/_ja\.md$/, ".md");
  const first = ja.split("\n", 1)[0].replace(/\r$/, "");
  const m = LINE.exec(first);
  const src = readSource(want);
  if (src === null) return { file: jaPath, problem: `${want} is not next to it` };
  const line = `<!-- source: ${want}@${sourceHash(src)} -->`;
  if (!m) return { file: jaPath, problem: "first line is not <!-- source: X.md@<hash> -->", fix: line };
  if (m[1] !== want) return { file: jaPath, problem: `names ${m[1]}, expected ${want}`, fix: line };
  if (m[2] !== sourceHash(src)) return { file: jaPath, problem: `${want} changed (line says ${m[2]}, now ${sourceHash(src)})`, fix: line };
  return null;
}

function headText(root: string, f: string): string | null {
  try {
    return execFileSync("git", ["show", `HEAD:./${f}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

function main(): number {
  const { values } = parseArgs({ options: { root: { type: "string", default: "." }, write: { type: "boolean", default: false }, force: { type: "boolean", default: false } } });
  const root = values.root!;
  const files = execFileSync("git", ["ls-files", "*_ja.md"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  let bad = 0;
  for (const f of files) {
    const path = join(root, f);
    const ja = readFileSync(path, "utf8");
    const r = checkOne(f, ja, (name) => {
      const p = join(root, dirname(f), name);
      return existsSync(p) ? readFileSync(p, "utf8") : null;
    });
    if (!r) continue;
    if (values.write && r.fix && !mayWrite(ja, headText(root, f), values.force!)) {
      console.log(`${f}: ${r.problem}; not written: its translation is the same as in HEAD (update it first; if the updated translation is already committed, use --force)`);
      bad++;
    } else if (values.write && r.fix) {
      const lines = ja.split("\n");
      if (LINE.test(lines[0].replace(/\r$/, ""))) lines[0] = r.fix;
      else lines.unshift(r.fix);
      writeFileSync(path, lines.join("\n"));
      console.log(`wrote: ${f}`);
    } else {
      console.log(`${f}: ${r.problem}`);
      bad++;
    }
  }
  console.log(`${files.length} translations, ${bad} problems`);
  return bad ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main());
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
