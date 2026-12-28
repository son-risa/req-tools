#!/usr/bin/env bash
# 7 覧の目録（要件化の手順の段 1）。7 覧を書く前に、行の元になるものを命令で並べる。repo の根で走らせる。
#   requirements/inventory.sh
# 数は命令が出す。7 覧は、ここに出たものがちょうど 1 回どこかに載るように書く。
set -euo pipefail
cd "$(dirname "$0")/.."
echo "# 目録（$(git rev-parse --short HEAD)）"

echo "## 1. 入口: 命令（直に走らせる .ts）とその引数"
for f in $(git ls-files '*.ts' ':!test/*' ':!mutation/test/*' ':!requirements/*'); do
  # mutation/bin の道具は top level で process.argv を読む。引数は "--名" の字で書いてある
  case "$f" in mutation/bin/*) echo "- $f $(grep -oE '"--[a-z-]+"|"(pick|merge|check)"' "$f" | tr -d '"' | sort -u | tr '\n' ' ')"; continue ;; esac
  # 直に走らせる道具は isMain(import.meta.url) で自分が走らされたかを決める（main.ts）。top level で引数を読む道具もある
  grep -q 'isMain(import\.meta\.url)\|^const { values' "$f" || continue
  opts=$(grep -oE '"?[a-z-]+"?: \{ type: "(string|boolean)"' "$f" | sed -E 's/^"?([a-z-]+).*/--\1/' | tr '\n' ' ' || true)
  pos=$(grep -q 'allowPositionals: true' "$f" && echo '<位置の引数>' || true)
  echo "- $f $opts$pos"
done
echo "## 1. 入口: 台本（sh）"
git ls-files '*.sh' ':!requirements/*' | sed 's/^/- /'
echo "## 1. 入口: 内部のきっかけ（workflow の job と起こり方）"
for f in $(git ls-files '.github/workflows/*.yml'); do
  on=$(awk '/^on:/{on=1;next} on&&/^[a-z]/{on=0} on&&/^  [a-z_]+:/{gsub(/[ :]/,"",$1); printf "%s ", $1}' "$f")
  jobs=$(awk '/^jobs:/{on=1;next} on&&/^  [a-z0-9_-]+:$/{gsub(/[ :]/,"",$1); printf "%s ", $1}' "$f")
  echo "- $f 起こり: $on/ job: $jobs"
done

echo "## 2. 設定の読み口: 設定 file の欄（types.ts の DriftConfig・LinksConfig・Config・FollowConfig の欄）"
for t in DriftConfig LinksConfig Config FollowConfig; do
  keys=$(awk -v t="$t" '$0 ~ "^export type "t" = \\{"{on=1;next} on&&/^\};/{on=0} on&&/^  [a-zA-Z]+\??:/{k=$1; sub(/\??:.*/,"",k); printf "%s ", k}' types.ts)
  echo "- $t: $keys"
done
echo "## 2. 設定の読み口: 環境変数"
git grep -c 'process\.env' -- '*.ts' ':!test/*' ':!mutation/test/*' | sed 's/^/- ts の process.env: /' || echo "- ts の process.env: 無し"
git grep -ohE '\$\{?[A-Z][A-Z0-9_]+' -- '*.sh' '.github/workflows/*.yml' | sed 's/[${]//g' | sort | uniq -c | sed 's/^ */- /'
echo "## 2. 設定の読み口: 既定の値を持つ引数"
git grep -nE 'default: ' -- '*.ts' ':!test/*' ':!mutation/test/*' | sed 's/^/- /'
echo "## 2. 設定の読み口: workflow の定まった値（cron・node の版・permissions）"
git grep -nE 'cron:|node-version:|toolchain:|^ *(contents|issues|pages|id-token): ' -- '.github/workflows/*.yml' | sed 's/^/- /'

echo "## 3. 外向きの口: 別の process・外の repo・action"
git grep -nE 'spawnSync\(|run\(r\.(list|ignored)|git\(root|\bgh (issue|api)|^node "|python3 ' -- '*.ts' '*.sh' '.github/workflows/*.yml' ':!test/*' ':!mutation/test/*' | sed 's/^/- /'
git grep -hE 'uses: |repository: ' -- '.github/workflows/*.yml' | sed 's/#.*//; s/^ *- */  /; s/^ */- /' | sort | uniq -c | sed 's/^ */  /'

echo "## 4. 持ち物: 書く file・一時の dir"
git grep -nE 'writeFileSync\(|mkdirSync\(|mktemp|>> *"\$GITHUB_STEP_SUMMARY"|> *"\$(body|RUNNER_TEMP)' -- '*.ts' '*.sh' '.github/workflows/*.yml' ':!test/*' ':!mutation/test/*' | sed 's/^/- /'

echo "## 5. 試験: runner node:test の試験の名"
node --test --test-reporter=tap test/*.test.ts 2>/dev/null | sed -n 's/^\(not \)\{0,1\}ok [0-9]* - \(.*\)$/\2/p' | sort > "${TMPDIR:-/tmp}/req-tools-tests.txt"
echo "- $(wc -l < "${TMPDIR:-/tmp}/req-tools-tests.txt" | tr -d ' ') 本（一覧は node --test --test-reporter=tap test/*.test.ts の ok の行）"
# mutation/test は全部で約 2 分かかるので、ここでは走らせず、題を数える
echo "- mutation/test: $(cat mutation/test/*.test.ts | grep -cE '^test\(') 本（題を数えただけ）"
