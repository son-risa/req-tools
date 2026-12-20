# Hook for zap-baseline.py. Adds the start URLs, and before finishing writes out the counts of response statuses and the URLs seen.
import collections
import json
import os

HOST = "https://id-staging.amate.ai"


def zap_started(zap, target):
    # The spider does not run JS, so have it walk the pages visible without login directly.
    # Call authorize with demo-rp's fixed values and passively view up to the login page it redirects to (/oidc/login/{uid}).
    seeds = [s for s in os.environ.get("ZAP_SEEDS", "").split() if s]
    for url in seeds:
        if not url.startswith(HOST + "/"):
            raise SystemExit("起点が staging の外: " + url)
        zap.core.access_url(url=url, followredirects="true")
    login_page(zap, os.environ["ZAP_AUTHORIZE"])


def login_page(zap, authorize):
    # The login page returns 400 without the interaction cookie (__Host-ix_{uid}) that authorize sets.
    # access_url does not carry cookies over, so fetch the redirect target again with the 303's Set-Cookie.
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
    # The reports (-J, -r, -w) list at most 5 URLs per alert, so write them all out separately.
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
