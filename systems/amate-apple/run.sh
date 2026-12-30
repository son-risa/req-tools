#!/usr/bin/env bash
# amate-apple の木に変異を当てる。台帳は木の .vicara/ledger/、走らせ役の script は木の .vicara/（2026-12-10 から amate-apple の repo に在る）。
#   systems/amate-apple/run.sh <amate-apple の木> [run-mutation の引数 …]
# 走行の記録は、RATCHET_KEEP_RUNS に道があればそこに書かせる（run-mutation の MAYNAE_STATE_DIR）。
#
# 台帳は木の .vicara/ledger をそのまま --ledger で渡し、書き換えない。有効な約束は text を持たないが、
# run-mutation は detail（RD-n）だけの札を通す（vicara #408 から）。報告には文の代わりに RD の番号が出る。
set -euo pipefail
[ $# -ge 1 ] || { echo "使い方: $0 <amate-apple の木> [run-mutation の引数 …]" >&2; exit 2; }
wt=$(cd "$1" && pwd); shift
[ -f "$wt/.vicara/ledger/promises.json" ] || { echo "木に台帳が無い: $wt/.vicara/ledger" >&2; exit 2; }
run_mutation=${RUN_MUTATION:-$(cd "$(dirname "$0")/../.." && pwd)/mutation/bin/run-mutation.ts}
[ -z "${RATCHET_KEEP_RUNS:-}" ] || export MAYNAE_STATE_DIR="$RATCHET_KEEP_RUNS"
node "$run_mutation" --repo "$wt" --ledger .vicara/ledger "$@"
