<!-- source: README.md@3d051fbd9511 -->
# req-tools

要件 7 覧と非機能要件リストの、決まりと道具。どのシステムにも使える汎用の部分と、公開のシステムの照らしの設定を置く。

システムごとの要件・要件詳細・台帳は、各システムの repo に置く（台帳は `.vicara/ledger/`）。この repo は、それらをシステムの木から読んで照らす。置き場の決まりは `placement.md`。

ここにあるものはすべて公開する。秘密を使う試験の、わかっている赤とまだ開いている警告の表（`systems/rust-idp/`）も含む。公開しないのは、秘密（Actions の secrets）と監視の警報のしきい値・知らせ先（監視の仕組みにだけ置き、どの repo にも置かない）だけ。そうした file を置いていた非公開の req-tools-private は、2026-12-19 にアーカイブした。

| 道 | 中身 |
|---|---|
| `rules/rules.md` | 要件 7 覧の定義と決まり（例は EC-CUBE 4.3.1） |
| `rules/nonfunctional.md` | 非機能要件リストの定義と決まり、規格の項目の振り分け |
| `rules/config/` | 構成管理: repo に何を置くか、何を公開するか、git の置き場、上流の取り込み。まず `index_ja.md` を読む。repo・見える範囲・外に置く値・上流の取り込みを作る・変えるときだけ |
| `rules/deploy/` | 新しい版がサーバへ届く型（押し込む・取りに行く）と CI の場所。まず `index_ja.md` を読む。配備を作る・変えるときだけ |
| `.claude-plugin/`・`skills/` | Claude Code の req-tools プラグインの設定と、作法（skill）の置き場（`requirements-manners`）。プラグインは repo の全体で、`version` は書かず commit を版にする。入れ方: `claude plugin marketplace add son-risa/req-tools`、次に `claude plugin install req-tools@req-tools`。詳しくは `skills/README_ja.md` |
| `placement.md` | 要件・約束・文書をどの repo に置くかの決まり |
| `placement.json`・`placement-table.ts`・`placement-check.ts` | 置き場の事実（何を、どの repo のどの道に、公開か非公開か）。`node placement-table.ts [--check]` で、ここから `placement.md` と `placement_ja.md` の表を作る。`node placement-check.ts` で、各行を GitHub と照らす（公開・非公開、main に道があるか。token から見えない repo は非公開と数え、道は確かめない） |
| `source-check.ts` | 各 `X_ja.md` の 1 行目が、`X.md` の今の hash を指すかを確かめる。`node source-check.ts [--write [--force]]`。`--write` は、訳そのものが HEAD から変わったときだけ 1 行目を書き直す |
| `main.ts` | `isMain`: 道具が、node に走らせるよう頼まれた本人かを見る。symlink から走らせたときも本人と見る。道具はみなこれを使う |
| `rules/build.ts` | 決まりの Markdown から読む頁の HTML を作る |
| `build.ts`・`page.html`・`types.ts` | 7 覧の頁を、雛形とデータから作る |
| `links.ts` | 要件・約束・非機能の結びを数え、穴を出す。設定の `settled` に挙げた file の行（約束を付けないと決めた行。`rules/rules.md` の共通の決まり 2）は穴に数えず、別の表に理由とともに出す。`node links.ts --config <links.json> --root <システムの木> [--json] [--places]`。 設定に `upstream`（ほかのシステムの経路と約束の表。`{source: {repo, commit}, routes: {"<METHOD> <path>": {promises: [...]}}}`）があれば、道で（`upstream.method` があれば method も。`:名` の段は名を問わない）合い、約束が 1 つ以上ある経路と、経路がすべて合う経路の一覧の行は穴に数えず、このシステムの約束ではなく上流の約束として別の行に数える |
| `drift.ts` | 台帳（ratchet の形）とシステムの木の食い違いを照らし、台帳にまだ結ばれていないものを並べる。下の「drift.ts の使い方」 |
| `ledger.md`・`ledger.ts` | 全 repo が共にする台帳の形（小さな芯。残りは系統ごと）と、台帳がそれからどれだけ離れているかを数える道具（`node ledger.ts --ledger <.vicara/ledger> [--json] [--max <名>=<数>,...]`。足りない所で build が落ちるのは `--max` で上限を決めたときだけ。壊れた file ではいつも落ちる）。上流の試験の決まりも確かめる。上流の試験の file はみな kind で分けるか、理由を書いて外す。`A`（入口）の試験は要件か、無い理由を書く。入口の試験の無い約束は、その理由を書く。`B`〜`D` の試験に要件は要らない |
| `bundle.ts` | 台帳のうち、まだ手の要る約束を束に分ける道具。読み手（人かモデル）は 1 束を 1 回で読み、共にするコードを約束ごとでなく 1 回だけ読む。`--select without_entry,pending_sort`（ledger.ts の一覧）と `--missing <欄>,...`（その欄の無い有効な約束。`origin` など）の和を選び、`--by requirement|spec|module|from|category|test_file` で束ねる（値が複数なら最初の値）。束を大きい順に出し、何束で `--cover`（既定 0.8）を覆うかを出す。`node bundle.ts --ledger <.vicara/ledger> [--select ...] [--missing ...] [--by ...] [--cover 0.8] [--top 20] [--json]`。数えて並べるだけで、判断はしない |
| `verdicts.ts` | 読み手（安いモデルが多い）が台帳の約束ごとに埋めた答えの表を、台帳に入れる前に確かめる道具。表はタブ区切りで、約束と問いごとに 1 行。列は `--columns`（既定 `id,question,answer,target,why,confidence,tag`。最初の 3 列は約束の番号・問い・答え）。取れない行（台帳に無いか引退した約束、同じ問いへの 2 つ目の答え、`--allow <列>=<値>[,<頭>*]` の外の値、列の数の違う行）を出し、問いごとに答えを数え、`--low`（既定 `confidence=low`）の行を並べ、次の読み手に回す `--sample`（既定 0.05）を毎回同じに選ぶ。`node verdicts.ts --ledger <.vicara/ledger> --answers <sheet.tsv> [--columns ...] [--allow ...]... [--low ...] [--sample 0.05] [--json]`。取れない行があれば 1 で終わる。台帳には書かない |
| `tablefit.ts` | 穴を 1 件ずつ読む前に、すでにある道の表で機械で閉じられるかを数える道具。表は、ほかのシステムの道と、それを守る約束で、`links.ts` が上流として読む形。`links.json` のままの穴と、表をシステムの上流の道に足した穴を数え、閉じる行と道を並べる。`node tablefit.ts --config <links.json> --root <木> --table <表.json> [--path <部分>] [--method <部分>] [--json]`。穴を閉じれば 0、1 つも閉じなければ 1、引数が違うか設定か表が読めないときは 2 で終わる。何も書かない |
| `tasktext.ts` | 多くの読み手に渡す前に、読みの課題文を、前の試しで学んだ決めの表と照らす道具。表はタブ区切りで 1 行に 1 つの決め。列は番号・`must` か `must_not`・型（JavaScript の正規表現。行ごとに、大文字と小文字を区別せず当てる）・理由・学んだ所。これまでに学んだ決めは `rules/reading-task.tsv` に在る。`node tasktext.ts --task <task.md> --rules <rules.tsv> [--json]`。破れた決めがあれば 1、引数か file が違うか、表が読めないときは 2 で終わる。課題も答えも判じない |
| `places.ts` | 7 覧の file の目印（`<欄>_mark` の `{file, find}`。find は file にちょうど 1 回）から、実装の在処（`<欄>` の file:行）を作る。在処を手で書かないため。`--check` は書かずに合うかだけを見て、合わなければ 1。`node places.ts --config <links.json> --root <システムの木> [--check]`（直すのは links.json の `data.lists` の file） |
| `nf-sort.ts` | 規格（IPA 非機能要求グレード 2018）の項目の振り分けの表を照らし、読む表を作る。表の結びと NF の項番の両向きの一致も見る。`node nf-sort.ts <システムの木> --name <名> --table <表> [--data <道>] [--out <md>]` |
| `qa/generate.ts`・`qa/SKILL.template.md`・`qa/answering.md` | 7 覧・要件詳細・約束の台帳から、問いに答えるスキル（QA の資料）をシステムの repo の `requirements/qa/` に作る。AMATE と Claude Code はその folder をスキルとして読む。`manual/` は人が書く場所で触らない（`manual/rules.md` はそのシステムだけの答え方の決めとして SKILL.md に入る）。12-16 に名を英語にした（`データ/` → `data/`、`手書き/決め.md` → `manual/rules.md` など）。古い名の資料を持つシステムは、版を上げる PR で、道具を流す前に `git mv requirements/qa/手書き requirements/qa/manual` と `git mv requirements/qa/manual/決め.md requirements/qa/manual/rules.md` を打つ（打たないと、道具が `手書き/` を作らなくなった file として消し、そのシステムだけの決めが SKILL.md から落ちる）。決めの本文が古い名（`答え方.md` など）や古い欄の名（「元の行:」など。12-16 に資料の見出しと欄の名も英語になり、いまは "From rows:" など）を書いていれば直す。古い名の手書きが残っていると、道具は止まる。道具を流した後、空になった古い folder（`データ/`・`権限/` など。道具は file だけを消す）は `find requirements/qa -type d -empty -delete` で消す（git は空の folder を追わないので、commit には出ない）。`config.json` に `page`（公開の 7 覧の頁の URL、`/` で終わる）を置くと、資料の各 ID の見出しの下に `- Page: <URL>#op-A-001` などの行が入り、答えの出典に頁の行へのリンクが付く。rd-（要件詳細）と nf-（非機能）の飛び先は page.html ではなくシステムの頁の部品（rust-idp・amate-apple の `site/requirements/details.ts`・`nonfunctional.ts`）が付けるので、その部品を持たないシステムは要件詳細や非機能を持つうちは `page` を置かない。`permissions/` の file は物の名（最後の括弧の中に英語があればそれ、無ければ名の全体）から、`screens/` の file は画面のまとまりの名の全体（括弧は `_` に変える）から名を取る。その名が英語でないときは、`config.json` の `fileNames` で英語の file の名を与える（鍵は物かまとまりの名、値は `.md` を除いた名）。値が英字・数字・`.`・`_`・`-` だけの文字列でないとき、`.md` で終わるとき、2 つの物か 2 つのまとまりが同じ値のとき（大文字と小文字は区別しない。物とまとまりは folder が違うので同じ値でよい）、物の値がほかの物のもとの file の名と同じとき、鍵がどの物にもまとまりにも当たらないときは止まる。`--check` は書かずに比べ、違えば 1。`node qa/generate.ts --data <7 覧の folder> --out <requirements/qa> --repo <owner/name> [--ledger <.vicara/ledger>] [--lists <まとめた 7 覧の file>] [--check]` をシステムの repo の根で走らせる（`source.json` の道は今いる folder から書く）。版は書かない（commit ごとに中身が変わるため）。`source.json` に元の file の sha256 を書く。システムの CI は req-tools の版（commit）を固定して使う。`source.json` に道具の file の sha256 が入るので、道具の側の直しは、出力が変わらなくても、各システムの `--check` を赤にする。版を上げる PR で作り直す |
| `qa/questions-check.ts` | システムの決まった質問を、AI に聞かずに QA の資料と照らします。質問の file は QA の folder の外に置きます（folder はスキルとして読まれるので、期待する答えを中に入れないため。rust-idp は `requirements/fixed-questions.json`。folder の外ならスキル自身の file には入らないが、repo のほかの file もまとめて渡す読み手（AMATE は、パックで道を除かない限りそうする）では AI に渡りうるので、この質問で AI の答えを試す前に、そこで除く）。1 問は `id`・`question`・`route`（索引が読み手を案内すべき file）・`must_contain`（正しい答えが拠る事実。7 覧から写さず手で書くので、7 覧の値を変えると質問を直すまで赤になります）を持ち、`must_not_contain`・`rows`（その file に出るべき id）・`note` は任意です。道の file が無いとき、`index.md` が backtick で道を挙げていないとき、事実が無いか、在ってはならない事実が在るとき、行の id が無いとき（id はまるごとで照らすので、`A-034` の中に `A-03` は見つかりません）に赤です。質問の無い file は拒みます。システムの CI で `qa/generate.ts --check` の隣で `node qa/questions-check.ts --qa <requirements/qa> --questions <questions.json>` を流します |
| `facts.ts` | システムの事実の file を書きます。約束の state ごとの数・試験・変異の的・要件詳細・非機能・経路・覧ごとの行の数と、約束ごとの id・state・要件詳細・文（`en`・`ja`）です。ほかの頁（docs.amate.ai のホーム）は、システムの 7 覧の代わりにこれを読みます。commit も日付も書かないので、同じ木からはいつも同じ file になります。各覧は、表示名の `name` の横に、`links.json` の items の道を `key` として持ちます（言葉によらず同じ）。正しく数えられないもの（有効な約束の要件詳細が無いか、その `from` が空で `no_row` の理由（`en`・`ja`）も無い、台帳の語でない state、id でない detail、`tests.json` か `mutations.json` の無い台帳）では、何も書かず 2 で止まります。`--check` は何も書かず、file が無いか違えば 1 で終わります。`--out` が読めないか書けなければ 2 です。`node facts.ts --config <links.json> --root <システムの木> --ledger <.vicara/ledger> --repo <owner/name> --out <file> [--check]`。システムの CI では `qa/generate.ts --check` と並べて `--check` を走らせます |
| `pages.ts` | システムの頁ごとに、頁を最後に直した後か見直した後に、頁が説明するもの（`sources`）を変えた commit を並べます。対応表はシステムの `site/doc-sources.json`（`pages` → `sources`・`reviewed`・`reason`。言葉ごとの folder は `dirs` で、既定は `site/en` と `site/ja`）で、rust-idp の `scripts/doc-drift.py` が読む形と同じく数えます。1 行目は `<!-- pages: N -->` で、見直しの要る頁の数です。N がいくつでも 0、対応表が誤っていれば誤りをすべて名指して 1、使い方の誤り・浅い clone（先に履歴をすべて取ります）・ほかの失敗は 2 で終わります。`reviewed` は commit の 16 進の sha で書き、`HEAD` のような名は使いません。`node pages.ts --root <システムの木> [--sources <対応表>] [--label <名>] [--out <file>]`。頁を直したら、または直すところが無いと確かめたら、その頁の `reviewed` をそのときの commit に進めます |
| `follow.ts` | `drift.ts` のうち、PR 1 本を見る部分（`--pr`）: コードと一緒に約束・要件・頁が変わったか。下の「PR を見る」 |
| `entries.ts` | 命令ではない。`npm test`（`test/entries.test.ts`）がこれで、`requirements/inventory.sh` の 1 節の入口（命令・台本の sh・workflow の job）がどれも `requirements/routes.md` に道を持つか、`requirements/data/rows.json` の `outside` に理由を持つかを確かめる。どちらも無い新しい道具・台本・job は名指しされ、CI が赤になる |
| `systems/<名>/links.json` | links.ts のシステムごとの設定（いまは rust-idp・amate-apple と、req-tools 自身） |
| `systems/<名>/drift.json` | drift.ts のシステムごとの設定。7 覧の file・要件詳細・経路は、`links` で指す links.json から読む |
| `systems/<名>/run.sh` | システムの木の `.vicara/ledger/` をそのまま `--ledger` で渡し、この repo の run-mutation で変異を当てる |
| `.github/workflows/systems.yml` | 毎日、公開のシステムの main を取り出し、links.ts（amate-apple は drift.ts も）で照らす。req-tools 自身も places.ts・links.ts・drift.ts で照らす |
| `.github/workflows/mutation.yml` | main への push のたびに `mutation-due.ts` が走らせる物を決める。最後の通しから `.vicara/ledger/mutations.json` の的の 10% 以上が変わったとき、7 日たって 1 本でも変わったとき、比べる通しが無いときは全部（通し）、それ以外は変わった的だけ、変わった的が無ければ何もしない。手で起こすと必ず通し。8 つに分けてコードを壊し、通しの後は結果を `mutation_results.json` にまとめ、`.vicara/ledger/` へ入れる PR を開く（main には書かない）。生き残りか判定できない的があれば、run は赤になる |
| `.github/workflows/mutation-pr.yml` | main への PR のたびに、`mutation-due.ts --changed-only` が `.vicara/ledger/mutations.json` の的のうち、枝が main から分かれた後に変わったものを選び、それだけを 4 つに分けてコードを壊す。何も書かない。生き残りか判定できない的があれば、run は赤になる。的を変えない PR では何も走らない |
| `.github/workflows/mutation-watch.yml` | 毎日。`mutation.yml` の結果の PR が 2 日以上待っていれば赤 |
| `.github/workflows/flow-watch.yml` | 毎日。rust-idp・req-tools・amate-apple の workflow を読み、止められている、cron の物が 2 日（週 1 の物は 8 日）走っていない、main の最後の run が 1 日以上赤のまま、のどれかで赤。一覧は issue「Flow watch (req-tools)」1 つに保ち、0 件になれば閉じる |
| `.github/workflows/placement.yml` | PR ごと・毎週月曜・手で、`placement-check.ts` を走らせる |
| `.github/workflows/pages-watch.yml` | 毎日、載せたシステム（いまは rust-idp と amate-apple。どちらも `site/doc-sources.json` を持つ）の main で `pages.ts` を流し、見直しの要る頁を job の summary に書きます。毎日の run と手で起こした run では、この repo にシステムごとに 1 つの issue（「<名> の頁の見直し（req-tools）」）を置きます。見直しの要る頁があれば作るか本文を差し替え、0 になれば閉じ、また出れば開き直します。対応表の誤りや取り出しの失敗では job を赤にし、issue には触りません |
| `.github/workflows/rust-idp-drift.yml` | 毎日、rust-idp の `.vicara/ledger/` と rust-idp の main を drift.ts で照らし、結ばれていないものを job の summary とログに出す。毎日の run と手で起こした run では、issue「rust-idp の台帳にまだ結ばれていないもの（req-tools）」に書く |
| `site/`・`.github/workflows/pages.yml` | 説明のページ（https://docs.amate.ai/req-tools/、日本語は `site/ja/`）。docs.amate.ai の見た目を使う素の HTML で、main への push で GitHub Pages に載る。workflow は、2 枚のページがあることと、この repo の file へのリンクが在る file を指すことを確かめる |
| `requirements/`・`.vicara/` | req-tools 自身の要件 7 覧・非機能・要件詳細（`requirements/README.md`）と台帳。走らせ役は `.vicara/node-tap.sh`、照らしの設定は `systems/req-tools/` |
| `mutation/` | 変異試験の道具。`bin/run-mutation.ts` は repo の写しを台帳の的ごとに壊し、名指しした試験が赤くなるかを確かめる。`bin/mutation-due.ts` はどの的を走らせるかを決め、`bin/mutation-results.ts` は分けて走らせた結果を 1 つにまとめる。下の「変異試験の道具」を見る |
| `test/`・`mutation/test/` | `npm test`（node 24）。`mutation/test/` の試験は 1〜2 分かかる |

## drift.ts の使い方

```
node drift.ts --config systems/rust-idp/drift.json --root <rust-idp の作業木> --ledger <rust-idp の作業木>/.vicara/ledger [--new-out <file>]
node drift.ts --config systems/rust-idp/drift.json --root <rust-idp の作業木> --ledger <rust-idp の作業木>/.vicara/ledger --hashes
```

木は全部の履歴で取る（synced の後の commit を並べるため）。

- 標準出力に、食い違いを `種類\t場所\t文` の行で出し、末尾に `# 約束 N・試験 N・的 N を照らした。食い違い N 件` を出す。
- 台帳にまだ結ばれていないもの（新しい試験・約束からたどれない経路・synced の後に `code` を変えた commit）を Markdown で、`--new-out` の file か、無ければ標準出力の末尾へ出す。
- 終わりの値は、食い違い無しで 0、有りで 1。使い方の誤り・`drift.json` の欄の欠けや形の違い・一覧の命令が落ちた・一覧が空・file が読めない・7 覧の id や経路が 1 つも読めないときは 2。

照らすものは (a) 的の find が file にちょうど 1 回在る (b) 試験の名前が runner の一覧に在り、回らない試験でない (c) 台帳の中の番号の指し先が在り、引退した約束を指さない (d) 約束の from が 7 覧の行に在る (e) unbound.json で外したものが在り、synced が木の履歴に在る (f) 約束と要件詳細が 1 対 1 で、from が同じ。約束が `text_sha256` を持つなら、要件詳細の `textLang` の欄（既定は `ja`）の文の hash と同じ。`links` の有無によらず、(g) 有効な約束ごとに、それを名指す変異か、空でない `no_target` の理由が在る (h) 有効な約束ごとに、要件を `from`・`requirement`・`spec`（欄の名はシステムで違う）のどれかで名指すか、`detail` を持つ、も照らす。

### 文の hash（`text_sha256`）

要件詳細の文が、台帳を通さずに書き換わったことを見つけるため、有効な約束は要件詳細の文の sha256（16 進 64 字）を `text_sha256` に持てる。

- 何を hash するか: 要件詳細の、`drift.json` の `textLang` が名指す欄（`ja` か `en`。既定は `["ja"]`）。改行を LF にそろえ、前後の空白を除いてから取る。中の空白・句読点は除かない。`textLang` が 2 つの欄を並べるとき（`["en", "ja"]`。台帳の hash を日本語から英語へ移す間）は、どちらかと合えば同じとみなす
- 誰がいつ書くか: 台帳を書く人が、約束を足すときと文を変えるときに、システムの repo の同じ PR で書く。値は `node drift.ts --config <drift.json> --root <システムの木> --ledger <台帳の dir> --hashes` が、有効な約束ごとに、`textLang` の先頭の欄から JSON で出す。その欄を持たない約束は出さない（試験の一覧の命令は走らせない）。照らしの道具は台帳を書き換えない
- 食い違ったとき: `文\tPRM-<数>\tRD-<数> の ja が台帳の text_sha256 と違う（台帳 …・いま …）: <いまの文>` を食い違いに出し、1 で終わる（欄が 2 つなら `の en か ja が` と、並べた欄のうち要件詳細が持つ最初の欄の文を出す）。文を変えたのが意図どおりなら、`text_sha256` を `--hashes` の値に直す（台帳の変更なので、門の決まりに従う）
- `text_sha256` を持たない有効な約束は照らさず、その数を標準出力の `# 文の hash（text_sha256）の無い約束 N 件は、…` の行と Markdown に出す。赤にはしない

`drift.json` の欄（`links`・`code`・`newRoutes`・`textLang`・`unboundMax` のほかはどれも要る。走り始めに型を確かめ、欠けや形の違いは欄の名前を出して 2 で終わる）:

| 欄 | 中身 |
|---|---|
| `name` | 出力に出すシステムの名前 |
| `links`（省ける） | links.ts の設定の道（この file から）。`data.lists`・`data.steps` を 7 覧、`promises` を要件詳細、`routes` を経路として読む。省くと (d)・(f)・経路を見ない（約束が自分の文と番号を持ち、経路の無い道具の形）。そのとき `newRoutes`・`unboundMax.routes`・`unbound.json` の経路・`--hashes` は links が要るので断る |
| `runners` | 台帳の runners.json の名前ごとに、試験の一覧を出す命令 `list`、回らない試験の一覧を出す命令 `ignored`、行から名前を取る正規表現 `line`（1 つ目の組）。命令は木の根で、shell を通さずに走らせる。ここにあって台帳の runners.json に無い runner は、その試験が数えられないので食い違いにする |
| `skipped` | 回らない試験の呼び名（文に出る） |
| `ledgerOnly` | 台帳の from にだけ書き、要件詳細の from には書かない由来の頭（rust-idp は Kani の harness の `kani:`） |
| `code`（省ける） | synced の後の commit を並べる道。省くと synced と (3) を見ない（PR ごとの照らしは `drift.ts --pr` に任せる）。`unboundMax.commits` は断る。空でない文字列か、その配列（道ごとに木に在ること。無ければ 2）。1 つなら file の名前からその道を除いて出し、配列なら木の根からの道で出す |
| `howto` | Markdown に出す、結ばれていないものの直し方の在りか |
| `textLang`（無くてよい） | `text_sha256` を照らす要件詳細の欄。`ja`・`en` を重ねずに並べた、空でない配列。既定は `["ja"]`。並べたどれかと合えばよい。`--hashes` は先頭の欄で出す |
| `newRoutes`（無くてよい） | 約束からたどれない経路の出し方。`{"show": "all"}`（既定）は 1 行ずつ並べる。`{"show": "count"}` は件数だけ出し、結ばれていないものの合計（issue を閉じる目安）に入れない。経路のほとんどが約束を持たないシステム（外部の物×処理の道ごとの行など）に使う |
| `unboundMax`（無くてよい） | 結ばれていないものの種類ごとの上限。`{"tests": N, "routes": N, "commits": N}` で、どれも省いてよい。数がその種類の上限を超えると食い違い（1 で終わる）なので、数は減らせるが増やせない。種類ごとに上限を持つので、ある種類が減った分だけ別の種類が増えても通らない。上限より少ない種類は標準出力に挙げ、上限を下げてよい目安にする |

## PR を見る

```
node drift.ts --pr <比べる先の枝。origin/main など> --root <システムの木> [--config <木の中の道>]
```

コードが変わるときは、その約束・要件・頁も同じ PR で変わるはずです。これは、枝が分かれた後に変わった物を見て、約束・要件・頁のどれかが元のままのコードを名指します。設定はシステムの repo が `.vicara/follow.json` に持ち（別の道は `--config`）、枝の先の版を読みます。履歴は全部取ってください。システムの CI は、使う req-tools の版（commit）を決めて呼びます。req-tools も自分の PR で同じ確かめを流し、赤にします（NF-9）。

- 終了の値は、そろっていれば 0、抜けがあれば 1、見られなければ 2 です。見られないのは、比べる先との分かれ目が無い（浅い clone）、設定の欄が欠けたか形が違う、`code`（と `ifFile`）がどの file にも当てはまらない、設定に書いた file が無い、台帳の形が違う、`--root` が git の木の根でない、のどれかです。`"mode": "list"` なら、同じ行を出して 1 の代わりに 0 で終わります。（PRM-48）
- 動きが変わらない直しは、枝の commit 文に、名ごとに 1 行、同じ行に 10 字以上の理由を付けて書きます: `No-Change: <名> [promise|requirement|page|code|lang|target|all]: <理由>`（名とコロンの間に何も書かなければ全部）。読んで数えられるように、この行も出します。（PRM-46）
- `"textNeedsCode": true` なら逆向きも見ます。有効な約束の文（下と同じ欄）が変わったのに、`mutations.json` の的でその約束と結ばれた file（変える前か後のどちらか）を枝が 1 つも変えていなければ、その約束を番号（`PRM-…`）で挙げ、赤にします。文を要件詳細の行（`detail` の番号）に置く約束は、台帳が変わらなくても、台帳の外の変わった JSON の file にあるその番号の行の文の欄（`ja`・`en`・`text`）が変われば、文が変わったとみます。`text_sha256` は 1 つの言語の hash なので、日本語だけの書き換えはこれが無いと見えません。文や訳だけ直して動きが変わらないときは `No-Change: PRM-… code: <理由>` で通ります。英語が元なので、その file の両側に 1 行ずつ在る行で、`en` と `ja` が両側とも空でない文字列で、`en` が変わり `ja` が同じままなら、コードが変わったかに関わらず、訳が古いとして挙げます。日本語がすでに同じ意味なら `No-Change: PRM-… lang: <理由>` で通ります。結ばれた file の確かめでは、足した・引退した約束と、的で結ばれていない約束は、ほかの確かめに任せます。訳が古いかの確かめは、両側で有効な約束なら、結ばれているかに関わらず見ます。約束に付く試験は見ません。頁は下の `textNeedsPage` が見ます。（PRM-90・PRM-91・PRM-96）
- `"textNeedsTarget": true` なら的も求めます。有効な約束の文（`textNeedsCode` と同じ数え方で、detail の行も含む）が変わり、`mutations.json` の的がどちらかの側でその約束と結んでいて、その約束の的が両側で同じ（file の中の順は数えない）なら、その約束を番号で、種類 `target` の抜けとして挙げ、赤にします。前の文のために書いた的は、新しい動きを見分けないかもしれないので、文を変えた約束には、新しいか変えた的を求めます。的がすでに新しい動きを見分けるなら `No-Change: PRM-… target: <理由>` で通ります。足した・引退した約束と、的で結ばれていない約束は、ほかの確かめに任せます。`textNeedsCode` と一緒にも、それだけでも使えます。（PRM-189）
- `"textNeedsPage": [<正規表現>, …]` なら頁も求めます。有効な約束の文（`textNeedsCode` と同じ数え方で、detail の行も含む）が変わり、枝の先の木で道がどれかの正規表現に当たる file がその約束の番号を書いていて（`PRM-<n>0` のような長い番号の中や、ほかの repo の `rust-idp:PRM-<n>` に `PRM-<n>` は見つけない）、枝がそれらの file を 1 つも変えていなければ、その約束を番号で、種類 `page` の抜けとして、その file を並べて挙げ、赤にします。番号を書いた頁は、前の文のままかもしれないからです。どれか 1 つが変われば足ります。訳の取り残しは訳の確かめが見つけます。頁がすでに同じことを言うなら `No-Change: PRM-… page: <理由>` で通ります。どの頁も番号を書いていない約束は見ないので、見るのは頁に書いた番号だけです。当たる頁が有効な約束の番号を 1 つも書いていなければ、頁の確かめは何も見ていないという行を、赤にせず出します。緑を、頁を確かめた印と読まないためです。先の木のどの file にも当たらない正規表現は、設定の誤りです（2 で終わる）。（PRM-191）
- `"targetsFindOnce": true` なら的も見ます。枝の先の `mutations.json` の的のうち、`file` を枝が変えたもの（`mutations.json` 自体が変わったときは全部）を読み、file が無いか、`find` がちょうど 1 回でない（全部の確かめ `drift.ts --config` と同じ数え方）的を、その約束の番号で、種類 `find` の抜けとして挙げ、赤にします。`No-Change` の行では通りません。壊れた的はいつも誤りです。これで、これまで全部の確かめだけが見ていたものを、手早い確かめも見ます。
- `"testsStillRun": {<runner>: {name, file, declared, skip}, …}` なら試験も見ます。枝の先の `tests.json` の試験のうち、runner がここにあり、その file を枝が変えたものを読み、file にもう宣言が無い（file が無い場合を含む）か、宣言かその 1 行上に飛ばす印が付いた試験を、試験の番号（`TST-…`）で、種類 `test` の抜けとして挙げ、赤にします。`No-Change` の行では通りません。何も build も実行もせず、試験の file の文だけを読みます。軽い PR ごとの job でも、全部の確かめが何日も後に見つけるはずの「回らなくなった試験」が見えるのはこのためです。枝が file を変えていない試験は読みません。同じ枝で `tests.json` から外した試験は挙げません。試験の file は `tests.json` に無く、名しかないので、`name` が名を読み（`(?<title>…)` の組が試験の題。ほかの組は `file` の `$1`…）、`file` が道を与え（例 `test/$1`）、`declared` は行頭の生きた宣言の正規表現（`{{title}}` が題に替わり、文字列の中の逃がした書き方も当てる）、`skip` は飛ばす印の正規表現で、宣言の行と、その 1 行上（それ自体が宣言なら除く）に当てます。同じ名が 2 つ以上宣言されていれば、1 つが生きていれば生きとみます。見えないのは、マクロや繰り返しが作る試験（名が file に書かれていない）、file の外の設定で飛ばす試験（走らせ役の旗・設定 file・本体の中の条件）、複数行の注釈の中の宣言、何も確かめなくなった本体です。それらは、走らせ役自身の一覧を使う全部の確かめ（`drift.ts --config`）が見ます。（PRM-195）
- 新しい約束は、的でその file と結んで初めて数えます。約束の抜けがあるときは、枝で足したか変えた約束のうち、どの file とも的で結ばれていないものを挙げます。結べば直ります。
- 書いた中身が正しいかは読みません。それは査読の仕事です。番号だけでなく文を査読で読めるように、足した・変えた・引退した約束の、何を約束するかを言う欄（`state`・`text`・`en`・`name`・`ja`・`detail`・`text_sha256`・`requirement`）を前と後で出します。文を台帳の外に置く有効な約束では、台帳の folder の外の変わった JSON の file にある、`id` が約束の `detail` の行すべての文の欄（`ja`・`en`・`text`）も、深さを問わず出します。同じ `id` の行が 2 つ以上あれば、すべてを file の順に並べます。その行だけが変わったときも出します。これらの行は終わりの値を変えません。約束の file が無いか JSON でないときは何も出しません。（PRM-89）

| 欄 | 中身 |
|---|---|
| `mode` | `fail`（抜けがあれば 1 で終わる）か `list`（並べるだけ） |
| `ledger` | 台帳の folder（木の根から）。既定は `.vicara/ledger` |
| `textNeedsCode` | 無くてよい。既定は `false`。`true` なら、文が変わったのに的で結ばれた file が 1 つも変わっていない約束も抜けにする（上） |
| `textNeedsTarget` | 無くてよい。既定は `false`。`true` なら、文が変わったのにその約束の的が同じままの約束も抜けにする（上） |
| `textNeedsPage` | 無くてよい。頁の道の正規表現の、空でない配列。文が変わったのに番号を書いた頁が 1 つも変わっていない約束も抜けにする（上） |
| `targetsFindOnce` | 無くてよい。既定は `false`。`true` なら、file か `mutations.json` が変わったときに、file が無いか `find` がちょうど 1 回でない的も抜けにする（上） |
| `testsStillRun` | 無くてよい。`tests.json` の runner の名ごとに `name`・`file`・`declared`・`skip` を持つ object（上）。名が変えた file にもう宣言されていないか、飛ばされている試験も抜けにする |
| `units` | 変わった file を上から当て、最初に当てはまった 1 つだけを使う |
| `units[].code` | 見るコードの道の正規表現 |
| `units[].name` | 出力と `No-Change` の行に使う名。同じ名の file はまとめて出す。`$0` は file の道、`$1` からは `code` の組（下の欄でも使える） |
| `units[].ifFile` | 無くてよい。この file が枝の先に在るときだけ、この組を使う |
| `units[].testFrom` | 無くてよい。試験の項目が始まる行の正規表現（Rust なら `^#\\[cfg\\((?:all\\()?test[,)]`。`#[cfg(all(test, ...))]` にも合う）。項目は、開いた `{` がすべて閉じる行まで（`fn noop() {}` はその行で終わる）。`{` を開かないなら、`;` で終わる最初の行まで。試験の項目を除くと枝の両側で同じ file は、試験だけが変わったので見ない。項目の後ろのコードは比べ、終わりの無い項目があれば file 全体をコードとみる |
| `units[].needs.promise` | `{"by": "any"}`: どれかの約束が変わった。`{"by": "targets"}`: `mutations.json` の的でその file と結ばれた約束が変わった。的の無い file は、どの約束でもよい。`"part": "<欄>"` を足すと、その欄の値が同じ約束を 1 つとみなす。`{"by": "named", "in": "<道>"}`: その file に番号（`PRM-…`）が書いてある約束が変わった。道には `$0`・`$1`… を使える。file が無いか、変える前にも後にも番号が 1 つも無ければ誤り（終了 2）。コードと一緒に消すことのある file なら、`ifFile` にも書く。約束が変わったとは、文（`text`・`en`・`name`・`ja`・`detail`・`text_sha256`・`requirement`）・部品・有効かどうかが違うこと |
| `units[].needs.requirement` | `{"file", "at", "where"}` の配列。どれか 1 つでよい。JSON の `file` の配列 `at` のうち、`where` に合う行（欄がその値か、その値を含む配列）が違うこと |
| `units[].needs.page` | 正規表現の配列。どれにも、枝で変わった file が当たること |

## 結ばれていないものの直し方

要件が変わってコードや試験が足されても、食い違いの検めは赤になりません（台帳が指すものは壊れていないため）。そこで `drift.ts` は、台帳にまだ結ばれていないものを 3 種類並べます。赤にするのは、`unboundMax` の上限を超えた種類だけです。

- (1) 新しい試験: runner の一覧に在り、`tests.json` の `name` に無い試験（回らない試験は除く）
- (2) 約束からたどれない経路: 経路の一覧のうち、それを持つ 7 覧の行が、引退していないどの約束の `from` にも無いもの。画面や外部の行を通した間接のたどりは見ない
- (3) synced の後に変わったコード: `target.json` の `synced.commit` の後に、`code` の道を変えた commit（merge を除く）

一覧に出たら、1 件ずつ次のどれかにします。書く順は、システムの repo の要件詳細の PR が先、台帳が後（台帳は要件詳細を番号で引くので、先に台帳を変えると (f) が食い違いを出す）。

1. 約束を足す: 新しいコードが、まだ台帳に無い約束を持つなら、`promises.json` にカードを足し（`from` に 7 覧の行の id）、守る試験を `tests.json` に結び、壊す的を `mutations.json` に足して `run.sh --baseline` で赤を確かめる。経路の行が約束の `from` に入れば、(2) から消える
2. 既存の約束に試験を結ぶ: 新しい試験が既存の約束を守るなら、`tests.json` に `TST-<次の数>` を足して `promises` にその約束を書く。(1) から消える。経路の行が既存の約束に当たるなら、その約束の `from` に行の id を足す
3. 「約束にしない」と理由を付けて外す: 約束を言い表さない試験（文言・表示・道具の試験など）や、約束を持たない経路（トップ頁など）は、`unbound.json` に書く。次の照らしから一覧に出ない

   ```json
   "tests": {
     "<試験の全体の名>": { "why": "<約束にしない理由>", "date": "<決めた日>" }
   },
   "routes": {
     "<経路の鍵>": { "why": "<約束にしない理由>", "date": "<決めた日>" }
   }
   ```

   試験の鍵は全体の名。`::` で終わる鍵は、その名で始まる試験をまとめて外す。経路の鍵は一覧の表の書き方のまま（rust-idp は `置き場 method path`、amate-apple は道）。外したものが木から消えたら食い違い（赤）になるので、鍵を直すか消す
4. synced を進める: (3) の commit を読み、1〜3 を済ませたら（または台帳に足すものが無いと決めたら）、`target.json` の `synced` を、読んだ範囲の最後の main の commit にする（`commit` は全体の sha、`date`・`subject` も書く）

## 変異を当てる

```
systems/rust-idp/run.sh <rust-idp の作業木> [run-mutation の引数 …]
systems/amate-apple/run.sh <amate-apple の木> [run-mutation の引数 …]
```

run.sh はこの repo の `mutation/bin/run-mutation.ts` を呼ぶ。別の写しを使うときだけ `RUN_MUTATION` を置く。台帳は木の `.vicara/ledger/` をそのまま run-mutation に `--ledger` で渡し、書き換えない。有効な約束は文（`text`）を持たず、run-mutation は `detail`（RD-n）だけの札を通す（vicara #408 から）。runners.json の `cmd` は、各システムの repo の `.vicara/` の script を指す。

## 変異試験の道具

`mutation/` には、変異を当てる道具が在る。vicara（`packages/core/`）で作った物を、試験・約束（番号 103〜172）・的と一緒に写した。この repo の workflow は、こちらを commit で固定して取り出す。`systems/` の台本は、まだ vicara の側を呼ぶ。ほかの repo の workflow は repo ごとにこちらへ切り替え、vicara の側は最後に消す。それまでは、片方を直したら、もう片方も直す。

```
node mutation/bin/run-mutation.ts --repo <repo> (--all | --changed <ref> | -k <text> | --only-keys <file>) [--baseline] [--slice] [--early] [-j <n>] [--result-json <file>]
node mutation/bin/mutation-due.ts --out <file> [--repo <repo>] [--since <commit>] [--changed-only]
node mutation/bin/mutation-results.ts pick | merge | check …
```

- `run-mutation.ts` は repo の写しを取り、写しだけを壊す。台帳は repo の `.vicara/ledger/`（か `--ledger`）から読む。的の前に、答えの決まった的（`mutation/data/anchors.json`）を当て、1 本でも答えが違えば終了値 3 で止まる。`mutation/data/anchors-ledger.json` は、その的の答えと中身の指紋の一覧。的を外すか変えて一覧を直さなければ、試験が赤になる（PRM-193）。終了値 0 は全部の的が赤、1 は赤くならないか判定できない的が在る、2 は引数か台帳の誤り
- `--production` は、本番の走行の設定（`--baseline`・`--slice`・`--early`・`-j 4`）を足す。それを変える環境変数は、`requirements/data/settings.json` の ST-052〜ST-058
- 引数は、`mutation/bin/` の各 file の頭の註に在る

試験の遅い台帳は、短い台本を使える。`runners.json` の `slice` に、狙った試験の file を選ぶ命令と、その file だけを走らせる命令を書く。この repo の台帳は、`mutation/test/` にこれを使う（`.vicara/node-tap.sh` の `--plan` と `--from`）。

## ライセンス

MIT（[`LICENSE`](LICENSE) を見る）。
