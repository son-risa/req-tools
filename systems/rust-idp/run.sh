#!/usr/bin/env bash
# rust-idp の作業木に変異を当てる。台帳は作業木の .vicara/ledger/（2026-12-10 から rust-idp の repo に在る）。
#   systems/rust-idp/run.sh <rust-idp の作業木> [run-mutation の引数 …]
# 例: systems/rust-idp/run.sh <rust-idp の作業木> --baseline 0 1
#
# 台帳は作業木の .vicara/ledger をそのまま --ledger で渡し、書き換えない。有効な約束は text を持たないが、
# run-mutation は detail（RD-n）だけの札を通す（vicara #408 から）。報告には文の代わりに RD の番号が出る。
set -euo pipefail
[ $# -ge 1 ] || { echo "使い方: $0 <rust-idp の作業木> [run-mutation の引数 …]" >&2; exit 2; }
wt=$(cd "$1" && pwd); shift
[ -f "$wt/.vicara/ledger/promises.json" ] || { echo "作業木に台帳が無い: $wt/.vicara/ledger" >&2; exit 2; }
run_mutation=${RUN_MUTATION:-$(cd "$(dirname "$0")/../.." && pwd)/mutation/bin/run-mutation.ts}
# run-mutation が作る作業木の写しごとに依存の crate を作り直さないよう、target は作業木の外で使い回す。
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$(dirname "$wt")/$(basename "$wt")-cargo-target}
node "$run_mutation" --repo "$wt" --ledger .vicara/ledger "$@"
