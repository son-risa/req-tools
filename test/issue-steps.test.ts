import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The workflows that keep one issue per title (routes A-003 and A-020).
// Each test takes the step's run script and env TITLE out of the workflow file itself,
// runs it with bash as GitHub does, and puts a fake gh on PATH that logs each call.
// The fake gh answers `issue list` by running the step's own --jq filter with the real jq
// over a list the test gives, so the title and author filter and the newest-first order are the step's own.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

type Flow = { file: string; step: string; md: string; head: string };
const FLOWS: Flow[] = [
  { file: ".github/workflows/rust-idp-drift.yml", step: "結ばれていないものの issue を作るか差し替える", md: "unbound.md", head: "unbound" },
  { file: ".github/workflows/pages-watch.yml", step: "見直しの issue を作るか差し替える", md: "pages.md", head: "pages" },
];

const indent = (line: string) => line.length - line.trimStart().length;

/** The step's env TITLE (with the matrix system set to rust-idp) and its run script, read from the workflow file. */
function readStep(flow: Flow): { title: string; run: string } {
  const lines = readFileSync(join(ROOT, flow.file), "utf8").split("\n");
  const at = lines.findIndex((l) => l.trim() === `- name: ${flow.step}`);
  assert.ok(at >= 0, `${flow.file} has no step "${flow.step}"`);
  const stepIndent = indent(lines[at]);
  let title: string | undefined;
  let run: string[] | undefined;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() !== "" && indent(l) <= stepIndent) break;
    const t = l.trim();
    if (t.startsWith("TITLE: ")) title = t.slice("TITLE: ".length).replace("${{ matrix.system }}", "rust-idp");
    if (t === "run: |") {
      const runIndent = indent(l);
      run = [];
      for (i++; i < lines.length && (lines[i].trim() === "" || indent(lines[i]) > runIndent); i++) run.push(lines[i]);
      const cut = Math.min(...run.filter((x) => x.trim() !== "").map(indent));
      run = run.map((x) => x.slice(cut));
      break;
    }
  }
  assert.ok(title, `${flow.file} step "${flow.step}" has no env TITLE`);
  assert.ok(run, `${flow.file} step "${flow.step}" has no run block`);
  return { title, run: run.join("\n") };
}

const FAKE_GH = [
  "#!/bin/bash",
  'printf \'%s\\n\' "$*" >> "$GH_LOG"',
  'if [ "$1" = issue ] && [ "$2" = list ]; then',
  "  shift 2",
  "  state=open",
  '  while [ $# -gt 0 ]; do',
  '    [ "$1" = --state ] && state=$2',
  '    if [ "$1" = --jq ]; then',
  "      # like gh: without --state all, only open issues are listed",
  '      if [ "$state" = all ]; then exec jq -r "$2" "$GH_LIST"; fi',
  '      exec jq -r "[.[] | select(.state == \\"OPEN\\")] | $2" "$GH_LIST"',
  "    fi",
  "    shift",
  "  done",
  "fi",
  "",
].join("\n");

type Issue = { number: number; title: string; state: "OPEN" | "CLOSED"; author: { login: string } };
const BOT = { login: "app/github-actions" };

/** Runs the step with the given count (undefined: no list file) and existing issues; returns the exit code and the gh calls other than `issue list`. */
function runStep(flow: Flow, count: number | undefined, issues: (title: string) => Issue[]) {
  const { title, run } = readStep(flow);
  const dir = mkdtempSync(join(tmpdir(), "issue-steps-"));
  const gh = join(dir, "gh");
  writeFileSync(gh, FAKE_GH);
  chmodSync(gh, 0o755);
  const log = join(dir, "gh.log");
  writeFileSync(log, "");
  writeFileSync(join(dir, "list.json"), JSON.stringify(issues(title)));
  if (count !== undefined) writeFileSync(join(dir, flow.md), `<!-- ${flow.head}: ${count} -->\n## (1) rows\n- one row\n`);
  const script = join(dir, "step.sh");
  writeFileSync(script, run);
  const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir, TITLE: title, RUN_URL: "https://example.invalid/run/1", GH_LOG: log, GH_LIST: join(dir, "list.json") },
  });
  const calls = readFileSync(log, "utf8").split("\n").filter((c) => c !== "");
  const body = existsSync(join(dir, "body.md")) ? readFileSync(join(dir, "body.md"), "utf8") : undefined;
  rmSync(dir, { recursive: true, force: true });
  const lists = calls.filter((c) => c.startsWith("issue list "));
  for (const c of lists) assert.match(c, /--author github-actions\[bot\]/, `${flow.file}: issue list is not narrowed to the workflow's own issues`);
  return { status: r.status, stderr: r.stderr, title, body, calls: calls.filter((c) => !c.startsWith("issue list ")).map((c) => c.replaceAll(dir, "$RUNNER_TEMP")) };
}

test("issue steps: when no issue of the title exists, both workflows make one titled TITLE with the list as body", () => {
  for (const flow of FLOWS) {
    const r = runStep(flow, 2, () => []);
    assert.equal(r.status, 0, `${flow.file}: ${r.stderr}`);
    assert.deepEqual(r.calls, [`issue create --title ${r.title} --body-file $RUNNER_TEMP/body.md`], flow.file);
    assert.match(r.body ?? "", /- one row/, flow.file);
  }
});

test("issue steps: both workflows replace the body of the newest same-titled issue they made, and leave others' issues alone", () => {
  for (const flow of FLOWS) {
    const r = runStep(flow, 2, (title) => [
      { number: 3, title, state: "OPEN", author: BOT },
      { number: 9, title, state: "OPEN", author: { login: "someone" } },
      { number: 5, title, state: "OPEN", author: BOT },
      { number: 8, title: `${title} (copy)`, state: "OPEN", author: BOT },
    ]);
    assert.equal(r.status, 0, `${flow.file}: ${r.stderr}`);
    assert.deepEqual(r.calls, ["issue edit 5 --body-file $RUNNER_TEMP/body.md"], flow.file);
  }
});

test("issue steps: both workflows reopen a closed issue of theirs rather than make a new one", () => {
  for (const flow of FLOWS) {
    const r = runStep(flow, 1, (title) => [{ number: 4, title, state: "CLOSED", author: BOT }]);
    assert.equal(r.status, 0, `${flow.file}: ${r.stderr}`);
    assert.equal(r.calls.length, 2, `${flow.file}: ${r.calls.join(" | ")}`);
    assert.match(r.calls[0], /^issue reopen 4 --comment /, flow.file);
    assert.equal(r.calls[1], "issue edit 4 --body-file $RUNNER_TEMP/body.md", flow.file);
  }
});

test("issue steps: when the count is 0, both workflows close their open issue, and touch none if it is already closed or missing", () => {
  for (const flow of FLOWS) {
    const open = runStep(flow, 0, (title) => [{ number: 6, title, state: "OPEN", author: BOT }]);
    assert.equal(open.status, 0, `${flow.file}: ${open.stderr}`);
    assert.equal(open.calls.length, 1, `${flow.file}: ${open.calls.join(" | ")}`);
    assert.match(open.calls[0], /^issue close 6 --comment /, flow.file);
    for (const issues of [(title: string): Issue[] => [{ number: 6, title, state: "CLOSED", author: BOT }], (): Issue[] => []]) {
      const r = runStep(flow, 0, issues);
      assert.equal(r.status, 0, `${flow.file}: ${r.stderr}`);
      assert.deepEqual(r.calls, [], flow.file);
    }
  }
});

test("issue steps: with no list file (the check failed before writing it), both workflows touch no issue and pass", () => {
  for (const flow of FLOWS) {
    const r = runStep(flow, undefined, (title) => [{ number: 6, title, state: "OPEN", author: BOT }]);
    assert.equal(r.status, 0, `${flow.file}: ${r.stderr}`);
    assert.deepEqual(r.calls, [], flow.file);
  }
});
