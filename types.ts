// 要件 7 覧の頁に入れるデータと設定の形。頁の雛形 page.html はこの形だけを読む。
// 鍵の名（ROWS・ST など）は雛形の差し込み口 __ROWS__ などの名と同じ。

/** 物×処理×権限の権限のマスの値（決まりの表 13）。 */
export type Cell = "可" | "断" | "条件つき" | "該当しない" | "口無し" | "未確認" | "入口で違う";

/** 子の行（入口 1 つ）。cells の長さは設定の actors から決まる数（関係で割る誰は relations の数、割らない誰は 1）。 */
export type Entry = {
  kind: string;
  name: string;
  cells?: string[];
  deny?: string;
  /** 親と値が違うマスの位置。頁はこの位置のマスだけ子の行に出す */
  show?: number[];
  showDeny?: boolean;
  at?: string[];
  why?: string;
  cond?: string;
  doubt?: string;
  from?: string;
  fromVerb?: string;
  movedFrom?: string;
  /** 設定の labels.added の札を付ける */
  added?: boolean;
  [field: string]: unknown;
};

/** 親の行（操作 1 つ）。id は A- で始める（設定・外部の欄から表へ結ぶとき、A- で始まる id だけを結びにする）。 */
export type Operation = {
  id: string;
  obj: string;
  type: string;
  verb: string;
  orig: string;
  via: string;
  mid: string;
  label?: string;
  status: string;
  note?: string;
  at?: string[];
  cells?: string[];
  deny?: string;
  children: Entry[];
};

export type Screen = {
  id: string;
  kind: string;
  surface: string;
  name: string;
  parent: string | null;
  reach?: string | null;
  root?: string | null;
  file?: string | null;
  direct?: string | null;
  show_when?: string[];
  opens?: string[];
  ops?: string[];
  dest?: { t: string; what: string; at?: string } | null;
};

export type Setting = {
  id: string;
  name: string;
  place: string;
  scope: string;
  who: string;
  entry: string;
  kind: string;
  default?: string;
  effect?: string;
  reader?: string;
  parent?: string | null;
};

/** 設定の効き先（決まりの設定 15）。c は「①入口」「②結果」「③つなぎ先」「④土台」のどれか、s は「確か」か「見込み」。 */
export type SettingClass = { c: string; s: string; n?: number; w?: string };

export type ExternalSystem = {
  id: string;
  name: string;
  kind: string;
  dir: string;
  uses: string[];
  auth: string[];
  who: string[];
  settings: string[];
  parents: string[];
  links?: Array<{ id: string; 段: string; 親?: string }>;
  word_only?: string[];
  fail?: { look: string; what: string } | null;
  exits?: Array<{ entry: string; at: string }>;
  outside?: Array<{ entry: string; why: string; at: string }>;
  note?: string;
};

export type ExternalOp = {
  id: string;
  system: string;
  system_name: string;
  object: string;
  verb: string;
  tool: string;
  /** 自分の側の関門（頁の見出しは「<system> の関門」） */
  gate: string;
  external_gate: string;
  destination: string;
  a_ops: string[];
  certainty: string;
  note?: string;
};

export type Relation = {
  sym: string;
  to: string;
  via: string;
  cf?: "decl" | "code";
  jn?: string;
  why?: string;
  at?: string;
};

export type Table = {
  /** 表の名 */
  id: string;
  /** D-001 の形の番号 */
  did: string;
  kind: string;
  ncol: number;
  pk: string[];
  ms: string[];
  rels: Relation[];
  skip: string[];
  src: string[];
  pg: string[];
  gap: string[];
  [field: string]: unknown;
};

export type TableUse = { o: string[]; m: string[]; c: number; e: number; x: boolean; u: string };

export type StepRefs = Record<"ops" | "screens" | "settings" | "ext" | "xops" | "dm", string[]>;
export type Step = {
  id: string;
  stage: string;
  who: string;
  rel?: string;
  provider?: string;
  does?: string;
  proof: string;
} & StepRefs;
export type Goal = {
  id: string;
  goal?: string;
  checked?: string;
  source?: string;
  needs?: string[];
  steps: Step[];
  example?: { question: string; answer: string[] };
};

/** 約束の印。PA は操作、PV は画面・設定・外部システム、XPV は外部の物×処理に付ける。 */
export type Mark = { t: string; p: string[] };
export type OpMark = { t: string; s: string[]; w: string[] };

export type Summary = {
  parents: number;
  labels: Record<string, number>;
  entries: number;
  kinds: Record<string, number>;
  cells: Record<string, number>;
  diff_parents: number;
};

export type SevenLists = {
  // 7 覧の本体。どのシステムでも要る
  ROWS: Operation[];
  SCREENS: Screen[];
  ST: Setting[];
  SCL: Record<string, SettingClass>;
  XS: ExternalSystem[];
  XOR: ExternalOp[];
  DMR: Table[];
  TJ?: Goal[];
  outside?: Array<{ at: string; [field: string]: unknown }>;
  notes_at?: Array<{ note: number; at: string[] }>;
  // 約束の印。台帳が無いシステムでは省いてよい
  PA?: Record<string, OpMark>;
  PV?: Record<string, Mark>;
  XPV?: Record<string, Mark>;
  // 結びと突き合わせ。省くと空として扱う
  /** 子の行（"A-001#1" の形）→ 効く設定の id */
  GATE?: Record<string, string[]>;
  /** 効く設定の id → 札の中身 */
  GN?: Record<string, { n: string; w?: string; b?: string; s?: string; e?: string }>;
  /** ①入口の設定の id → 絞る子の行 */
  GPID?: Record<string, string[]>;
  /** 操作 → 呼ぶ外部システムの id */
  OPEXT?: Record<string, string[]>;
  /** 操作 → 記録する表 [D の id, 表の名, 確か=1・見込み=0] */
  OPDM?: Record<string, Array<[string, string, number]>>;
  /** 表の名 → 使う操作 */
  DMOP?: Record<string, TableUse>;
  /** 画面一覧の「表との突き合わせ」 */
  CHECK?: Record<string, Array<Record<string, unknown>>>;
  /** 設定の重なり・同じ置き場の 2 つの口・読めなかったもの */
  OV?: Array<{ names: string[]; order?: string; how?: string }>;
  SP?: Array<{ names: string[]; how?: string }>;
  UR?: Array<{ name: string; why: string }>;
  /** 外部システムの一覧に載らない出口 */
  XO?: { not_listed?: unknown[]; dynamic?: unknown[]; unlinked_parents?: string[] };
  // 省くと台本が上の覧から作る
  SUM?: Summary;
  OPSCR?: Record<string, string[]>;
  SCN?: Record<string, string>;
  XN?: Record<string, string>;
  OPN?: Record<string, string>;
};

/** 権限の列の「誰」。relations が true なら関係（作・持など）の数だけ列を割り、false なら 1 列。 */
export type Actor = { key: string; label: string; legend: string; relations: boolean };

export type Label = { tone?: string; closed?: string };

export type SettingClassDef = { name: string; note: string; style: string };

export type Config = {
  /** 製品の名。凡例の文の {{system}} と、外部の物×処理の「<system> の関門」に入る */
  system: string;
  /** 頁の title */
  title: string;
  /** URL of the published seven-lists page (ends with /). When set, each ID in the QA files gets a "Page:" line that links to its row there */
  page?: string;
  /** English names (without .md) for the QA files of objects (permissions/) and screen surfaces (screens/) whose own names would make a non-English file name. Two objects (or two surfaces) may not share a value, and a value may not be another object's own file name. The key is the object or surface name as written in the lists */
  fileNames?: Record<string, string>;
  actors: Actor[];
  peopleActor?: string;
  /** 物との関係の列。name は凡例、title は列の見出しに指を置いたときの文（無ければ name） */
  relations: Array<{ k: string; name: string; title?: string }>;
  /** 約束の台帳を使うとき置く。無ければ頁に約束の列も絞り込みも出さない */
  promises?: {
    idPattern: string;
    notes?: Record<string, string>;
    /** 約束の凡例の HTML。source は権限の表、settings・external・externalOps は設定・外部・外部の物×処理、screens は画面の木の印の出所 */
    text: { source: string; settings: string; external: string; externalOps: string; screens: string };
  };
  marks?: Record<string, Label>;
  settingClasses?: SettingClassDef[];
  /** 子の行を押したときに開く欄。from は「from（fromVerb）」、yesNo は真偽を語にする */
  detail: Array<{ k: string; label: string; code?: boolean; yesNo?: [string, string] }>;
  labels: {
    /** 頁の頭の「可のマス」などの後ろに付ける、数えた入口の説明 */
    cells: string;
    closedInternal?: string;
    closedMissing?: string;
    added: string;
    dmColumn: string;
    dmCross: string;
    tenant?: string;
  };
  screens: { gloss: Record<string, string> };
  dmKinds: string[];
  steps: {
    stages: string[];
    /** 確かめの語 → [札の class, 札の文] */
    proofs: Record<string, [string, string]>;
    /** 段の「誰が」→ 権限の列の actors の key。null は権限の列を持たない誰（運用者など） */
    who: Record<string, string | null>;
  };
  /** 凡例と頭の文（HTML）。雛形の {{text.<鍵>}} に入る */
  text: Record<string, string>;
};

/** 約束の台帳。鍵が _ で始まるものは読まない。 */
export type Promises = Record<
  string,
  { name: string; ja?: string; state: string; operations?: string[]; settings?: string[]; [field: string]: unknown }
>;

export type OpsSource = { field: string } | { map: string; field?: string } | { inverse: string };

export type LinkList = {
  name: string;
  items: string;
  ops: OpsSource[];
  places: string[];
  alias?: string;
};

export type LinksConfig = {
  words: { promise: string; nonfunctional: string };
  data: { lists: string[]; steps?: string };
  promises: { file: string; key: string; from: string; outside: string[] };
  nonfunctional: { file: string; key: string; manual: string };
  // 約束を付けないと決めた行（7 覧の行か非機能の id）と理由。載せた行は穴に数えない
  settled?: { file: string; key: string; reason: string };
  lists: LinkList[];
  routes: { file: string; line: string; list: string; field: string; parts: string[] };
  /** Another system's table of its routes and the promises that hold them ({source: {repo, commit}, routes: {"<METHOD> <path>": {promises: [...]}}}).
   * A route that matches a key with at least one promise is not a hole, and a row of the route list all of whose routes match is not a hole; both are counted on their own line, as promises of the other system and not of this one.
   * `path` (and `method`, when given) name the parts of routes.parts to compare; ":name" segments match whatever their names. Without `method`, any method of the path matches */
  upstream?: { file: string; path: string; method?: string };
  places: { extensions: string[]; names: string[] };
  /** The most holes the system may have (links.ts --holes). Rows without a promise, routes without a row or a promise, and nonfunctional rows without a check are counted; nonfunctional rows with only manual checks are not */
  holesMax?: number;
};

/** 試験の一覧の取り方。命令はシステムの木の根で、shell を通さずに走らせる。 */
export type DriftRunner = {
  list: string[];
  /** 回らない（skip・ignore の）試験の一覧を出す命令 */
  ignored: string[];
  /** 一覧の行から試験の名前を取る正規表現。1 つ目の組が名前 */
  line: string;
};

export type DriftConfig = {
  /** 出力に出すシステムの名前 */
  name: string;
  /** links.ts の設定（この file からの道）。7 覧の file・要件詳細・経路をそこから読む。省くと (d)・(f)・経路は見ない（約束が自分の文と番号を持ち、経路の無い道具の形） */
  links?: string;
  /** ledger の runners.json の名前ごとの一覧の取り方 */
  runners: Record<string, DriftRunner>;
  /** 回らない試験の呼び名（食い違いの文に出る） */
  skipped: string;
  /** 台帳の from にだけ在り、要件詳細の from には書かない由来の頭 */
  ledgerOnly: string[];
  /** synced の後の commit を並べる道。省くと synced と (3) を見ない（PR ごとの照らしは drift.ts --pr に任せる）。1 つなら file の名前はこの道を除いて出し、配列なら木の根からの道で出す */
  code?: string | string[];
  /** --new-out の Markdown に出す、結ばれていないものの直し方の在りか */
  howto: string;
  /** 約束からたどれない経路の出し方。count は件数だけ出し、結ばれていないものの合計に入れない。既定は all */
  newRoutes?: { show: "all" | "count" };
  /** text_sha256 を取る要件詳細の欄。どれか 1 つと合えば同じとみなす。--hashes は先頭の欄で出す。既定は ["ja"]。英語を元にする移りの間は ["en", "ja"] */
  textLang?: ("ja" | "en")[];
  /** 結ばれていないものの種類ごとの上限。超えた種類は食い違いになり、exit 1。省いた種類は数えるだけ */
  unboundMax?: { tests?: number; routes?: number; commits?: number };
};

/** follow.ts（drift.ts --pr）の設定。システムの repo の .vicara/follow.json。文字列の $0 は変わった file の道、$1 からは code の組 */
export type FollowConfig = {
  /** fail: 抜けがあれば 1 で終わる。list: 並べるだけで 0 */
  mode: "fail" | "list";
  /** 台帳の folder（木の根から）。既定は .vicara/ledger */
  ledger?: string;
  /** true: 枝の両側で有効な約束の文（台帳の欄か、台帳の外の変わった JSON の file にある detail の番号の行の ja・en・text）が変わったのに、的（mutations.json）で結ばれた file が 1 つも変わっていなければ、その約束を抜けとする（名は約束の番号、No-Change の種類は code）。的の無い約束は見ない。既定は false */
  textNeedsCode?: boolean;
  /** true: 枝の両側で有効な約束の文（textNeedsCode と同じ数え方）が変わったのに、その約束の的（mutations.json の promise がその番号の行。file の中の順は数えない）が両側で同じなら、その約束を抜けとする（名は約束の番号、No-Change の種類は target）。どちらの側にも的の無い約束は見ない。既定は false */
  textNeedsTarget?: boolean;
  /** 頁の file の道の正規表現。枝の両側で有効な約束の文（textNeedsCode と同じ数え方）が変わったのに、その番号を書いた頁（枝の先で、どれかの型に当たる file）が 1 つも変わっていなければ、その約束を抜けとする（名は約束の番号、No-Change の種類は page）。番号を書いた頁の無い約束は見ない。どの file にも当たらない型は設定の間違い。無ければ見ない */
  textNeedsPage?: string[];
  /** true: 枝の先の mutations.json の的のうち、file を枝が変えたもの（mutations.json が変われば全部）の file が無いか find が 1 回でなければ、その的の約束を抜けとする（種類は find。No-Change では通らない）。既定は false */
  targetsFindOnce?: boolean;
  /** runner の名ごとの設定。あれば、枝の先の tests.json の試験のうち、file を枝が変えたものが、その file にもう宣言されていないか飛ばす印が付いていれば、その試験を抜けとする（名は試験の番号 TST-…、種類は test。No-Change では通らない）。name: tests.json の試験の名を読む正規表現（題の組 (?<title>…) を持つ）、file: 試験の file の道（name の組を $1… で使う）、declared: 生きた宣言の行の正規表現（{{title}} が題に替わる。題の " や \\ を逃がした形も当てる）、skip: 飛ばす印の正規表現（宣言の行かその 1 行上に当たれば飛ばしている）。file の文だけを読むので、マクロが作る試験や file の外の設定で飛ばす試験は見えない。無ければ見ない */
  testsStillRun?: Record<string, { name: string; file: string; declared: string; skip: string }>;
  /** 変わった file を上から当て、最初に当てはまった 1 つだけを使う */
  units: FollowUnit[];
};
export type FollowUnit = {
  /** 見るコードの道の正規表現 */
  code: string;
  /** 出力と No-Change の行に使う名。同じ名の file は 1 つにまとめる */
  name: string;
  /** この file が枝の先に在るときだけ当てはめる */
  ifFile?: string;
  /** この正規表現に合う行から始まる項目を試験とみる。項目は開いた "{" がすべて閉じる行まで、"{" を開かないなら ";" で終わる最初の行まで。試験の項目を除いて枝の両側で同じなら、その file は見ない（例 Rust の ^#\[cfg\((?:all\()?test[,)]） */
  testFrom?: string;
  needs: FollowNeeds;
};
export type FollowNeeds = {
  /** any: どの約束でもよい。targets: 的（mutations.json）でその file と結ばれた約束。part は約束をまとめる欄の名（例 module）。
   *  named: in の file（$0・$1… を使える）に番号が書いてある約束 */
  promise?: { by: "any" | "targets"; part?: string } | { by: "named"; in: string };
  /** どれか 1 つの file で、at の配列の、where（欄の値がその値か、その値を含む配列）に合う行が変わればよい */
  requirement?: { file: string; at: string; where?: Record<string, string> }[];
  /** 変わった file の道の正規表現。全部に、当たる file が要る */
  page?: string[];
};
