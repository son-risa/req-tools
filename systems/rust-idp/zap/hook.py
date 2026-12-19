# zap-baseline.py の hook。起点の URL を足し、終わる前に応答の状態の数と見た URL を書き出す。
import collections
import json
import os

HOST = "https://id-staging.amate.ai"


def zap_started(zap, target):
    # spider は JS を動かさないので、ログインなしで見える頁を直接たどらせる。
    # authorize は demo-rp の固定の値で呼び、転送先のログインの頁（/oidc/login/{uid}）まで受け身で見る。
    seeds = [s for s in os.environ.get("ZAP_SEEDS", "").split() if s]
    for url in seeds:
        if not url.startswith(HOST + "/"):
            raise SystemExit("起点が staging の外: " + url)
        zap.core.access_url(url=url, followredirects="true")
    login_page(zap, os.environ["ZAP_AUTHORIZE"])


def login_page(zap, authorize):
    # ログインの頁は authorize が付ける interaction の cookie（__Host-ix_{uid}）が無いと 400 になる。
    # access_url は cookie を持ち越さないので、303 の Set-Cookie を付けて転送先を取り直す。
    if not authorize.startswith(HOST + "/"):
        raise SystemExit("authorize が staging の外: " + authorize)
    msg = zap.core.access_url(url=authorize, followredirects="false")[-1]
    location, cookies = None, []
    for line in msg["responseHeader"].split("\r\n")[1:]:
        name, _, value = line.partition(":")
        if name.lower() == "location":
            location = value.strip()
        elif name.lower() == "set-cookie":
            cookies.append(value.strip().split(";", 1)[0])
    if not location or not location.startswith("/oidc/login/"):
        raise SystemExit("authorize の転送先がログインの頁でない: %r" % location)
    req = "GET %s%s HTTP/1.1\r\nHost: %s\r\nCookie: %s\r\n\r\n" % (
        HOST, location, HOST.split("//", 1)[1], "; ".join(cookies))
    zap.core.send_request(request=req, followredirects="false")


def zap_pre_shutdown(zap):
    codes = collections.Counter()
    urls = []
    start = 0
    while True:
        msgs = zap.core.messages(start=str(start), count="500")
        if not msgs:
            break
        for m in msgs:
            line = m.get("responseHeader", "").split("\r\n", 1)[0]
            parts = line.split(" ")
            code = parts[1] if len(parts) > 1 else "none"
            codes[code] += 1
            req = m.get("requestHeader", "").split("\r\n", 1)[0]
            urls.append(code + " " + req)
        start += len(msgs)
    # 報告（-J・-r・-w）は警告ごとに 5 件までしか URL を載せないので、全部を別に書き出す。
    alerts = []
    start = 0
    while True:
        page = zap.core.alerts(start=str(start), count="500")
        if not page:
            break
        alerts += [{k: a.get(k) for k in ("pluginId", "alert", "risk", "confidence", "url", "param")} for a in page]
        start += len(page)
    with open("/zap/wrk/status.json", "w") as f:
        json.dump({"codes": dict(codes), "requests": urls, "alerts": alerts}, f, ensure_ascii=False, indent=1)
