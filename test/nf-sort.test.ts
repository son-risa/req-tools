import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "nf-sort.ts");

// 238 項目のうち A.1.1.1 だけを水準にして NF-1 に結び、残りは対象外にした表
const table = () =>
  Array.from({ length: 238 }, (_, i) =>
    i === 0
      ? { no: "A.1.1.1", sort: "水準", name: "名", body: "", why: "理由", links: ["NF-1"] }
      : { no: `A.1.1.${i + 1}`, sort: "対象外", name: "名", body: "中身", why: "物が無い", links: [] },
  );

function run(ipa: unknown, out?: string, nf?: unknown[], links?: unknown, first?: Record<string, unknown>, second?: Record<string, unknown>): { status: number | null; stdout: string; stderr: string } {
  const root = mkdtempSync(join(tmpdir(), "nf-sort-"));
  try {
    mkdirSync(join(root, "data"));
    writeFileSync(join(root, "data/nonfunctional.json"), JSON.stringify({ NF: nf ?? [{ id: "NF-1", kind: "level", ipa }] }));
    const t: Array<Record<string, unknown>> = table();
    if (links !== undefined) t[1]!.links = links;
    if (first !== undefined) Object.assign(t[0]!, first);
    if (second !== undefined) Object.assign(t[1]!, second);
    writeFileSync(join(root, "table.json"), JSON.stringify(t));
    const args = [SCRIPT, root, "--name", "例", "--table", join(root, "table.json"), "--data", "data"];
    if (out !== undefined) args.push("--out", join(root, "sort.md"));
    const r = spawnSync(process.execPath, args, { encoding: "utf8" });
    if (out !== undefined && r.status === 0) writeFileSync(out, readFileSync(join(root, "sort.md")));
    return r;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the table's links to a nonfunctional row and that row's ipa agree in both directions", () => {
  const ok = run(["A.1.1.1"]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /緑: 項目 238: 7 覧 0・水準 1・一覧 0・保証 0・対象外 237/);

  const missing = run([]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /赤: 項目 A\.1\.1\.1: NF-1 を結ぶが、NF-1 の ipa に A\.1\.1\.1 が無い/);

  const extra = run(["A.1.1.1", "A.1.1.2"]);
  assert.equal(extra.status, 1);
  assert.match(extra.stderr, /赤: NF-1: ipa に A\.1\.1\.2 があるが、表の A\.1\.1\.2 は NF-1 を結ばない/);

  const notArray = run("A.1.1.1");
  assert.equal(notArray.status, 1);
  assert.match(notArray.stderr, /赤: NF-1: ipa が配列でない/);
});

test("a nonfunctional id given twice, and links that are not an array of strings, are errors", () => {
  const twice = run(undefined, undefined, [
    { id: "NF-1", kind: "level", ipa: [] },
    { id: "NF-1", kind: "level", ipa: ["A.1.1.1"] },
  ]);
  assert.equal(twice.status, 1);
  assert.match(twice.stderr, /赤: NF-1: 非機能要件に 2 度ある/);

  for (const links of [null, { a: 1 }, "NF-1", [1]]) {
    const bad = run(["A.1.1.1"], undefined, undefined, links);
    assert.equal(bad.status, 1, JSON.stringify(links));
    assert.match(bad.stderr, /赤: 項目 A\.1\.1\.2: links が文字列の配列でない/, JSON.stringify(links));
    assert.doesNotMatch(bad.stderr, /TypeError/);
  }
});

test("a level, list or assurance row keeps its content only in the nonfunctional row, and its reason names no other row and no date", () => {
  const body = run(["A.1.1.1"], undefined, undefined, undefined, { body: "月 99.9%" });
  assert.equal(body.status, 1);
  assert.match(body.stderr, /赤: 項目 A\.1\.1\.1: 水準の中身は空にする（値は NF に書く）/);

  const named = run(["A.1.1.1"], undefined, undefined, undefined, { why: "値は NF-2 に置く" });
  assert.equal(named.status, 1);
  assert.match(named.stderr, /赤: 項目 A\.1\.1\.1: 理由が NF-2 を名指すが結びに無い/);

  for (const why of ["目標（2026-12-04 の決め）", "目標（12-04 の決め）", "目標（2026年12月4日）", "目標（2026/12/04）", "目標（11 月の決め）"]) {
    const dated = run(["A.1.1.1"], undefined, undefined, undefined, { why });
    assert.equal(dated.status, 1, why);
    assert.match(dated.stderr, /赤: 項目 A\.1\.1\.1: 理由に日付がある/, why);
  }
  for (const why of ["1 分の刻みで答える", "0〜3 台で答える", "A.1.4.1 と同じ決め", "24 時間の値"])
    assert.equal(run(["A.1.1.1"], undefined, undefined, undefined, { why }).status, 0, why);
});

test("a row outside the nonfunctional sorts keeps its content, and every row has a reason", () => {
  const body = run(["A.1.1.1"], undefined, undefined, undefined, undefined, { body: " " });
  assert.equal(body.status, 1);
  assert.match(body.stderr, /赤: 項目 A\.1\.1\.2: body が空/);

  const why = run(["A.1.1.1"], undefined, undefined, undefined, { why: " " });
  assert.equal(why.status, 1);
  assert.match(why.stderr, /赤: 項目 A\.1\.1\.1: why が空/);

  for (const bad of [null, 3]) {
    const r = run(["A.1.1.1"], undefined, undefined, undefined, { why: bad }, { body: bad });
    assert.equal(r.status, 1, String(bad));
    assert.match(r.stderr, /赤: 項目 A\.1\.1\.1: why が文字列でない/);
    assert.match(r.stderr, /赤: 項目 A\.1\.1\.2: body が文字列でない/);
    assert.doesNotMatch(r.stderr, /TypeError/);
  }
});

test("the page names the system and the command that makes it", () => {
  const dir = mkdtempSync(join(tmpdir(), "nf-sort-out-"));
  try {
    const out = join(dir, "sort.md");
    const nf2 = [
      { id: "NF-1", kind: "level", ipa: ["A.1.1.1"] },
      { id: "NF-2", kind: "level", ipa: ["A.1.1.1"] },
    ];
    assert.equal(run(undefined, out, nf2, undefined, { links: ["NF-1", "NF-2"] }).status, 0);
    const md = readFileSync(out, "utf8");
    assert.match(md, /^# 例 の非機能の振り分け/);
    assert.match(md, /\| A\.1\.1\.1 \| 名 \| NF-1・NF-2 を見る \| 理由 \| NF-1 NF-2 \|/);
    assert.match(md, /`node nf-sort\.ts <例 の作業木> --name 例 --table .*table\.json --out` が表から作る/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
