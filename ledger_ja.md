<!-- source: ledger.md@5202f627e2fe -->
# 台帳の形

台帳（各 repo の `.vicara/ledger/`）は、約束ごとに、それを確かめる試験と、その試験を赤にするはずの変異を結ぶ。いまの repo は 3 つの系統の形で書いている。この頁は、全 repo が共にする小さな芯を決め、残りは系統ごとの拡張として任せる。`ledger.ts` は台帳が芯からどれだけ離れているかを数える。何も止めない。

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
| 要件詳細 | `detail`（`en` と `ja` を持つ要件詳細の行の id）と `text_sha256`（その行の `en` の本文の sha256。改行を LF にそろえ、前後の空白を除いてから取り、16 進 64 字） | req-tools の 7 覧で作る台帳（`drift.ts` が hash を照らす。どの本文を hash するかは `drift.json` の `textLang` で決める） |

要件詳細の形の約束は、`text`・`en`・`ja` を合わせて持たない（`drift.ts` が食い違いに出す）。本文の元を 1 つにするため。

### 試験と変異との結び
- `tests.json`: 各試験は `name`（runner の試験の一覧での識別子）を持つ。file を単位に数える試験は、代わりに `file` を持つ。試験の名は識別子なので、言葉のために訳したり改名したりしない。新しい試験は英語の名にする。試験と約束をどの欄で結ぶか（試験の `promises` か、約束の `check` か）と、runner の名の付け方は系統に任せる。
- `mutations.json`: 各変異は `expect_red`（その変異が赤にするはずの試験の id、`TST-<数>` の一覧）を持つ。約束を守る変異は `promise`（確かめる約束の id）も持つ。約束でなく門を守る変異は `promise` を持たない。

## 拡張
ほかの欄はすべて系統のもので、その系統での意味のまま使う。例は `kind`・`source`・`category`・`from`・`check`・`break`・`no_target`・`retirement`・`hole`・`module`・`spec`・`legacy_id`・`overlaps`・`requirement`・`operations`・`settings`・`closed`・`origin`。新しい欄は、それを初めて書く PR で `ledger.ts` の一覧に足す。こうして、知らない欄の数を合図として使い続ける。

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

`tests.json` では、`name` も `file` も無い試験を数える。`mutations.json` では、`expect_red` が空でない一覧でない変異を数え、別に `promise` の無い変異を数える。

file が読めれば 0、読めない file があれば 2 で終わる。各 repo は CI で出してよい。build は落とさない。
