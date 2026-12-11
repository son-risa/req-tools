#!/usr/bin/env bash
# amate-apple の木に変異を当てる。台帳は木の .vicara/ledger/、走らせ役の script は木の .vicara/（2026-12-10 から amate-apple の repo に在る）。
#   systems/amate-apple/run.sh <amate-apple の木> [run-mutation の引数 …]
# 走行の記録は、RATCHET_KEEP_RUNS に道があればそこに書かせる（run-mutation の MAYNAE_STATE_DIR）。
#
# run-mutation はカードに text を要るが、有効な約束は text を持たない（原本は要件詳細の RD の ja）。
# 追跡下の台帳は書き換えず、木の外の一時の dir に台帳を写して text を入れ、--ledger で渡す。
# 写し先の道は systems/<名>/ledger や .vicara/ledger の形にしない（門がその形を台帳として見る）。
set -euo pipefail
[ $# -ge 1 ] || { echo "使い方: $0 <amate-apple の木> [run-mutation の引数 …]" >&2; exit 2; }
wt=$(cd "$1" && pwd); shift
[ -f "$wt/.vicara/ledger/promises.json" ] || { echo "木に台帳が無い: $wt/.vicara/ledger" >&2; exit 2; }
vicara=${VICARA_DIR:-$HOME/.claude/plugins/local/vicara}
dst=$(mktemp -d "${TMPDIR:-/tmp}/amate-apple-mutation.XXXXXX")
trap 'rm -rf "$dst"' EXIT
[ -z "${RATCHET_KEEP_RUNS:-}" ] || export MAYNAE_STATE_DIR="$RATCHET_KEEP_RUNS"
cp "$wt"/.vicara/ledger/*.json "$dst/"
python3 -B - "$dst/promises.json" "$wt/site/requirements/data/details.json" <<'PY'
import json, sys
ledger, details = sys.argv[1:3]
cards = json.load(open(ledger, encoding="utf-8"))
rd = {d["id"]: d for d in json.load(open(details, encoding="utf-8"))["RD"]}
for k, v in cards.items():
    if k.startswith("PRM-") and "detail" in v:
        if v["detail"] not in rd:
            sys.exit(f"{k} の detail {v['detail']} が木の要件詳細に無い（req-tools の drift.ts を先に流す）")
        v["text"] = rd[v["detail"]]["ja"]
json.dump(cards, open(ledger, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
PY
node "$vicara/packages/core/bin/run-mutation.ts" --repo "$wt" --ledger "$dst" "$@"
