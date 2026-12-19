// Checks the facts in placement.json against GitHub.
// node placement-check.ts [--file placement.json] [--ref main] [--self-repo owner/name --self-ref <ref>]
//   --self-repo/--self-ref: paths in that repo are checked on that ref (a pull request's head), so a PR that adds
//   a path and its row is not red until it lands. Other repos are still checked on --ref.
//   For each row's checks: the repo's visibility, and that each path exists on the ref.
//   A repo the token cannot see (404) counts as private; its visibility and paths are then not confirmed:
//   each such check gives one note, not a problem. Confirm those rows with a token that can see the repo.
//   Uses GITHUB_TOKEN when set. Exits 1 when a fact does not hold.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { Check, Placement } from "./placement-table.ts";
import { isMain } from "./main.ts";

export type Get = (path: string) => Promise<{ status: number; body: unknown }>;

export function github(token?: string): Get {
  return async (path) => {
    const res = await fetch(`https://api.github.com${path}`, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "req-tools-placement-check",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    const body = res.status === 200 ? await res.json() : null;
    return { status: res.status, body };
  };
}

export type Result = { problems: string[]; notes: string[] };

export async function checkAll(p: Placement, get: Get, ref = "main", self?: { repo: string; ref: string }): Promise<Result> {
  const problems: string[] = [];
  const notes: string[] = [];
  for (const [i, row] of p.rows.entries()) {
    for (const c of (row.checks ?? []) as Check[]) {
      const where = `row ${i + 1} (${row.what.en.slice(0, 40)}), ${c.repo}`;
      if (!/^[\w.-]+\/[\w.-]+$/.test(c.repo)) {
        problems.push(`${where}: repo is not owner/name`);
        continue;
      }
      if (c.visibility !== "public" && c.visibility !== "private") {
        problems.push(`${where}: visibility must be public or private`);
        continue;
      }
      const r = await get(`/repos/${c.repo}`);
      let visible: boolean;
      if (r.status === 404) {
        if (c.visibility === "public") problems.push(`${where}: said public, but not found (private or gone)`);
        else notes.push(`${where}: said private; not visible to this token, so it and its paths (${(c.paths ?? []).length}) were not checked`);
        visible = false;
      } else if (r.status === 200) {
        const priv = (r.body as { private?: boolean }).private === true;
        if (priv !== (c.visibility === "private")) problems.push(`${where}: said ${c.visibility}, but GitHub says ${priv ? "private" : "public"}`);
        visible = true;
      } else {
        problems.push(`${where}: GitHub answered ${r.status}${r.status === 403 || r.status === 429 ? " (rate limit? set GITHUB_TOKEN)" : ""}`);
        continue;
      }
      const at = self && self.repo === c.repo ? self.ref : ref;
      for (const path of c.paths ?? []) {
        if (!visible) continue;
        const enc = path.split("/").map(encodeURIComponent).join("/");
        const f = await get(`/repos/${c.repo}/contents/${enc}?ref=${encodeURIComponent(at)}`);
        if (f.status === 404) problems.push(`${where}: ${path} is not on ${at}`);
        else if (f.status !== 200) problems.push(`${where}: ${path}: GitHub answered ${f.status}`);
      }
    }
  }
  return { problems, notes };
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { file: { type: "string", default: "placement.json" }, ref: { type: "string", default: "main" }, "self-repo": { type: "string" }, "self-ref": { type: "string" } } });
  if (!values["self-repo"] !== !values["self-ref"]) throw new Error("--self-repo and --self-ref go together");
  const p = JSON.parse(readFileSync(values.file!, "utf8")) as Placement;
  const { problems, notes } = await checkAll(p, github(process.env.GITHUB_TOKEN), values.ref, values["self-repo"] ? { repo: values["self-repo"], ref: values["self-ref"]! } : undefined);
  for (const n of notes) console.log(`note: ${n}`);
  for (const x of problems) console.log(`problem: ${x}`);
  console.log(`${p.rows.length} rows, ${problems.length} problems`);
  return problems.length ? 1 : 0;
}

if (isMain(import.meta.url)) {
  main().then((rc) => process.exit(rc), (e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
