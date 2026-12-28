#!/usr/bin/env bash
# node --test の結果を、試験の名を「<file の名> > <試験の名>」にした tap の形（変異試験の走らせ役 output: tap）に訳す。
#   node-tap.sh [folder]              folder（既定 test）の試験を全部走らせる。test 以外の folder の名は頭に folder の 1 段めを付ける
#                                     （mutation/test/runner.test.ts → mutation/runner.test.ts）
#   node-tap.sh --plan folder 名      名（「<file の名> > <試験の名>」）の試験を持つ file を .vicara/_slice.txt に書く（短い台本を作る）
#   node-tap.sh --from folder         .vicara/_slice.txt に書いた file だけを走らせる（短い台本）
# file ごとに走らせて結果を溜め、全部の file が読み込めたときだけ出す。どれかの file が読み込みで落ちたら
# （node はその file の道を試験の名にして not ok を出す）結果を出さず、理由を標準エラーに書く。走らせ役は died と読む。
set -uo pipefail
plan=.vicara/_slice.txt
mode=all
case "${1:-}" in --plan|--from) mode=${1#--}; shift ;; esac
dir=${1:-test}
pre=""; [ "$dir" = test ] || pre="${dir%%/*}/"
if [ "$mode" = plan ]; then
  name=${2:-}
  file=${name%% > *}
  file="$dir/${file#"$pre"}"
  if [ ! -f "$file" ]; then echo "node-tap.sh: no test file for \"$name\" ($file)" >&2; exit 1; fi
  echo "$file" > "$plan"
  exit 0
fi
if [ "$mode" = from ]; then files=("$(cat "$plan")"); else files=("$dir"/*.test.ts); fi
out=$(mktemp "${TMPDIR:-/tmp}/req-tools-tap.XXXXXX")
all=$(mktemp "${TMPDIR:-/tmp}/req-tools-tap-all.XXXXXX")
trap 'rm -f "$out" "$all"' EXIT
n=0; f=0
for file in "${files[@]}"; do
  node --test --test-reporter=tap "$file" > "$out" 2>&1
  if grep -qE "^not ok [0-9]+ - ${file//./\\.}\$" "$out"; then
    echo "node-tap.sh: $file did not load, so no result is printed. The end of its output:" >&2
    tail -n 40 "$out" >&2
    exit 0
  fi
  base=$pre${file##*/}
  while IFS= read -r line; do
    case "$line" in
      "ok "*)     n=$((n+1));             echo "ok $n - $base > ${line#* - }" ;;
      "not ok "*) n=$((n+1)); f=$((f+1)); echo "not ok $n - $base > ${line#* - }" ;;
    esac
  done < <(grep -E '^(not )?ok [0-9]+ - ' "$out") >> "$all"
done
cat "$all"
echo "# tests $n"
echo "# fail $f"
