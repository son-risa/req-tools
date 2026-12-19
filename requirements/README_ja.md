<!-- source: README.md@a1672674b792 -->
# req-tools 自身の要件

req-tools（この repo の道具）の要件 7 覧・非機能要件・要件詳細。置き場は `placement.md` の「システムの repo の形」に従う。決まりは `rules/rules.md`・`rules/nonfunctional.md`。

元にした版は `rows.json` の `_source`（repo と commit）。

## システムの型と、決まりの当て方

req-tools は CLI の道具（命令・台本・workflow の定期の run）。`rules/rules.md` の「CLI の道具での作り方」の節は、ここで決めたことを元にしている（2026-12-11）。次のように当てた。

- 入口: 直に走らせる命令は、出すものの型を変える引数（`--new-out`・`--hashes`・`--json`・`--places`・`--out`・`--check`）ごとに分け、入力を渡すだけの引数は分けない。台本（`systems/<名>/run.sh`）と、workflow の job の中で道具を呼ぶ段も入口にする。入口の一覧は `routes.md`
- 権限の列: 「運用者」（命令を打つ人）と「仕組み」（GitHub Actions の run）の 2 つ。どちらも物との関係で割らない。認可の処理は無く、命令を打てる人は誰でも呼べる。仕組みの列は、workflow に段のある操作だけが可
- 画面一覧: 置かない。理由は `systems/req-tools/links.json` の `_screens`
- データモデル: DB を持たないので、道具が書く file と一時 file を行にする（データモデルの決まり 17）。読むだけのシステムの木と台帳は載せない
- 設定項目: 設定 file（`drift.json`・`links.json`・build の `config.json`・workflow の定まった値）の欄、既定を持つ引数、台本が読む環境変数、配備の形。出すものの型を変える `default: false` の切り替え引数（`--check` など）は設定の行にせず、入口を分けて受ける（型を変えない切り替えは、既定を持つ引数として設定の行にする。`rules/rules.md` の「CLI の道具での作り方」と同じ）。目録は `default:` で書いた既定だけを拾うので、`??` で書いた既定（`qa/generate.ts` の `--root`・`--lists`）は、目録に出なくても手で設定の行にする

## file

| file | 中身 |
|---|---|
| `data/rows.json` | 物×処理×権限（`ROWS`）と表の外の入口（`outside`） |
| `data/settings.json` | 設定項目（`ST`）・効き先（`SCL`）・①入口の結び（`GATE`・`GN`）・同じ置き場の 2 つの口（`SP`）・読めなかったもの（`UR`） |
| `data/external.json` | 外部システム（`XS`）・一覧に載らない出口（`XO`）・外と話さない部品（`parts`） |
| `data/xops.json` | 外部の物×処理（`XOR`）。外部の相手だけ |
| `data/dmodel.json` | データモデル（`DMR`）と使う操作（`DMOP`） |
| `data/steps.json` | 手順（`T-`） |
| `data/details.json` | 要件詳細（`RD`）。英日。`from` に 7 覧の行の id |
| `data/nonfunctional.json` | 非機能要件リスト（`NF`）。`ipa` は振り分けの表（`systems/<システム>/nonfunctional/`）を作るときに入れる |
| `data/no_detail.json` | 要件詳細を付けないと決めた行と理由（`ND`） |
| `routes.md` | 入口の一覧。links.ts と drift.ts が経路として読む |
| `inventory.sh` | 段 1 の目録を命令で出す。7 覧は、目録の全部がちょうど 1 回どこかに載るように書く |
| `places.ts`（repo の根の道具） | 7 覧の目印（`<欄>_mark` の `{file, find}`）から在処（`<欄>` の file:行）を作る。`--check` は書かずに合うかだけを見る |

在処（`at`・`reader`・`tool`・`e`）は手で書かず、目印を直して `node places.ts --config systems/req-tools/links.json --root .` を流す。

## 照らし

```
requirements/inventory.sh
node places.ts --config systems/req-tools/links.json --root . --check
node links.ts --config systems/req-tools/links.json --root . --places
node links.ts --config systems/req-tools/links.json --root .
```
