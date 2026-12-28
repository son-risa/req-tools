<!-- source: ledger.md@0ff2d6047368 -->
# 台帳の形

台帳（各 repo の `.vicara/ledger/`）は、約束ごとに、それを確かめる試験と、その試験を赤にするはずの変異を結ぶ。いまの repo は 3 つの系統の形で書いている。この頁は、全 repo が共にする小さな芯を決め、残りは系統ごとの拡張として任せる。`ledger.ts` は台帳が芯からどれだけ離れているかを数える。足りない所で build が落ちるのは、build が `--max` で上限を決めたときだけ。

## 芯

### 約束の番号
- 約束の番号は `PRM-<数>` で、1 つの repo の中で重ならない。番号は振り直さず、引退した番号も使い回さない。
- repo の間では番号が重なる。ほかの repo の約束を指すときは `<repo>:PRM-<数>` と書く（例 `rust-idp:PRM-5`）。
- `_` で始まる鍵（`_schema`・`_why` など）は file についての注記で、約束ではない。

### 状態
- `state` は `active`・`retired`・`candidate` のどれか。
- `current` は `active` として読む（いまの台帳のために残す別名）。新しい台帳は `active` と書く。

### 約束の本文
約束は本文を次の 2 つの形のどちらか 1 つで持つ。両方は持たない。

| 形 | 欄 | 使う台帳 |
|---|---|---|
| 直書き | 約束の中に `en`（元）と `ja`（その訳）。`name` は `en` として、`text` は `en` を足す前の本文として読む | 本文が台帳にだけある台帳 |
| 要件詳細 | `detail`（`en` と `ja` を持つ要件詳細の行の id）と `text_sha256`（その行の本文の sha256。改行を LF にそろえ、前後の空白を除いてから取り、16 進 64 字） | req-tools の 7 覧で作る台帳 |

`drift.ts` は `text_sha256` を、システムの `drift.json` の `textLang` に挙げた行の本文と照らす（既定は `["ja"]`）。標準は `["en"]`。`text_sha256` をまだ持たない台帳は、最初の hash を足す前に `["en"]` にする。

要件詳細の形の約束は、`text`・`en`・`ja` を合わせて持たない。本文の元を 1 つにするため。`drift.ts` は `text` を持つ有効な要件詳細の約束を食い違いに出す。`ledger.ts` は両方の形を持つ約束を「両方」に数える。

### 試験と変異との結び
- `tests.json`: 各試験は `name`（runner の試験の一覧での識別子）を持つ。file を単位に数える試験は、代わりに `file` を持つ。試験の名は識別子なので、言葉のために訳したり改名したりしない。新しい試験は英語の名にする。試験と約束をどの欄で結ぶか（試験の `promises` か、約束の `check` か）と、runner の名の付け方は系統に任せる。
- `mutations.json`: 各変異は `expect_red`（その変異が赤にするはずの試験の id、`TST-<数>` の一覧）を持つ。約束を守る変異は `promise`（確かめる約束の id）も持つ。約束でなく門を守る変異は `promise` を持たない。
- 有効な約束は、それを名指す変異を持つか、持たない理由を `no_target`（英語）に書く。どちらも無い約束を `drift.ts` が出す。
- 有効な約束は、要件の番号を `from`・`requirement`・`spec` のどれかに書くか、`detail` を持つ。どれも無い約束を `drift.ts` が出す。
- 約束の `no_entry` は、その約束に入口の試験が無い理由を書く。「上流の試験の索引」を見る。

## 拡張
約束のほかの欄はすべて系統のもので、その系統での意味のまま使う。例は `kind`・`source`・`category`・`from`・`check`・`break`・`no_target`・`retirement`・`hole`・`module`・`spec`・`legacy_id`・`overlaps`・`requirement`・`operations`・`settings`・`closed`・`origin`・`no_entry`。約束の新しい欄は、それを初めて書く PR で `ledger.ts` の一覧に足す。こうして、知らない欄の数を合図として使い続ける。試験・変異・runner の、芯の外の欄は、一覧にも数えにも入れない。

## 任意の file
`promises.json` の横に、次の 2 つの file を置いてよい。どちらも必須ではない。置いた repo では数える。

### 約束の無い要件
`requirements.json` は要件を id（`REQ-<数>`）ごとに持ち、各要件は `state` を持つ。`active` と `current` は生きている要件。約束は自分の要件を `requirement`（id か id の一覧）で名指す。どの有効な約束にも名指されない生きた要件は `no_promise` を持つ。中身は英語の理由で、たとえばどの別の約束が持つか、または要件ごと引退させるべきか。理由が無いのは、埋めるべき足りない所であって、理由ではない。

### 上流の試験の索引
`test-index.json` は、上流から来た試験を file ごとに引く。

```json
{
 "_note": "keys starting with _ are notes",
 "_upstream": ["tests/", "packages/*/test/**/*.test.ts"],
 "tests/oauth/token.test.ts": { "requirements": ["REQ-12"], "kind": "A" },
 "tests/oauth/new-flow.test.ts": { "kind": "A", "no_requirement": "Requirement not yet decided" },
 "_entrances": [{ "call": "\\bfetch\\(", "with": ["cookie", "authorization"] }],
 "tests/db/pool.test.ts": { "kind": "B" },
 "tests/server/routes.test.ts": { "kind": "C", "a_tests": ["posts a message"] },
 "tests/cache/lru.test.ts": { "kind": "D", "no_entry": { "en": "Internal mechanism: no route reaches the cache", "ja": "内部の仕組み: 経路から届かない" } },
 "tests/tools/lint.test.ts": { "excluded": "Tests a developer tool, not the product" }
}
```

鍵は repo の根からの試験の file の道。`kind` は次のどれか。

- `A`：入口（HTTP の道・CLI・組み上げたアプリ・画面の描画）を通る。
- `B`：本物のデータベースを使うが、部品を直に呼ぶ。
- `C`：偽の相手か子のプロセスを使い、部品を呼ぶ。
- `D`：単体の試験。

約束の裏づけになるのは `A` の試験だけ。`B`・`C`・`D` の試験は取り込みのたびに走らせ、要件の手がかりにしてよいが、要件と照らして目録にすることは求めない。

索引は結びではない。約束はいまも `tests.json` で試験と結ぶ。次の決まりで、索引が何かを黙って分けずに残すことを防ぐ。

1. **上流の file はみな分ける。** `_upstream` は、上流の試験の在処を、glob（`*`・`?`・`[` を含む）か道の頭（1 つの file か、folder の下のすべて）で、repo の根から挙げる。その下の file はみな、`kind` を持つ項目か、`{"excluded": "<英語の理由>"}` の項目になる。どちらでもない file は「分けていない」。
2. **`A` の項目は要件を名指す。** `requirements` に生きた要件を 1 つ以上挙げるか、`no_requirement`（英語）に理由を書く。例は、要件がまだ決まっていないこと。`B`・`C`・`D` の項目は `requirements` を省いてよい。
3. **入口の試験の無い約束は理由を書く。** 有効な約束で、その試験の file（`tests.json` で結んだ試験の `file`）がみな `B`・`C`・`D` として索引にあるもの（1 つ以上が索引にあり、`A` は無い）は、`no_entry` を持つ。形は `{"en": "...", "ja": "..."}` で、`en` は `Internal mechanism`・`Beyond an async boundary`・`Could not trace` のどれかで始め、その後に詳しく書く。新しい約束は `A` の試験を選ぶ。理由は、索引の項目に同じ形の `no_entry` で 1 回書いてもよい。約束の試験の file がみな正しい `no_entry` を持つ項目で、`A` が 1 つも無いとき、その約束は理由ありとなる。約束に書いた理由は、項目の理由より先に効く。
4. **`B`・`C`・`D` の file の中の `A` の試験は、機械で確かめる。** `B`・`C`・`D` の項目は、その file の中で入口を通る試験の題を `a_tests` に挙げてよい。題はそれぞれ file にちょうど 1 回現れ、その題が始める試験（下に書く）と、そこから呼ぶ同じ file の関数の塊（直接か、互いを通して）が、`_entrances` のどれかの `call` に合い、その入口に `with` があれば `with` のどれかにも合わなければならない。`_entrances` は repo ごとに、試験が入口を呼ぶ形を正規表現で挙げる。`with` は呼ぶときに付けるべき物で、たとえば署名を飛ばす頼みの札や cookie である。約束が入口を持つと数えるのは、約束が題（`tests.json` の `name`）で名指した試験が、その file の `a_tests` で確かめられたときだけで、file 丸ごとの結びは数えない。注は先に file 全体で消すので、注の中にだけ書いた題・定義・入口は何にも数えない。題が `test("title", ...)` のように呼び出しの文字列の引数なら、試験はその呼び出しの引数で、対になる `)` までとする。そうでなければ、`fn title() {...}` のように題が名指す関数の波括弧の塊とする。括弧は、文字列・テンプレート文字列・正規表現リテラルの中身を除いて対にする。Rust では `'` は文字リテラルだけを始めるので、ライフタイムはコードのまま残る。呼ぶ関数は、呼び出しより前で最も近い定義から、無ければ後で最初の定義から読む。塊を足すのは、その定義が波括弧の本体を持つときだけである。つまり、`{` が引数と戻り値の型の後に来る `function`・`fn`・`func` の宣言か、`=` で関数式か `=>` の直後に `{` が来るアロー関数に結んだ名である。ほかの物に結んだ名や波括弧の無いアロー関数は塊を足さない。Python のように波括弧の塊を持たない言語では題を確かめられない。

外した項目は `kind` も `requirements` も確かめない。空の理由は理由ではない。

## 言葉
- 新しく書く散文（`break`・`why`・`no_target`・`note`・`_why`）と、新しい列挙の値（新しい `category` など）は英語。列挙の値の日本語の呼び名は語の表に置く。
- いまある日本語の散文は、訳すためだけには訳さない。hash も照らしも読まないため。
- 訳には、元が載せない値を載せない（`placement.md` の Languages の節）。
- 台帳は、非公開の repo のものも、公開されるものとして書く。非公開の repo の台帳は公開の repo へ写されるため。どの欄（`en`・`ja`・散文・`origin`）にも、非公開の値・秘密・人の名を入れない。

## 数え
`node ledger.ts --ledger <.vicara/ledger> [--json] [--max <名>=<数>,...]` は `promises.json` について次を出す。
- 形ごとの約束の数（直書き・要件詳細・両方・どちらも無い）
- `en` がまだ無い直書きの約束の数と、`ja` も `text` も無い直書きの約束の数（引退した約束は持っていた本文のまま残すので数えない）
- `text_sha256` の無い要件詳細の約束の数
- 芯の外の状態と、`current` の別名の数
- `PRM-<数>` の形でない番号
- 芯でも既知の拡張でもない欄

`tests.json` では、`name` も `file` も無い試験を数える。`mutations.json` では、`expect_red` が `TST-<数>` の id の空でない一覧でない変異を数え、別に `promise` の無い変異を数える。

`requirements.json` があれば、どの有効な約束にも名指されず、`no_promise` も無い生きた要件を数える。`test-index.json` があれば、repo の中の file でない鍵（根は台帳の folder の 2 つ上）、`requirements.json` で生きていない要件の id（空の一覧は、kind が `A`〜`D` でないときだけ 1 つと数える）、`A`〜`D` でない kind、外した項目を数える。上流の試験の索引の決まりについては、名をつけて次を数える。

| 名 | 数えるもの |
|---|---|
| `unsorted` | `_upstream` の下で、項目でも外したものでもない file（決まり 1） |
| `a_without_requirement` | 生きた要件も `no_requirement` も無い `A` の項目（決まり 2） |
| `promise_without_entry` | `B`〜`D` の試験とだけ結ばれ、確かめられた `a_tests` の題が無く、約束にも結んだ項目のすべてにも正しい `no_entry` の無い有効な約束（決まり 3・4） |
| `a_test_unproven` | 機械が確かめられない `a_tests` の題、題の一覧でない `a_tests`、`B`〜`D` でない項目の `a_tests`（決まり 4） |

ほかに、`--max` の名は持たずに、決まり 3 でまだ判じられない有効な約束を数える。その試験の file がどれも索引で kind を持たず（外した項目は kind を持たない）、1 つ以上が `_upstream` の下で仕分けられておらず、正しい `no_entry` も無いものである。索引がその file を仕分けるにつれ、`promise_without_entry` へ移るか数えから外れる。また、`no_entry` が決まり 3 の形でない約束（状態によらない）と索引の項目を数える。`_upstream` が repo の中の道の一覧でないとき、`_entrances` が `{"call": "<正規表現>", "with": ["<正規表現>", ...]}` の一覧でない（`with` は省けるが空にはできない）ときは、壊れた file とする。

`--max` が無ければ、足りない所がいくつあっても 0 で終わる。file が読めないか、object か object の一覧でなければ 2 で終わる。各 repo は CI で出してよい。足りない所で build は落ちないが、壊れた file では落ちる。

足りない所が増えないよう、CI はこれらの数に上限を決められる。`--max <名>=<数>[,<名>=<数>...]` で、名は表のもの。数が上限を超えると 1 で終わり、標準エラーにその名を出す。壊れた file と誤った `--max` は、いまも 2 で終わる。上限はいまの数にし、足りない所を埋めるにつれて下げる。
