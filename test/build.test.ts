import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cellLayout, complete, renderPage, syncLists, TEMPLATE } from "../build.ts";
import type { Config, Promises, SevenLists, Step } from "../types.ts";

const config = (over: Partial<Config> = {}): Config => ({
  system: "Sys",
  title: "Sys 物×処理×権限",
  actors: [
    { key: "h", label: "人", legend: "人の権限", relations: true },
    { key: "ar", label: "AI（頼まれた回）", legend: "頼まれた AI", relations: true },
    { key: "as", label: "AI（自分で動く回）", legend: "自分で動く AI", relations: true },
    { key: "s", label: "仕組み", legend: "仕組みの権限", relations: false },
  ],
  relations: ["作", "持", "メ", "管", "無"].map((k) => ({ k, name: k })),
  promises: {
    idPattern: "PRM-\\d+",
    text: { source: "", settings: "", external: "", externalOps: "", screens: "" },
  },
  detail: [],
  labels: { cells: "", closedInternal: "", closedMissing: "", added: "", dmColumn: "", dmCross: "" },
  screens: { gloss: {} },
  dmKinds: [],
  steps: {
    stages: ["配備の設定", "物×処理"],
    proofs: { prod: ["cl cl-2", "本番で通した"], none: ["cl cl-4", "書いていない"] },
    who: { 運用者: null, 管理者: "h", 人: "h", "AI（頼まれた回）": "ar", "AI（自分で動く回）": "as", 仕組み: "s" },
  },
  text: {},
  ...over,
});

function lists(over: Partial<SevenLists>): SevenLists {
  return { ROWS: [], SCREENS: [], ST: [], SCL: {}, XS: [], XOR: [], DMR: [], PA: {}, PV: {}, XPV: {}, ...over };
}

const op = (id: string, cells?: string[]) => ({
  id,
  obj: "物",
  type: "一覧",
  verb: "",
  orig: "",
  via: "全体",
  mid: "",
  status: "",
  cells,
  children: [],
});

const setting = (id: string, who = "運用者") => ({
  id,
  name: `env:${id}`,
  place: "環境",
  scope: "配備全体",
  who,
  entry: "無し",
  kind: "core",
});

const promise = (
  name: string,
  state: "current" | "retired" = "current",
  operations: string[] = [],
  settings: string[] = [],
): Promises[string] => ({ name, state, operations, settings });

test("operations and settings take their promises from the ledger's fields, current promises only", () => {
  const { lists: out } = syncLists(
    lists({
      PA: {
        "A-001": { t: "なし", s: [], w: [] },
        "A-002": { t: "なし", s: [], w: [] },
        "A-003": { t: "未確認", s: [], w: [] },
        "A-004": { t: "未確認", s: [], w: [] },
      },
      ST: [setting("S-001"), setting("S-002"), setting("S-003")],
      PV: {
        "S-001": { t: "あり（親を通して）", p: [] },
        "S-002": { t: "なし", p: [] },
        "S-003": { t: "要らない", p: [] },
      },
    }),
    config(),
    {
      "PRM-10": promise("ten", "current", ["A-001", "A-004"], ["S-001"]),
      "PRM-2": promise("two", "current", ["A-001"], []),
      "PRM-3": promise("gone", "retired", ["A-002"], ["S-002"]),
    },
  );
  assert.deepEqual(out.PA, {
    "A-001": { t: "あり", s: ["PRM-2", "PRM-10"], w: [] },
    "A-002": { t: "なし", s: [], w: [] },
    "A-003": { t: "未確認", s: [], w: [] },
    "A-004": { t: "あり", s: ["PRM-10"], w: [] },
  });
  assert.deepEqual(out.PV, {
    "S-001": { t: "あり（直）", p: ["PRM-10"] },
    "S-002": { t: "なし", p: [] },
    "S-003": { t: "要らない", p: [] },
  });
});

test("promises written into the lists for an operation or a setting stop the sync with the row", () => {
  const ledger = { "PRM-1": promise("kept") };
  assert.throws(
    () => syncLists(lists({ PA: { "A-001": { t: "あり", s: ["PRM-1"], w: [] } } }), config(), ledger),
    /A-001/,
  );
  assert.throws(
    () =>
      syncLists(
        lists({ ST: [setting("S-001")], PV: { "S-001": { t: "あり（直）", p: ["PRM-1"] } } }),
        config(),
        ledger,
      ),
    /S-001/,
  );
});

test("a retired promise leaves the screens and the external lists, and a row it alone held turns to なし", () => {
  const { lists: out, counts } = syncLists(
    lists({
      PV: {
        "S-0001": { t: "あり（親を通して）", p: ["PRM-1"] },
        "S-0002": { t: "あり（直）", p: ["PRM-1", "PRM-2"] },
        "X-01": { t: "あり（親を通して）", p: [] },
      },
      XPV: { "XO-001": { t: "あり（親を通して）", p: ["PRM-1"] } },
    }),
    config(),
    { "PRM-1": promise("old", "retired"), "PRM-2": promise("kept") },
  );
  assert.deepEqual(out.PV!["S-0001"], { t: "なし", p: [] });
  assert.deepEqual(out.PV!["S-0002"], { t: "あり（直）", p: ["PRM-2"] });
  assert.deepEqual(out.PV!["X-01"], { t: "あり（親を通して）", p: [] });
  assert.deepEqual(out.XPV!["XO-001"], { t: "なし", p: [] });
  assert.equal(counts.retired_refs_removed, 3);
});

test("a promise the lists name but the ledger does not hold stops the sync and the page with its id", () => {
  assert.throws(
    () =>
      syncLists(lists({ PV: { "S-001": { t: "あり（直）", p: ["PRM-1", "PRM-7"] } } }), config(), {
        "PRM-1": promise("kept"),
      }),
    /PRM-7/,
  );
  assert.throws(
    () =>
      renderPage(
        "<script>const PA = __PA__;\nconst PN = __PN__;</script>",
        lists({ PA: { "A-001": { t: "あり", s: ["PRM-1", "PRM-7"], w: [] } } }),
        config(),
        { "PRM-1": promise("kept") },
      ),
    /PRM-7/,
  );
});

test("without a ledger the marks in the lists stay as written and the page gives the promises no names", () => {
  const base = lists({ PA: { "A-001": { t: "あり", s: ["PRM-1"], w: [] } } });
  const { lists: out, counts } = syncLists(base, config());
  assert.deepEqual(out.PA, base.PA);
  assert.equal(counts.retired_refs_removed, 0);
  assert.equal(
    renderPage("<script>const PA = __PA__;\nconst PN = __PN__;</script>", out, config()),
    '<script>const PA = {"A-001":{"t":"あり","s":["PRM-1"],"w":[]}};\nconst PN = {"PRM-1":""};</script>',
  );
});

test("each script block of the page names exactly the promises its own lists hold, and a $ in a name reaches the page unchanged", () => {
  const page = renderPage(
    "<p>x</p><script>const PA = __PA__;\nconst PN = __PN__;</script><script>const PV = __PV__;\nconst PN = __PN__;</script>",
    lists({
      PA: { "A-001": { t: "あり", s: ["PRM-2", "PRM-10"], w: [] } },
      PV: { "S-001": { t: "あり（直）", p: ["PRM-3"] } },
    }),
    config(),
    { "PRM-2": promise("two"), "PRM-3": promise("costs $$ and $' and $&"), "PRM-10": promise("ten") },
  );
  const [first, second] = page.split("<script>").slice(1);
  assert.match(first!, /const PN = \{"PRM-2":"two","PRM-10":"ten"\};/);
  assert.match(second!, /const PN = \{"PRM-3":"costs \$\$ and \$' and \$&"\};/);
  assert.throws(() => renderPage("<script>const X = __GONE__;</script>", lists({}), config()), /GONE/);
});

test("the page names a promise by its Japanese sentence in ja, and by name when the ledger has no ja", () => {
  const page = renderPage(
    "<script>const PA = __PA__;\nconst PN = __PN__;</script>",
    lists({ PA: { "A-001": { t: "あり", s: ["PRM-1", "PRM-2"], w: [] } } }),
    config(),
    { "PRM-1": { ...promise("one in English"), ja: "日本語の一" }, "PRM-2": promise("two") },
  );
  assert.match(page, /const PN = \{"PRM-1":"日本語の一","PRM-2":"two"\};/);
});

test("a string in the lists that holds </script> does not close the script it is put in", () => {
  const page = renderPage(
    "<script>const ROWS = __ROWS__;</script>",
    lists({ ROWS: [{ ...op("A-001"), obj: "</script><b>x</b>" }] }),
    config(),
  );
  assert.equal(page.match(/<\/script>/g)!.length, 1);
  assert.match(page, /<\\\/script>/);
});

test("the HTML around the scripts takes the config's text and words, and an unknown slot stops the page", () => {
  const page = renderPage(
    '<title>{{title}}</title><p>{{system}} の関門</p><div>{{text.note}}</div><script>const X = "{{system}}";</script>',
    lists({}),
    config({ text: { note: "<b>出所</b>" } }),
  );
  assert.equal(page, '<title>Sys 物×処理×権限</title><p>Sys の関門</p><div><b>出所</b></div><script>const X = "{{system}}";</script>');
  assert.throws(() => renderPage("<p>{{text.gone}}</p>", lists({}), config()), /text\.gone/);
});

test("the promise parts of the page stay with a promises config and leave without one", () => {
  const html = '<a><!--prm--><b>約束</b><!--/prm--></a><script>const CFG = __CFG__;\nconst H = [<!--prm-->"約束"<!--/prm-->];</script>';
  const on = renderPage(html, lists({}), config());
  assert.equal(on.split("<script>")[0], "<a><b>約束</b></a>");
  assert.match(on, /const H = \["約束"\];/);
  const off = renderPage(html, lists({}), config({ promises: undefined }));
  assert.equal(off.split("<script>")[0], "<a></a>");
  assert.match(off, /"badge":false/);
  assert.match(off, /const H = \[\];/);
});

test("the permission header has one group per actor: as many columns as relations for one that splits, one for one that does not", () => {
  const page = renderPage(
    '<tr><th colspan="{{lead_cols}}"></th>{{actor_heads}}</tr>',
    lists({}),
    config({
      promises: undefined,
      actors: [
        { key: "u", label: "利用者", legend: "", relations: true },
        { key: "rp", label: "RP", legend: "", relations: false },
      ],
      relations: [
        { k: "本", name: "本人" },
        { k: "他", name: "ほかの人" },
      ],
    }),
  );
  assert.deepEqual(
    [...page.matchAll(/<th colspan="(\d+)">([^<]*)</g)].map((m) => [m[1], m[2]!.trim()]),
    [
      ["7", ""],
      ["2", "利用者"],
      ["1", "RP"],
    ],
  );
  assert.match(page, /data-lg="perm rel sym who-u"/);
  assert.match(page, /data-lg="perm sym who-rp"/);
});

test("the permission columns under the groups carry each relation's title, and an actor that does not split gets one column", () => {
  const page = renderPage(
    "<tr>{{perm_columns}}</tr>",
    lists({}),
    config({
      actors: [
        { key: "o", label: "運用者", legend: "", relations: false },
        { key: "u", label: "利用者", legend: "", relations: true },
      ],
      relations: [
        { k: "本", name: "本人の物", title: "本人" },
        { k: "他", name: "ほかの人の物" },
      ],
    }),
  );
  assert.equal(
    page,
    '<tr><th class="c first">–</th><th class="c first" title="本人">本</th><th class="c" title="ほかの人の物">他</th></tr>',
  );
});

test("the page's people filter, label styles and closed words, promise options and setting classes come from the config", () => {
  const cfg = config({
    actors: [{ key: "o", label: "運用者", legend: "", relations: false }, ...config().actors],
    peopleActor: "h",
    promises: { ...config().promises!, notes: { "あり（直）": "直", なし: "無い", 未確認: "まだ" } },
    marks: { 欠け: { tone: "ng", closed: "道が無い。" }, 足した口: {} },
    settingClasses: [{ name: "入口", note: "道を変える", style: "color:red" }],
  });
  const base = lists({
    ROWS: [
      { ...op("A-001"), label: "欠け" },
      { ...op("A-002", Array<string>(17).fill("可")), label: "足した口", status: "上流から" },
    ],
  });
  const page = renderPage(
    "<p>{{people_actor}}|{{label_options}}|{{label_styles}}|{{promise_options}}|{{promise_legend}}|{{class_styles}}|{{class_options}}</p><script>const PERM = __PERM__;\nconst LABELS = __LABELS__;\nconst CLS = __CLS__;</script>",
    complete(base, cfg),
    cfg,
  );
  assert.equal(
    page,
    "<p>人|<option>欠け</option><option>足した口</option>|.st-欠け{color:var(--ng);background:var(--ng-bg)}|<option>あり</option><option>なし</option><option>未確認</option>|<li><b>あり（直）</b>: 直</li><li><b>なし</b>: 無い</li><li><b>未確認</b>: まだ</li>|.cl-1{color:red}|<option>入口</option></p>" +
      '<script>const PERM = {"firsts":[0,1,6,11,16],"human":[1,6]};\nconst LABELS = {"欠け":{"tone":"ng","closed":"道が無い。"},"足した口":{}};\nconst CLS = ["入口"];</script>',
  );
  assert.throws(() => complete(lists({ ROWS: [{ ...op("A-001"), label: "知らない札" }] }), cfg), /A-001 has label 知らない札/);
  assert.throws(
    () => complete(lists({ ROWS: [{ ...op("A-001"), label: "足した口" }] }), cfg),
    /A-001 has no permission cells, and label 足した口 has no words/,
  );
});

test("without marks or setting classes in the config, the page keeps the two closed labels and the four setting classes", () => {
  const cfg = config({ labels: { ...config().labels, closedMissing: "無い。", closedInternal: "内部。" } });
  const page = renderPage(
    "<p>{{class_options}}</p><script>const LABELS = __LABELS__;</script>",
    lists({}),
    cfg,
  );
  assert.equal(
    page,
    '<p><option>①入口</option><option>②結果</option><option>③つなぎ先</option><option>④土台</option></p><script>const LABELS = {"実装なし（機能の欠け）":{"tone":"ng","closed":"無い。"},"内部のきっかけで動く":{"tone":"cond","closed":"内部。"}};</script>',
  );
  const out = complete(lists({ ROWS: [op("A-001"), { ...op("A-002"), status: "内部のきっかけで動く" }] }), cfg);
  assert.deepEqual(
    out.ROWS.map((row) => [row.label, row.status]),
    [
      [undefined, ""],
      ["内部のきっかけで動く", ""],
    ],
  );
  assert.throws(
    () => complete(lists({ ROWS: [op("A-001")] }), config({ labels: { ...cfg.labels, closedMissing: undefined } })),
    /A-001 has no permission cells/,
  );
});

test("a row with no permission cells and no label stops the build when it carries only a status", () => {
  assert.throws(
    () => complete(lists({ ROWS: [{ ...op("A-001"), status: "呼ぶ先 未確認" }] }), config()),
    /A-001 has no permission cells and no label, only status 呼ぶ先 未確認/,
  );
});

test("a part marked with a text key stays only when the config's text holds that key, and the no-path legend shows only when a cell is 口無し", () => {
  const html = "<a><!--?ent_legend--><b>{{text.ent_legend}}</b><!--/?ent_legend-->{{ent_head}}{{no_path_legend}}</a>";
  const off = renderPage(html, complete(lists({}), config()), config());
  assert.equal(off, "<a><th>入口・札</th></a>");
  const rows = [{ ...op("A-001", Array<string>(16).fill("可")), children: [{ kind: "道", name: "x", cells: ["口無し"] }] }];
  const on = renderPage(html, complete(lists({ ROWS: rows }), config()), config({ text: { ent_legend: "札" } }));
  assert.match(on, /^<a><b>札<\/b><th>入口・札 <button [^>]*data-lg="ent"[^>]*>\?<\/button><\/th><li><span class="chip v-口無し">/);
});

test("lists that leave out the derived and the linking lists get them built from the main lists or left empty", () => {
  const out = complete(
    lists({
      PA: undefined,
      PV: undefined,
      XPV: undefined,
      ROWS: [
        { ...op("A-001", ["可"]), children: [{ kind: "API の道", name: "GET /x", cells: ["可"] }] },
        { ...op("A-002"), verb: "送る", status: "実装なし（機能の欠け）" },
      ],
      SCREENS: [{ id: "S-0001", kind: "画面", surface: "web", name: "枠", parent: null, ops: ["A-001"] }],
      XS: [
        {
          id: "X-01",
          name: "外",
          kind: "外部の相手",
          dir: "出る",
          uses: [],
          auth: [],
          who: [],
          settings: [],
          parents: [],
        },
      ],
    }),
    config(),
  );
  assert.deepEqual(out.OPSCR, { "A-001": ["S-0001"] });
  assert.deepEqual(out.SCN, { "S-0001": "枠" });
  assert.deepEqual(out.XN, { "X-01": "外" });
  assert.deepEqual(out.OPN, { "A-001": "物 / 一覧", "A-002": "物 / 送る" });
  assert.deepEqual([out.ROWS[1]!.label, out.ROWS[1]!.status], ["実装なし（機能の欠け）", ""]);
  assert.deepEqual(out.SUM, {
    parents: 2,
    labels: { "実装なし（機能の欠け）": 1 },
    entries: 1,
    kinds: { "API の道": 1 },
    cells: { 可: 1 },
    diff_parents: 0,
  });
  assert.deepEqual([out.PA, out.GATE, out.CHECK, out.XO, out.TJ, out.OV], [{}, {}, {}, {}, [], []]);
});

test("the template built from small lists without promises fills every slot and leaves no promise column", () => {
  const page = renderPage(
    readFileSync(TEMPLATE, "utf8"),
    complete(lists({ ROWS: [op("A-001", Array<string>(16).fill("可"))] }), config()),
    config({
      promises: undefined,
      text: Object.fromEntries(
        [...readFileSync(TEMPLATE, "utf8").matchAll(/\{\{text\.([a-z_]+)\}\}/g)].map((m) => [m[1], ""]),
      ),
    }),
  );
  assert.doesNotMatch(page, /__[A-Z_]+__|\{\{|<!--\/?(prm|\?[a-z_]+)-->/);
  assert.doesNotMatch(page, /id="prmf"|id="spr"|id="stpr"|id="xpr"/);
  assert.doesNotMatch(page, /約束|promise|台帳|ledger|PRM-/i);
});

const templateTexts = (html: string): Record<string, string> =>
  Object.fromEntries([...html.matchAll(/\{\{text\.([a-z_]+)\}\}/g)].map((m) => [m[1], ""]));

test("the promise legends and the screens' source come from the promises config, never from the page texts or the screens", () => {
  const html = readFileSync(TEMPLATE, "utf8");
  const legends = { source: "SRC-L", settings: "ST-L", external: "X-L", externalOps: "XO-L", screens: "SCR-L" };
  const stale = { prm_source: "OLD", st_promise: "OLD", x_promise: "OLD", xo_promise: "OLD" };
  const page = renderPage(
    html,
    complete(lists({ ROWS: [op("A-001", Array<string>(16).fill("可"))] }), config()),
    config({
      promises: { idPattern: "PRM-\\d+", text: legends },
      text: { ...templateTexts(html), ...stale },
      screens: { gloss: {}, promiseSource: "OLD" } as Config["screens"],
    }),
  );
  for (const legend of ["SRC-L", "ST-L", "X-L", "XO-L"]) assert.equal(page.split(legend).length, 2, legend);
  assert.match(page, /"badge":\{"label":"約束","source":"SCR-L","notes":\{\}\}/);
  assert.match(page, /id="prmf"/);
  assert.doesNotMatch(page, /OLD/);
  const off = renderPage(
    html,
    complete(lists({ ROWS: [op("A-001", Array<string>(16).fill("可"))] }), config()),
    config({ promises: undefined, text: templateTexts(html) }),
  );
  assert.doesNotMatch(off, /SRC-L|SCR-L|"source"/);
});

test("a promises config without the screens' source stops the page instead of showing undefined", () => {
  const promises = { idPattern: "PRM-\\d+", text: { source: "", settings: "", external: "", externalOps: "" } };
  assert.throws(
    () => renderPage("<script>const CFG = __CFG__;</script>", lists({}), config({ promises } as Partial<Config>)),
    /promises\.text\.screens/,
  );
});

test("a promise legend asked for outside the promise parts of the page names the missing key", () => {
  assert.throws(
    () => renderPage("<p>{{promises.settings}}</p>", lists({}), config({ promises: undefined })),
    /\{\{promises\.settings\}\}/,
  );
});

const step = (id: string, refs: Partial<Step> = {}): Step => ({
  id,
  stage: "物×処理",
  who: "人",
  proof: "prod",
  ops: [],
  screens: [],
  settings: [],
  ext: [],
  xops: [],
  dm: [],
  ...refs,
});

const known = (): SevenLists =>
  lists({
    ROWS: [op("A-001", ["該当しない", "可", ...Array<string>(14).fill("断")])],
    ST: [setting("S-001"), setting("S-002", "組織の管理者")],
    PV: { "S-001": { t: "なし", p: [] }, "S-002": { t: "なし", p: [] } },
    SCREENS: [{ id: "S-0001", kind: "画面", surface: "web", name: "枠", parent: null }],
    XS: [
      { id: "X-01", name: "外", kind: "外部の相手", dir: "出る", uses: [], auth: [], who: [], settings: [], parents: [] },
    ],
    XOR: [
      {
        id: "XO-001",
        system: "X-01",
        system_name: "外",
        object: "物",
        verb: "読む",
        tool: "",
        gate: "",
        external_gate: "",
        destination: "",
        a_ops: [],
        certainty: "確か",
      },
    ],
    DMR: [{ id: "t", did: "D-001", kind: "専用の列", ncol: 1, pk: [], ms: [], rels: [], skip: [], src: [], pg: [], gap: [] }],
  });

test("a step that names a row of each list passes the sync and reaches the page", () => {
  const goals = [
    {
      id: "T-01",
      steps: [
        step("T-01-1", {
          ops: ["A-001"],
          screens: ["S-0001"],
          settings: ["S-001"],
          ext: ["X-01"],
          xops: ["XO-001"],
          dm: ["D-001"],
          rel: "持",
        }),
      ],
    },
  ];
  const { lists: out } = syncLists({ ...known(), TJ: goals }, config());
  assert.equal(
    renderPage("<script>const TJ = __TJ__;</script>", out, config()),
    `<script>const TJ = ${JSON.stringify(goals)};</script>`,
  );
});

test("a step that names a row no list holds, repeats an id, or carries an unknown proof stops the sync with the step", () => {
  for (const [list, ref] of [
    ["ops", "A-999"],
    ["screens", "S-9999"],
    ["settings", "S-999"],
    ["ext", "X-99"],
    ["xops", "XO-999"],
    ["dm", "D-999"],
    ["screens", "S-001"],
  ] as const) {
    assert.throws(
      () => syncLists({ ...known(), TJ: [{ id: "T-01", steps: [step("T-01-1", { [list]: [ref] })] }] }, config()),
      new RegExp(`T-01-1 names ${ref}`),
    );
  }
  assert.throws(
    () => syncLists({ ...known(), TJ: [{ id: "T-01", steps: [step("T-01-1"), step("T-01-1")] }] }, config()),
    /T-01-1 twice/,
  );
  assert.throws(
    () => syncLists({ ...known(), TJ: [{ id: "T-01", steps: [step("T-01-1", { proof: "maybe" })] }] }, config()),
    /T-01-1 has proof maybe/,
  );
});

test("a step whose actor the permission table does not allow, or whose stage, actor, relation or prerequisite is unknown, stops the sync with the step", () => {
  const sync = (steps: Step[], needs?: string[]) => () =>
    syncLists({ ...known(), TJ: [{ id: "T-01", needs, steps }] }, config());
  assert.doesNotThrow(sync([step("T-01-1", { ops: ["A-001"], rel: "持" })]));
  assert.throws(sync([step("T-01-1", { ops: ["A-001"], rel: "作" })]), /T-01-1 names A-001, which does not allow 人/);
  for (const who of ["管理者", "AI（頼まれた回）", "AI（自分で動く回）", "仕組み"]) {
    assert.throws(
      sync([step("T-01-1", { ops: ["A-001"], who, rel: "作" })]),
      new RegExp(`T-01-1 names A-001, which does not allow ${who}`),
    );
  }
  assert.doesNotThrow(() =>
    syncLists(
      {
        ...known(),
        ROWS: [op("A-001", [...Array<string>(15).fill("断"), "可"])],
        TJ: [{ id: "T-01", steps: [step("T-01-1", { ops: ["A-001"], who: "仕組み" })] }],
      },
      config(),
    ),
  );
  assert.throws(sync([step("T-01-1", { ops: ["A-001"] })]), /T-01-1 names A-001 without rel/);
  assert.throws(sync([step("T-01-1", { ops: ["A-001"], rel: "作持" })]), /T-01-1 has rel 作持/);
  assert.throws(sync([step("T-01-1", { ops: ["A-001"], who: "運用者" })]), /T-01-1 is the operator's step but names A-001/);
  assert.throws(
    () =>
      syncLists(
        {
          ...known(),
          ROWS: [op("A-001", ["可", "可", "可"])],
          TJ: [{ id: "T-01", steps: [step("T-01-1", { ops: ["A-001"], rel: "持" })] }],
        },
        config(),
      ),
    /A-001 has 3 permission cells, not 16/,
  );
  assert.doesNotThrow(sync([step("T-01-1", { settings: ["S-001"], who: "運用者" })]));
  const shared = (): SevenLists => ({ ...known(), ST: [setting("S-001"), setting("S-002", "組織の管理者・運用者")] });
  assert.doesNotThrow(() =>
    syncLists({ ...shared(), TJ: [{ id: "T-01", steps: [step("T-01-1", { settings: ["S-002"], who: "運用者" })] }] }, config()),
  );
  assert.throws(
    () =>
      syncLists(
        { ...known(), ST: [setting("S-001"), setting("S-002", "組織の管理者・本人")], TJ: [{ id: "T-01", steps: [step("T-01-1", { settings: ["S-002"], who: "運用者" })] }] },
        config(),
      ),
    /T-01-1 is 運用者's step but S-002 is set by 組織の管理者・本人/,
  );
  assert.throws(
    sync([step("T-01-1", { settings: ["S-002"], who: "運用者" })]),
    /T-01-1 is 運用者's step but S-002 is set by 組織の管理者/,
  );
  assert.throws(sync([step("T-01-1", { stage: "段 1" })]), /T-01-1 has stage 段 1/);
  assert.throws(sync([step("T-01-1", { who: "本人" })]), /T-01-1 has who 本人/);
  assert.throws(sync([step("T-01-1", { who: "toString" })]), /T-01-1 has who toString/);
  assert.throws(sync([step("T-01-1", { rel: "所" })]), /T-01-1 has rel 所/);
  assert.throws(sync([step("T-01-1")], ["T-09"]), /T-01 needs T-09/);
});

test("the steps check reads the permission columns from the config's actors, not from a fixed layout", () => {
  const cfg = config({
    actors: [
      { key: "u", label: "利用者", legend: "", relations: true },
      { key: "rp", label: "RP", legend: "", relations: false },
    ],
    relations: [
      { k: "本", name: "本人" },
      { k: "他", name: "ほかの人" },
    ],
    steps: { stages: ["物×処理"], proofs: { prod: ["", ""] }, who: { 利用者: "u", RP: "rp" } },
  });
  const base = { ...known(), ROWS: [op("A-001", ["可", "断", "可"])] };
  const run = (s: Step) => () => syncLists({ ...base, TJ: [{ id: "T-01", steps: [s] }] }, cfg);
  assert.doesNotThrow(run(step("T-01-1", { who: "利用者", rel: "本", ops: ["A-001"] })));
  assert.throws(run(step("T-01-1", { who: "利用者", rel: "他", ops: ["A-001"] })), /does not allow 利用者/);
  assert.doesNotThrow(run(step("T-01-1", { who: "RP", ops: ["A-001"] })));
});

test("a config that gives the operator its own column builds 17 cells and checks operator steps against that column and the settings it sets", () => {
  const base = config();
  const cfg = config({
    actors: [{ key: "op", label: "運用者", legend: "", relations: false }, ...base.actors],
    steps: { ...base.steps, who: { ...base.steps.who, 運用者: "op" } },
    promises: undefined,
  });
  assert.equal(cellLayout(cfg).count, 17);
  const run = (cells: string[], s: Step) => () =>
    syncLists({ ...known(), ROWS: [op("A-001", cells)], TJ: [{ id: "T-01", steps: [s] }] }, cfg);
  const opAllows = ["可", ...Array<string>(16).fill("断")];
  assert.doesNotThrow(run(opAllows, step("T-01-1", { who: "運用者", ops: ["A-001"], settings: ["S-001"] })));
  assert.throws(
    run(["断", ...Array<string>(16).fill("可")], step("T-01-1", { who: "運用者", ops: ["A-001"] })),
    /T-01-1 names A-001, which does not allow 運用者/,
  );
  assert.throws(
    run(opAllows, step("T-01-1", { who: "運用者", settings: ["S-002"] })),
    /T-01-1 is 運用者's step but S-002 is set by 組織の管理者/,
  );
  assert.throws(run(Array<string>(16).fill("可"), step("T-01-1", { who: "運用者", ops: ["A-001"] })), /has 16 permission cells, not 17/);
  const head = renderPage("<tr>{{actor_heads}}</tr>", lists({}), cfg);
  const groups = [...head.matchAll(/<th colspan="(\d+)">([^<]*)</g)].map((m) => [m[1], m[2]!.trim()]);
  assert.deepEqual(groups[0], ["1", "運用者"]);
  assert.equal(groups.reduce((n, g) => n + Number(g[0]), 0), 17);
});

test("the build command makes the same index.html twice from the same template, lists, config and ledger", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "build-"));
  try {
    writeFileSync(join(dir, "config.json"), JSON.stringify(config({ promises: undefined, text: templateTexts(readFileSync(TEMPLATE, "utf8")) })));
    writeFileSync(join(dir, "lists.json"), JSON.stringify(lists({ ROWS: [op("A-001", Array<string>(16).fill("可"))] })));
    // 2 回目は時刻の帯と cwd を変える（入力の外のものが頁に入れば違いが出る）
    const runs: [string, string, string][] = [["a", process.cwd(), "UTC"], ["b", dir, "Pacific/Kiritimati"]];
    const pages = runs.map(([out, cwd, tz]) => {
      execFileSync(process.execPath, [join(process.cwd(), "build.ts"), "--config", join(dir, "config.json"), "--lists", join(dir, "lists.json"), "--out", join(dir, out)], {
        cwd,
        env: { ...process.env, TZ: tz },
      });
      return readFileSync(join(dir, out, "index.html"), "utf8");
    });
    assert.ok(pages[0]!.includes("A-001"));
    assert.equal(pages[1], pages[0]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
