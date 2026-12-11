#!/usr/bin/env bash
# rust-idp の作業木に変異を当てる。台帳は作業木の .vicara/ledger/（2026-12-10 から rust-idp の repo に在る）。
#   systems/rust-idp/run.sh <rust-idp の作業木> [run-mutation の引数 …]
# 例: systems/rust-idp/run.sh <rust-idp の作業木> --baseline 0 1
#
# run-mutation はカードに text を要るが、有効な約束は text を持たない（原本は要件詳細の RD の ja）。
# 追跡下の台帳は書き換えず、作業木の外の一時の dir に台帳を写して text を入れ、--ledger で渡す。
# 写し先の道は systems/<名>/ledger や .vicara/ledger の形にしない（門がその形を台帳として見る）。
set -euo pipefail
[ $# -ge 1 ] || { echo "使い方: $0 <rust-idp の作業木> [run-mutation の引数 …]" >&2; exit 2; }
wt=$(cd "$1" && pwd); shift
[ -f "$wt/.vicara/ledger/promises.json" ] || { echo "作業木に台帳が無い: $wt/.vicara/ledger" >&2; exit 2; }
vicara=${VICARA_DIR:-$HOME/.claude/plugins/local/vicara}
dst=$(mktemp -d "${TMPDIR:-/tmp}/rust-idp-mutation.XXXXXX")
trap 'rm -rf "$dst"' EXIT
cp "$wt"/.vicara/ledger/*.json "$dst/"
python3 -B - "$dst/promises.json" "$wt/site/requirements/data/details.json" <<'PY'
import json, sys
ledger, details = sys.argv[1:3]
cards = json.load(open(ledger, encoding="utf-8"))
rd = {d["id"]: d for d in json.load(open(details, encoding="utf-8"))["RD"]}
for k, v in cards.items():
    if k.startswith("PRM-") and "detail" in v:
        if v["detail"] not in rd:
            sys.exit(f"{k} の detail {v['detail']} が作業木の要件詳細に無い（req-tools の drift.ts を先に流す）")
        v["text"] = rd[v["detail"]]["ja"]
json.dump(cards, open(ledger, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
PY
# 写しごとに依存の crate を作り直さないよう、target は作業木の外で使い回す。
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$(dirname "$wt")/$(basename "$wt")-cargo-target}
node "$vicara/packages/core/bin/run-mutation.ts" --repo "$wt" --ledger "$dst" "$@"
