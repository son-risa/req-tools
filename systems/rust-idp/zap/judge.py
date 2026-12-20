# Reads the ZAP alerts and prints the summary table. Fails if a High-risk alert appears outside IGNORE, or if the report has a host outside staging.
# Uses every alert in the status.json the hook wrote (the report files list at most 5 URLs per alert).
import collections
import json
import os
import sys
from urllib.parse import urlsplit

wrk, host = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))

rules = {}
with open(os.path.join(here, "rules.tsv"), encoding="utf-8") as f:
    for line in f:
        if line.startswith("#") or not line.strip():
            continue
        cols = line.rstrip("\n").split("\t")
        rules[cols[0]] = cols[1]

failed = []
report = os.path.join(wrk, "report.json")
if not os.path.exists(report):
    failed.append("報告が無い（ZAP が途中で落ちた）")
else:
    with open(report, encoding="utf-8") as f:
        for site in json.load(f).get("site", []):
            if site.get("@host") != host:
                failed.append("staging の外の host が報告にある: " + site.get("@host", ""))

status = os.path.join(wrk, "status.json")
st = {}
if os.path.exists(status):
    with open(status, encoding="utf-8") as f:
        st = json.load(f)
else:
    failed.append("hook の記録（status.json）が無い")

groups = collections.defaultdict(set)
for a in st.get("alerts", []):
    u = urlsplit(a["url"])
    if u.hostname != host:
        failed.append("staging の外の URL に警告: " + a["url"])
    groups[(a["pluginId"], a["alert"], a["risk"])].add(u.path)
    if a["risk"] == "High" and rules.get(a["pluginId"], "WARN") != "IGNORE":
        failed.append("High: %s %s %s" % (a["pluginId"], a["alert"], a["url"]))

order = {"High": 0, "Medium": 1, "Low": 2, "Informational": 3}
print("## ZAP baseline（%s）\n" % host)
print("| id | 警告 | 危険度 | 頁 | 扱い |")
print("|---|---|---|---|---|")
for (pid, name, risk), paths in sorted(groups.items(), key=lambda kv: (order.get(kv[0][2], 9), kv[0][0])):
    print("| %s | %s | %s | %s | %s |" % (pid, name, risk, " ".join(sorted(paths)), rules.get(pid, "WARN")))

codes = st.get("codes", {})
print("\n応答の状態: " + ", ".join("%s=%d" % kv for kv in sorted(codes.items())))
if codes.get("429"):
    print("\n**429 が %d 件。回数の制限に当たり、検査が崩れた可能性がある**" % codes["429"])

if failed:
    print("\n### 落とした理由\n")
    for x in sorted(set(failed)):
        print("- " + x)
    sys.exit(1)
