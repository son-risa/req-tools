#!/usr/bin/env bash
# node --test の結果を、試験の名を「<file の名> > <試験の名>」にした tap の形（ratchet の走らせ役 output: tap）に訳す。
# file ごとに走らせて結果を溜め、全部の file が読み込めたときだけ出す。どれかの file が読み込みで落ちたら
# （node はその file の道を試験の名にして not ok を出す）何も出さず、ratchet は died と読む。
set -uo pipefail
out=$(mktemp "${TMPDIR:-/tmp}/req-tools-tap.XXXXXX")
all=$(mktemp "${TMPDIR:-/tmp}/req-tools-tap-all.XXXXXX")
trap 'rm -f "$out" "$all"' EXIT
n=0; f=0
for file in test/*.test.ts; do
  node --test --test-reporter=tap "$file" > "$out" 2>&1
  if grep -qE "^not ok [0-9]+ - ${file//./\\.}\$" "$out"; then exit 0; fi
  base=${file#test/}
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
