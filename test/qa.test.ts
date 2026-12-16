import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { arrayIn, cellNames, cmp, skillName, generate, HAND, indexLinks, plain, put, settingFile, slug, sync, type Input } from "../qa/generate.ts";
import type { Config, SevenLists } from "../types.ts";

const config = (): Config => ({
  system: "Sys",
  title: "Sys",
  actors: [
    { key: "an", label: "匿名", legend: "<p>サインインしていない人</p>", relations: false },
    { key: "u", label: "利用者", legend: "利用者", relations: true },
  ],
  relations: [
    { k: "自", name: "自分の物", title: "自分の物" },
    { k: "他", name: "他人の物", title: "他人の物" },
  ],
  detail: [{ k: "cond", label: "条件" }, { k: "at", label: "根拠", code: true }],
  labels: { cells: "", closedInternal: "内部で動く", closedMissing: "道が無い", added: "", dmColumn: "", dmCross: "" },
  screens: { gloss: { 画面: "1 枚の画面" } },
  dmKinds: [],
  steps: { stages: [], proofs: {}, who: {} },
  text: { st_name: "<p>名の頭</p><ul><li><b>env:</b>: 環境変数</li></ul>" },
});

const lists = (): SevenLists => ({
  ROWS: [
    {
      id: "A-001",
      obj: "鍵（keys）",
      type: "一覧",
      verb: "見る",
      orig: "",
      via: "直接",
      mid: "",
      status: "",
      cells: ["可", "可", "断"],
      deny: "断る",
      children: [
        { kind: "API の道", name: "GET /keys", cells: ["可", "可", "断"], deny: "断る", cond: "常に", at: ["src/a.rs:1"] },
        { kind: "API の道", name: "GET /keys/all", cells: ["断", "可", "断"], deny: "見えない" },
      ],
    },
    { id: "A-002", obj: "鍵（keys）", type: "動作", verb: "回す", orig: "", via: "", mid: "", status: "内部のきっかけで動く", children: [] },
  ],
  SCREENS: [{ id: "SC-001", kind: "画面", surface: "管理（admin）", name: "鍵の画面", parent: null, ops: ["A-001"] }],
  ST: [{ id: "ST-001", name: "env:KEY_TTL", place: "環境", scope: "配備全体", who: "運用者", entry: "無し", kind: "core", default: "60" }],
  SCL: { "ST-001": { c: "②結果", s: "確か" } },
  XS: [{ id: "X-01", name: "KMS", kind: "基盤", dir: "出る", uses: ["署名"], auth: ["OAuth"], who: ["配備"], settings: [], parents: ["A-001"] }],
  XOR: [
    { id: "XO-001", system: "X-01", system_name: "KMS", object: "鍵", verb: "署名する", tool: "src/k.rs:1", gate: "g", external_gate: "eg", destination: "入らない", a_ops: ["A-001"], certainty: "確か" },
  ],
  DMR: [{ id: "keys", did: "D-001", kind: "表", ncol: 2, pk: ["id"], ms: [], rels: [], skip: [], src: [], pg: [], gap: [] }],
});

const input = (over: Partial<Input> = {}): Input => ({
  config: config(),
  lists: lists(),
  details: [{ id: "RD-1", from: ["A-001"], ja: "鍵は持ち主だけが見る" }],
  promises: {
    _meta: { state: "active" },
    "PRM-1": { state: "active", detail: "RD-1", from: ["A-001"] },
    "PRM-2": { state: "retired", detail: "RD-1", from: ["A-001"] },
    "PRM-3": { state: "current", settings: ["ST-001"] },
  },
  source: { repo: "o/sys", data: "data", inputs: { "data/lists.json": "x" } },
  ...over,
});

test("config.fileNames names the QA files of objects and screen surfaces in English, and stops on a bad name or an unknown key", () => {
  const base = input();
  const files = generate({ ...base, config: { ...base.config, fileNames: { "鍵（keys）": "signing-keys", "管理（admin）": "admin-console" } } });
  assert.ok(files.has("permissions/signing-keys.md"));
  assert.ok(!files.has("permissions/keys.md"));
  assert.ok(files.has("screens/admin-console.md"));
  assert.ok(!files.has("screens/管理_admin.md"));
  assert.match(files.get("index.md")!, /`permissions\/signing-keys.md`/);
  assert.throws(() => generate({ ...base, config: { ...base.config, fileNames: { "鍵（keys）": "鍵" } } }), /must be letters, digits/);
  assert.throws(() => generate({ ...base, config: { ...base.config, fileNames: { "無い物": "none" } } }), /no object or screen surface: 無い物/);
  assert.throws(() => generate({ ...base, config: { ...base.config, fileNames: { "鍵（keys）": "x.md" } } }), /must be letters, digits/);
  assert.throws(() => generate({ ...base, config: { ...base.config, fileNames: { "鍵（keys）": null as unknown as string } } }), /must be letters, digits/);
  const two = input();
  two.lists.ROWS.push({ ...two.lists.ROWS[1]!, id: "A-003", obj: "会話" });
  assert.throws(() => generate({ ...two, config: { ...two.config, fileNames: { "鍵（keys）": "same", "会話": "Same" } } }), /the same name: Same/);
  assert.throws(() => generate({ ...two, config: { ...two.config, fileNames: { "会話": "keys" } } }), /gives another object the file name of 鍵（keys）: keys/);
  const back = input();
  back.lists.ROWS.unshift({ ...back.lists.ROWS[1]!, id: "A-003", obj: "会話" });
  assert.throws(() => generate({ ...back, config: { ...back.config, fileNames: { "会話": "keys" } } }), /gives another object the file name of 鍵（keys）: keys/);
  const twin = input();
  twin.lists.ROWS.unshift({ ...twin.lists.ROWS[1]!, id: "A-003", obj: "錠（keys）" });
  twin.lists.ROWS.push({ ...twin.lists.ROWS[1]!, id: "A-004", obj: "会話" });
  const kept = generate({ ...twin, config: { ...twin.config, fileNames: { "会話": "keys_2" } } });
  assert.ok(kept.has("permissions/keys_2.md") && kept.has("permissions/keys.md") && kept.has("permissions/keys_3.md"));
  const shared = generate({ ...base, config: { ...base.config, fileNames: { "鍵（keys）": "mail", "管理（admin）": "mail" } } });
  assert.ok(shared.has("permissions/mail.md") && shared.has("screens/mail.md"));
  const screenOnly = generate({ ...base, config: { ...base.config, fileNames: { "管理（admin）": "keys" } } });
  assert.ok(screenOnly.has("permissions/keys.md") && screenOnly.has("screens/keys.md"));
});

test("slug takes the ASCII name in the last brackets, else the whole name, with unsafe characters replaced", () => {
  assert.equal(slug("鍵（keys）"), "keys");
  assert.equal(slug("会話（sessions/background）"), "sessions_background");
  assert.equal(slug("管理（管理者）"), "管理（管理者）");
  assert.equal(slug("試しの RP"), "試しの_RP");
  assert.equal(slug("///"), "_");
});

test("plain turns the legend's HTML into Markdown text", () => {
  assert.equal(plain("<p>名の頭</p><ul><li><b>env:</b>: 環境変数 &lt;x&gt;</li></ul>"), "名の頭\n\n- **env:**: 環境変数 <x>");
});

test("cellNames splits an actor with relations into one column per relation", () => {
  assert.deepEqual(cellNames(config()), ["匿名", "利用者 (自分の物)", "利用者 (他人の物)"]);
});

test("settingFile splits a head into first letters only past 60 settings", () => {
  assert.equal(settingFile("env:KEY", new Map([["env", 60]])), "settings/env.md");
  assert.equal(settingFile("env:key", new Map([["env", 61]])), "settings/env-K.md");
  assert.equal(settingFile("plain", new Map()), "settings/other.md");
});

test("indexLinks keeps active and current promises, skips retired ones and the ledger's _ keys", () => {
  const ix = indexLinks(input());
  assert.deepEqual(ix.promisesOf.get("A-001"), ["PRM-1"]);
  assert.deepEqual(ix.promisesOf.get("ST-001"), ["PRM-3"]);
  assert.equal(ix.active, 2);
  assert.equal(ix.retired, 1);
  assert.deepEqual(ix.detailsOf.get("A-001"), ["RD-1"]);
});

test("generate writes one file per object, surface, setting head, external system and table, with promises and details", () => {
  const files = generate(input());
  const ops = files.get("permissions/keys.md")!;
  assert.match(ops, /## A-001 鍵（keys） × 見る/);
  assert.match(ops, /- Permissions: 匿名 可 \/ 利用者 \(自分の物\) 可 \/ 利用者 \(他人の物\) 断/);
  assert.match(ops, /- Promises: PRM-1 \(RD-1\)\n- Requirement detail RD-1: 鍵は持ち主だけが見る/);
  assert.match(ops, /- Screens: SC-001 \(鍵の画面\)/);
  // 親と同じ入口の権限は重ねない。違う入口だけ書く
  assert.equal(ops.split("  - Permissions:").length - 1, 1);
  assert.match(ops, /  - Permissions: 匿名 断 \/ /);
  assert.match(ops, /  - 根拠: `src\/a.rs:1`/);
  assert.match(ops, /## A-002[^\n]*\n[^\n]*\n- Status: 内部のきっかけで動く\n- Permissions: no row \(内部で動く\)/);
  assert.match(files.get("settings/env.md")!, /- Promises: PRM-3\n/);
  assert.match(files.get("settings/env.md")!, /^# Settings: env\n/);
  assert.match(files.get("external/X-01.md")!, /### XO-001 鍵 × 署名する/);
  assert.ok(files.has("screens/管理_admin.md"));
  assert.ok(files.has("data/keys.md"));
  assert.match(files.get("details.md")!, /## RD-1\n- Text: 鍵は持ち主だけが見る\n- From rows: A-001\n- Promises: PRM-1/);
  assert.match(files.get("index.md")!, /\| 鍵（keys） \| `permissions\/keys.md` \| A-001 見る, A-002 回す \| `GET \/keys`, `GET \/keys\/all` \|/);
  const legend = files.get("legend.md")!;
  assert.match(legend, /- 可: can\n- 条件つき:[^\n]*\n- 断:/);
  assert.doesNotMatch(legend, /- 口無し:/);
  assert.match(legend, /from outside the seven lists/);
  assert.match(files.get("SKILL.md")!, /^---\nname: spec-qa-sys\ndescription: .* \(repo o\/sys\)/);
  assert.doesNotMatch(files.get("SKILL.md")!, /\{\{/);
  const source = JSON.parse(files.get("source.json")!);
  assert.deepEqual(source.promises, { active: 2, retired: 1 });
  assert.ok(source.files["permissions/keys.md"].length === 64);
});

test("generate writes the English text of a requirement detail, non-functional requirement or no-detail row when it has one, and the Japanese text otherwise", () => {
  const files = generate(
    input({
      details: [
        { id: "RD-1", from: ["A-001"], ja: "鍵は持ち主だけが見る", en: "Only the owner sees a key." },
        { id: "RD-2", from: ["A-001"], ja: "日本語だけの文" },
      ],
      nonfunctional: [{ id: "NF-1", ja: "止まらない", en: "Stays up." }],
      noDetail: [{ id: "A-002", ja: "内部で動く", en: "Runs on an internal trigger." }],
    }),
  );
  assert.match(files.get("details.md")!, /## RD-1\n- Text: Only the owner sees a key\.\n/);
  assert.match(files.get("details.md")!, /## RD-2\n- Text: 日本語だけの文\n/);
  assert.match(files.get("permissions/keys.md")!, /- Requirement detail RD-1: Only the owner sees a key\./);
  assert.match(files.get("nonfunctional.md")!, /- Text: Stays up\./);
  assert.match(files.get("no-detail.md")!, /- A-002: Runs on an internal trigger\./);
});

test("with config.page set, each of the nine kinds of ID gets, right under its heading, a Page line with that kind's anchor; without it none does", () => {
  const page = "https://docs.example/sys/requirements/";
  const base = input();
  const extra = {
    nonfunctional: [{ id: "NF-1", ja: "止まらない" }],
    goals: [{ id: "T-01", goal: "鍵を回せる", steps: [{ id: "T-01-1", stage: "設定", who: "運用者", does: "env を置く" }] }] as unknown as Input["goals"],
  };
  const files = generate({ ...base, ...extra, config: { ...base.config, page } });
  const under = (path: string, heading: RegExp): string => {
    const lines = files.get(path)!.split("\n");
    const at = lines.findIndex((l) => heading.test(l));
    assert.ok(at >= 0, `${path}: no heading ${heading}`);
    return lines[at + 1]!;
  };
  for (const [path, heading, anchor] of [
    ["permissions/keys.md", /^## A-001 /, "op-A-001"],
    ["screens/管理_admin.md", /^## SC-001 /, "sc-SC-001"],
    ["settings/env.md", /^## ST-001 /, "st-ST-001"],
    ["external/X-01.md", /^# External system: X-01 /, "x-X-01"],
    ["external/X-01.md", /^### XO-001 /, "xo-XO-001"],
    ["data/keys.md", /^# Data model: D-001 /, "dm-D-001"],
    ["details.md", /^## RD-1$/, "rd-RD-1"],
    ["nonfunctional.md", /^## NF-1/, "nf-NF-1"],
    ["steps.md", /^## T-01 /, "tj-T-01"],
  ] as const) assert.equal(under(path, heading), `- Page: ${page}#${anchor}`, path);
  assert.match(files.get("index.md")!, /- page: https:\/\/docs\.example\/sys\/requirements\//);
  for (const [path, text] of generate({ ...base, ...extra })) {
    if (path !== "answering.md") assert.doesNotMatch(text, /- Page: |- page: /, path);
  }
  assert.throws(() => generate({ ...base, config: { ...base.config, page: "https://docs.example/sys/requirements" } }), /ending with \//);
  assert.throws(() => generate({ ...base, config: { ...base.config, page: "http://docs.example/sys/" } }), /https URL/);
  assert.throws(() => generate({ ...base, config: { ...base.config, page: "https://docs.example/sys/#x/" } }), /without #/);
});

test("generate refuses a row whose cells do not match the columns", () => {
  const l = lists();
  l.ROWS[0]!.cells = ["可"];
  assert.throws(() => generate(input({ lists: l })), /1 permission cells for/);
});

test("sync rewrites only the files that differ, removes files it no longer makes, and leaves manual/ alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "qa-"));
  try {
    mkdirSync(join(dir, HAND));
    writeFileSync(join(dir, HAND, "rules.md"), "人の文");
    writeFileSync(join(dir, "古い.md"), "x");
    writeFileSync(join(dir, "c.md"), "C");
    writeFileSync(join(dir, "d.md"), "古い中身");
    const old = new Date(2000, 0, 1);
    utimesSync(join(dir, "c.md"), old, old);
    const files = new Map([["a/b.md", "B"], ["c.md", "C"], ["d.md", "D"]]);
    assert.deepEqual(sync(dir, files, false).sort(), ["differs: d.md", "extra: 古い.md", "missing: a/b.md"]);
    assert.equal(readFileSync(join(dir, "a/b.md"), "utf8"), "B");
    assert.equal(readFileSync(join(dir, "d.md"), "utf8"), "D");
    assert.equal(statSync(join(dir, "c.md")).mtimeMs, old.getTime());
    assert.ok(!existsSync(join(dir, "古い.md")));
    assert.equal(readFileSync(join(dir, HAND, "rules.md"), "utf8"), "人の文");
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("--check writes and removes nothing, ends with 1 when a file is missing, differs or is extra, and with 0 when all agree", () => {
  const dir = mkdtempSync(join(tmpdir(), "qa-cli-"));
  try {
    const data = join(dir, "data");
    const out = join(dir, "qa");
    mkdirSync(data);
    writeFileSync(join(data, "config.json"), JSON.stringify(config()));
    writeFileSync(join(data, "lists.json"), JSON.stringify(lists()));
    const run = (...more: string[]) =>
      spawnSync(process.execPath, [join(import.meta.dirname, "..", "qa", "generate.ts"), "--data", data, "--out", out, "--repo", "o/s", "--root", dir, ...more], { encoding: "utf8" });
    const missing = run("--check");
    assert.equal(missing.status, 1, missing.stderr);
    assert.match(missing.stdout, /missing: SKILL\.md/);
    assert.ok(!existsSync(out));
    assert.equal(run().status, 0);
    assert.equal(run("--check").status, 0);
    writeFileSync(join(out, "SKILL.md"), "手で直した");
    writeFileSync(join(out, "古い.md"), "x");
    const differ = run("--check");
    assert.equal(differ.status, 1);
    assert.match(differ.stdout, /differs: SKILL\.md/);
    assert.match(differ.stdout, /extra: 古い\.md/);
    assert.equal(readFileSync(join(out, "SKILL.md"), "utf8"), "手で直した");
    assert.ok(existsSync(join(out, "古い.md")));
    rmSync(join(out, "SKILL.md"));
    assert.equal(run().status, 0);
    writeFileSync(join(out, "古い.md"), "x");
    const extra = run("--check");
    assert.equal(extra.status, 1);
    assert.match(extra.stdout, /^extra: 古い\.md$/m);
    assert.doesNotMatch(extra.stdout, /^(missing|differs): /m);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("the files the generator makes for the same input are the same every time", () => {
  assert.deepEqual([...generate(input()).entries()], [...generate(input()).entries()]);
});

test("loadInput stops while a hand-written file still has its old name", async () => {
  const { loadInput } = await import("../qa/generate.ts");
  for (const old of [["手書き", "決め.md"], ["manual", "決め.md"]]) {
    const dir = mkdtempSync(join(tmpdir(), "qa-old-"));
    try {
      const data = join(dir, "data");
      const qa = join(dir, "qa");
      mkdirSync(data);
      mkdirSync(join(qa, ...old.slice(0, 1)), { recursive: true });
      writeFileSync(join(qa, ...old), "決め");
      assert.throws(() => loadInput({ data, out: qa, repo: "o/s" }), /hand-written file under its old name/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("loadInput keys a --lists file by its path from --root, or by its place when outside the tree, and stops on a key collision, an empty --lists or a missing lists.json", async () => {
  const { loadInput } = await import("../qa/generate.ts");
  const root = mkdtempSync(join(tmpdir(), "qa-root-"));
  const outside = mkdtempSync(join(tmpdir(), "qa-out-"));
  try {
    const data = join(root, "data");
    mkdirSync(data);
    writeFileSync(join(data, "config.json"), JSON.stringify(config()));
    const { ROWS, ...rest } = lists();
    writeFileSync(join(outside, "a.json"), JSON.stringify({ ROWS }));
    writeFileSync(join(data, "b.json"), JSON.stringify(rest));
    writeFileSync(join(data, "details.json"), JSON.stringify({ RD: [{ id: "RD-1", from: ["A-001"] }] }));
    const qa = join(root, "qa");
    mkdirSync(join(qa, HAND), { recursive: true });
    writeFileSync(join(qa, HAND, "rules.md"), "社外の人は匿名と同じ");
    writeFileSync(join(qa, HAND, "とは.md"), "概要");
    const got = loadInput({ data, out: qa, repo: "o/s", root, lists: [join(outside, "a.json"), join(data, "b.json")] });
    assert.equal(got.lists.ROWS.length, 2);
    assert.equal(got.lists.XS.length, 1);
    assert.deepEqual(got.hand, ["とは.md"]);
    assert.equal(got.handRules, "社外の人は匿名と同じ");
    assert.deepEqual(Object.keys(got.source.inputs).sort(), ["data/b.json", "data/config.json", "data/details.json", "qa/manual/とは.md", "qa/manual/rules.md", "(outside the tree) lists[0]"].sort());
    assert.match(generate(got).get("SKILL.md")!, /社外の人は匿名と同じ[\s\S]*`manual\/とは.md`/);
    assert.throws(() => loadInput({ data, out: qa, repo: "o/s", root }), /lists.json is missing/);
    assert.throws(() => loadInput({ data, out: qa, repo: "o/s", root, lists: [join(data, "b.json"), join(data, "b.json")] }), /share the key data\/b.json/);
    assert.throws(() => loadInput({ data, out: qa, repo: "o/s", root, lists: [] }), /--lists names no file/);
    assert.throws(() => loadInput({ data, out: qa, repo: "o/s", root, lists: [join(data, "b.json")], ledger: join(root, "none") }), /has no promises.json/);
  } finally {
    rmSync(root, { recursive: true });
    rmSync(outside, { recursive: true });
  }
});

test("the legend explains every mark the rows use, and marks it does not know tell the reader to answer that it has not been checked", () => {
  const l = lists();
  l.ROWS[0]!.cells = ["口無し", "可", "謎"];
  const legend = generate(input({ lists: l })).get("legend.md")!;
  assert.match(legend, /- 口無し: cannot \(this actor has no path to the entry\)/);
  assert.match(legend, /- 謎: \(a mark with no written meaning: answer that it has not been checked\)/);
});

test("cmp orders by code units, and source.json lists its files in that order whatever the locale", () => {
  assert.equal(cmp("settings/env.md", "permissions/a.md"), "settings/env.md" < "permissions/a.md" ? -1 : 1);
  const keys = Object.keys(JSON.parse(generate(input()).get("source.json")!).files);
  assert.deepEqual(keys, [...keys].sort());
  assert.doesNotMatch(readFileSync(new URL("../qa/generate.ts", import.meta.url), "utf8"), /\.localeCompare\(/);
});

test("source.json records the tool's own files, so a change in req-tools shows why a system's check went red", () => {
  const tool = JSON.parse(generate(input()).get("source.json")!).tool;
  assert.deepEqual(Object.keys(tool), ["qa/generate.ts", "qa/SKILL.template.md", "qa/answering.md"]);
  for (const v of Object.values(tool)) assert.match(v as string, /^[0-9a-f]{64}$/);
});

test("put refuses two paths that differ only in case", () => {
  const files = new Map<string, string>();
  put(files, "screens/Admin.md", "a");
  assert.throws(() => put(files, "screens/admin.md", "b"), /file paths collide/);
});

test("two surfaces whose names make the same file name stop the generator instead of one overwriting the other", () => {
  const l = lists();
  l.SCREENS.push({ id: "SC-002", kind: "画面", surface: "管理 admin", name: "別", parent: null });
  assert.throws(() => generate(input({ lists: l })), /file paths collide/);
});

test("a promise with an unknown state stops the generator", () => {
  assert.throws(() => generate(input({ promises: { "PRM-1": { state: "actve", from: ["A-001"] } } })), /unknown state actve/);
});

test("arrayIn reads a missing file as nothing and refuses a file without the array", () => {
  const dir = mkdtempSync(join(tmpdir(), "qa-arr-"));
  try {
    assert.equal(arrayIn(join(dir, "none.json"), "RD"), undefined);
    writeFileSync(join(dir, "d.json"), JSON.stringify({ rd: [] }));
    assert.throws(() => arrayIn(join(dir, "d.json"), "RD"), /has no array RD/);
    writeFileSync(join(dir, "d.json"), JSON.stringify({ RD: [{ id: "RD-1" }] }));
    assert.deepEqual(arrayIn(join(dir, "d.json"), "RD"), [{ id: "RD-1" }]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("the skill name comes from the repo name, so two repos whose systems share a name get different skills", () => {
  const a = generate(input({ source: { repo: "son-risa/amate-apple", data: "data", inputs: {} } })).get("SKILL.md")!;
  const b = generate(input({ source: { repo: "son-risa/amate", data: "data", inputs: {} } })).get("SKILL.md")!;
  assert.match(a, /^---\nname: spec-qa-amate-apple\n/);
  assert.match(b, /^---\nname: spec-qa-amate\n/);
});

test("skillName keeps only lower letters, digits and single hyphens, fits 64 characters, and stops when nothing is left", () => {
  assert.equal(skillName("o/My_Repo.js"), "spec-qa-my-repo-js");
  assert.equal(skillName("o/foo--bar"), "spec-qa-foo-bar");
  assert.equal(skillName("o/-x-"), "spec-qa-x");
  const long = skillName(`o/${"a".repeat(55)}-${"b".repeat(20)}`);
  assert.equal(long.length <= 64 && !long.endsWith("-"), true);
  assert.equal(long, `spec-qa-${"a".repeat(55)}`);
  for (const bad of ["o/", "o/日本語", "o/___"]) assert.throws(() => skillName(bad), /usable in a skill name/);
});
