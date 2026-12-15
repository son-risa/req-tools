import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cellNames, generate, HAND, indexLinks, plain, settingFile, slug, sync, type Input } from "../qa/generate.ts";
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
  assert.deepEqual(cellNames(config()), ["匿名", "利用者（自分の物）", "利用者（他人の物）"]);
});

test("settingFile splits a head into first letters only past 60 settings", () => {
  assert.equal(settingFile("env:KEY", new Map([["env", 60]])), "設定/env.md");
  assert.equal(settingFile("env:key", new Map([["env", 61]])), "設定/env-K.md");
  assert.equal(settingFile("plain", new Map()), "設定/その他.md");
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
  const ops = files.get("権限/keys.md")!;
  assert.match(ops, /## A-001 鍵（keys） × 見る/);
  assert.match(ops, /- 権限: 匿名 可／利用者（自分の物） 可／利用者（他人の物） 断/);
  assert.match(ops, /- 約束: PRM-1（RD-1）\n- 要件詳細 RD-1: 鍵は持ち主だけが見る/);
  assert.match(ops, /- 画面: SC-001（鍵の画面）/);
  // 親と同じ入口の権限は重ねない。違う入口だけ書く
  assert.equal(ops.split("  - 権限:").length - 1, 1);
  assert.match(ops, /  - 権限: 匿名 断／/);
  assert.match(ops, /  - 根拠: `src\/a.rs:1`/);
  assert.match(ops, /## A-002[^\n]*\n[^\n]*\n- 状態: 内部のきっかけで動く\n- 権限: 行なし（内部で動く）/);
  assert.match(files.get("設定/env.md")!, /- 約束: PRM-3\n/);
  assert.match(files.get("外部/X-01.md")!, /### XO-001 鍵 × 署名する/);
  assert.ok(files.has("画面/管理_admin.md"));
  assert.ok(files.has("データ/keys.md"));
  assert.match(files.get("要件詳細.md")!, /## RD-1\n- 文: 鍵は持ち主だけが見る\n- 元の行: A-001\n- 約束: PRM-1/);
  assert.match(files.get("索引.md")!, /\| 鍵（keys） \| `権限\/keys.md` \| A-001 見る、A-002 回す \|/);
  assert.match(files.get("SKILL.md")!, /^---\nname: spec-qa-sys\n/);
  assert.doesNotMatch(files.get("SKILL.md")!, /\{\{/);
  const source = JSON.parse(files.get("源.json")!);
  assert.deepEqual(source.promises, { active: 2, retired: 1 });
  assert.ok(source.files["権限/keys.md"].length === 64);
});

test("generate refuses a row whose cells do not match the columns", () => {
  const l = lists();
  l.ROWS[0]!.cells = ["可"];
  assert.throws(() => generate(input({ lists: l })), /権限のマスが 1 個/);
});

test("sync writes, removes stale files, leaves 手書き alone, and check only reports", () => {
  const dir = mkdtempSync(join(tmpdir(), "qa-"));
  try {
    mkdirSync(join(dir, HAND));
    writeFileSync(join(dir, HAND, "決め.md"), "人の文");
    writeFileSync(join(dir, "古い.md"), "x");
    const files = new Map([["a/b.md", "B"], ["c.md", "C"]]);
    assert.deepEqual(sync(dir, files, true).sort(), ["余分: 古い.md", "無い: a/b.md", "無い: c.md"]);
    assert.ok(existsSync(join(dir, "古い.md")));
    sync(dir, files, false);
    assert.equal(readFileSync(join(dir, "a/b.md"), "utf8"), "B");
    assert.ok(!existsSync(join(dir, "古い.md")));
    assert.equal(readFileSync(join(dir, HAND, "決め.md"), "utf8"), "人の文");
    assert.deepEqual(sync(dir, files, true), []);
    writeFileSync(join(dir, "c.md"), "手で直した");
    assert.deepEqual(sync(dir, files, true), ["違う: c.md"]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("the files the generator makes for the same input are the same every time", () => {
  assert.deepEqual([...generate(input()).entries()], [...generate(input()).entries()]);
});

test("loadInput reads the data folder, merges the given lists, and names a file outside the tree by its name only", async () => {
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
    writeFileSync(join(qa, HAND, "決め.md"), "社外の人は匿名と同じ");
    writeFileSync(join(qa, HAND, "とは.md"), "概要");
    const got = loadInput({ data, out: qa, repo: "o/s", root, lists: [join(outside, "a.json"), join(data, "b.json")] });
    assert.equal(got.lists.ROWS.length, 2);
    assert.equal(got.lists.XS.length, 1);
    assert.deepEqual(got.hand, ["とは.md"]);
    assert.equal(got.handRules, "社外の人は匿名と同じ");
    assert.deepEqual(Object.keys(got.source.inputs).sort(), ["data/b.json", "data/config.json", "data/details.json", "qa/手書き/とは.md", "qa/手書き/決め.md", "（木の外）a.json"].sort());
    assert.match(generate(got).get("SKILL.md")!, /社外の人は匿名と同じ[\s\S]*`手書き\/とは.md`/);
    assert.throws(() => loadInput({ data, out: qa, repo: "o/s", root }), /lists.json が無い/);
    assert.throws(() => loadInput({ data, out: qa, repo: "o/s", root, lists: [join(data, "b.json")], ledger: join(root, "none") }), /promises.json が無い/);
  } finally {
    rmSync(root, { recursive: true });
    rmSync(outside, { recursive: true });
  }
});
