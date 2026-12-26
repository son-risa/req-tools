<!-- source: ledger.md@5357d9418c07 -->
# 台帳の形

台帳（各 repo の `.vicara/ledger/`）は、約束ごとに、それを確かめる試験と、その試験を赤にするはずの変異を結ぶ。いまの repo は 3 つの系統の形で書いている。この頁は、全 repo が共にする小さな芯を決め、残りは系統ごとの拡張として任せる。`ledger.ts` は台帳が芯からどれだけ離れているかを数える。足りない所で build は落ちない。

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

## 拡張
約束のほかの欄はすべて系統のもので、その系統での意味のまま使う。例は `kind`・`source`・`category`・`from`・`check`・`break`・`no_target`・`retirement`・`hole`・`module`・`spec`・`legacy_id`・`overlaps`・`requirement`・`operations`・`settings`・`closed`・`origin`。約束の新しい欄は、それを初めて書く PR で `ledger.ts` の一覧に足す。こうして、知らない欄の数を合図として使い続ける。試験・変異・runner の、芯の外の欄は、一覧にも数えにも入れない。

## 任意の file
`promises.json` の横に、次の 2 つの file を置いてよい。どちらも必須ではない。置いた repo では数える。

### 約束の無い要件
`requirements.json` は要件を id（`REQ-<数>`）ごとに持ち、各要件は `state` を持つ。`active` と `current` は生きている要件。約束は自分の要件を `requirement`（id か id の一覧）で名指す。どの有効な約束にも名指されない生きた要件は `no_promise` を持つ。中身は英語の理由で、たとえばどの別の約束が持つか、または要件ごと引退させるべきか。理由が無いのは、埋めるべき足りない所であって、理由ではない。

### 上流の試験の索引
`test-index.json` は、上流から来た試験を file ごとに引く。

```json
{
 "_note": "keys starting with _ are notes",
 "tests/oauth/token.test.ts": { "requirements": ["REQ-12"], "kind": "A" }
}
```

鍵は repo の根からの試験の file の道。`requirements` はその file が確かめる生きた要件の一覧。`kind` は次のどれか。

- `A`：入口（HTTP の道・CLI・組み上げたアプリ・画面の描画）を通る。
- `B`：本物のデータベースを使うが、部品を直に呼ぶ。
- `C`：偽の相手か子のプロセスを使い、部品を呼ぶ。
- `D`：単体の試験。

索引は結びではない。約束はいまも `tests.json` で試験と結ぶ。約束は `A` の試験を選ぶ。無いときは `B` の試験を選び、理由を書く。`C` と `D` の試験は走らせるが、約束とは結ばない。

## 言葉
- 新しく書く散文（`break`・`why`・`no_target`・`note`・`_why`）と、新しい列挙の値（新しい `category` など）は英語。列挙の値の日本語の呼び名は語の表に置く。
- いまある日本語の散文は、訳すためだけには訳さない。hash も照らしも読まないため。
- 訳には、元が載せない値を載せない（`placement.md` の Languages の節）。
- 台帳は、非公開の repo のものも、公開されるものとして書く。非公開の repo の台帳は公開の repo へ写されるため。どの欄（`en`・`ja`・散文・`origin`）にも、非公開の値・秘密・人の名を入れない。

## 数え
`node ledger.ts --ledger <.vicara/ledger> [--json]` は `promises.json` について次を出す。
- 形ごとの約束の数（直書き・要件詳細・両方・どちらも無い）
- `en` がまだ無い直書きの約束の数と、`ja` も `text` も無い直書きの約束の数（引退した約束は持っていた本文のまま残すので数えない）
- `text_sha256` の無い要件詳細の約束の数
- 芯の外の状態と、`current` の別名の数
- `PRM-<数>` の形でない番号
- 芯でも既知の拡張でもない欄

`tests.json` では、`name` も `file` も無い試験を数える。`mutations.json` では、`expect_red` が `TST-<数>` の id の空でない一覧でない変異を数え、別に `promise` の無い変異を数える。

`requirements.json` があれば、どの有効な約束にも名指されず、`no_promise` も無い生きた要件を数える。`test-index.json` があれば、repo の中の file でない鍵（根は台帳の folder の 2 つ上）、`requirements.json` で生きていない要件の id（空の一覧は 1 つと数える）、`A`〜`D` でない kind を数える。

足りない所がいくつあっても 0 で終わる。file が読めないか、object か object の一覧でなければ 2 で終わる。各 repo は CI で出してよい。足りない所で build は落ちないが、壊れた file では落ちる。
