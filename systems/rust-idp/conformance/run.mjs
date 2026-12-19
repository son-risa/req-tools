// rust-idp の staging に OIDF の適合試験（FAPI2 Security Profile）を 1 本ずつ流し、わかっている赤と比べる。
// 使い方: node run.mjs [試験の名前の後ろの部分 ...]（省くと計画の全部）
// env: OIDF_TOKEN（試験官の API のトークン）、STAGING_TEST_PASSKEY（試験用アカウントの passkey。CDP の WebAuthn の形の JSON）
// 試験の戻り先の名前（alias）は計画の中で共通なので、並行して流さない。
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const EXP = JSON.parse(fs.readFileSync(path.join(HERE, "expected.json"), "utf8"));
const SUITE = "https://www.certification.openid.net";
const PREFIX = "fapi2-security-profile-final-";
const TOKEN = process.env.OIDF_TOKEN;
const KEY = process.env.STAGING_TEST_PASSKEY;
if (!TOKEN || !KEY) {
  console.error("OIDF_TOKEN と STAGING_TEST_PASSKEY が要る");
  process.exit(2);
}

class SuiteDown extends Error {}

async function api(method, p, body) {
  let res;
  try {
    res = await fetch(SUITE + p, {
      method,
      headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { "content-type": "text/plain" } : {}) },
      body,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new SuiteDown(`${method} ${p}: ${e.message}`);
  }
  if (res.status >= 500) throw new SuiteDown(`${method} ${p}: HTTP ${res.status}`);
  if (!res.ok) throw new Error(`${method} ${p}: HTTP ${res.status} ${await res.text()}`);
  const t = await res.text();
  return t ? JSON.parse(t) : {};
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 1 回目の訪問ではログインしない試験（試験官の FAPI2SPFinalPAREnsureServerAcceptsReusedRequestUriBeforeAuthenticationCompletion）
const LOOK_FIRST = "par-ensure-reused-request-uri-prior-to-auth-completion-succeeds";
const onStaging = (u) => new URL(u).host === EXP.host;

async function newBrowser() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  // rust-idp は Accept-Language で頁の言語を変える。ボタンの名を決まった形にするため日本語に固定する
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  // rust-idp は使用回数（signCount）が前より増えない passkey を写しの疑いで断る。保存した鍵の回数は登録の時のままなので、
  // 時刻（秒）から作り、流すたびに増えるようにする。1 回の流しの中では、認証器が 1 ずつ足す。
  const cred = { ...JSON.parse(KEY), signCount: Math.floor(Date.now() / 1000) - 1_700_000_000 };
  await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: cred });
  return { browser, page };
}

// 試験が出す URL を開く。rust-idp のログインの頁なら passkey で通す。staging に留まった頁（エラーの頁）は画像を返す。
// how: "login"（ふつう）、"reject"（ログインを断る）、"look"（ログインの頁を開くだけで何もしない）。
async function visit(page, url, how) {
  if (!onStaging(url)) throw new Error(`staging の外の URL: ${url}`);
  // 前の試験のログインが残っているとログインの頁が出ず、断る・見るだけの操作ができない
  if (how !== "login") await page.context().clearCookies();
  await page.goto(url, { waitUntil: "load", timeout: 30_000 });
  await sleep(1500);
  if (how === "look") return null;
  const rejectLogin = how === "reject";
  if (onStaging(page.url())) {
    const cancel = page.locator("button:visible, a:visible", { hasText: /キャンセル|やめる|Cancel/ }).first();
    const login = page.locator("button:visible", { hasText: /^\s*(ログイン|Sign in)\s*$/ }).first();
    if (rejectLogin && (await cancel.count())) {
      await cancel.click();
      await page.waitForLoadState("load").catch(() => {});
    } else if (await login.count()) {
      await login.click();
      await page.waitForURL((u) => !onStaging(u.href), { timeout: 30_000 }).catch(() => {});
    }
    await sleep(1500);
  }
  if (process.env.DEBUG) {
    console.error("visit", url.slice(0, 60), "->", page.url().slice(0, 60), (await page.title().catch(() => "")).slice(0, 60));
    console.error((await page.innerText("body").catch(() => "")).slice(0, 200).replace(/\s+/g, " "));
  }
  if (onStaging(page.url())) {
    return "data:image/png;base64," + (await page.screenshot()).toString("base64");
  }
  return null;
}

async function runOne(page, mod, variant) {
  let q = `test=${mod}&plan=${EXP.plan}`;
  if (variant) q += `&variant=${encodeURIComponent(JSON.stringify(variant))}`;
  const { id } = await api("POST", `/api/runner?${q}`);
  // 開いたと知らせた URL は試験官が runner.browser.urls から外す（BrowserControl.urlVisited）。
  // 一覧に残っているものが、まだ開いていない URL。同じ URL を 2 度開かせる試験は、1 度目を知らせた後に足し直す
  let opened = 0;
  let shot = null;
  const until = Date.now() + 8 * 60_000;
  while (Date.now() < until) {
    await sleep(3000);
    const info = await api("GET", `/api/info/${id}`);
    if (["FINISHED", "INTERRUPTED"].includes(info.status)) break;
    const runner = await api("GET", `/api/runner/${id}`);
    const urls = runner.browser?.urls ?? [];
    for (const u of urls) {
      // request_uri を認証の前に使い回す試験は、1 回目はログインの頁を開くだけ（ログインしない）、2 回目でログインする決まり
      const how = mod.includes("user-rejects") ? "reject" : mod.includes(LOOK_FIRST) && opened === 0 ? "look" : "login";
      opened++;
      // 開くことを先に試験官に知らせる。知らせないと、開いたかを待つ試験（上の使い回しの試験）は 120 秒で止まる。
      // 開いた後に知らせると、ログインして戻る時点で試験官の数える回数が 1 つ足りず、1 回目でログインしたと見なされる
      await api("POST", `/api/runner/browser/${id}/visit?url=${encodeURIComponent(u)}`);
      shot = await visit(page, u, how);
    }
    if (shot && (runner.browser?.uploadsRequired ?? 0) > 0) {
      const log = await api("GET", `/api/log/${id}`);
      for (const e of log) {
        if (e.upload && !e.img) await api("POST", `/api/log/${id}/images/${encodeURIComponent(e.upload)}`, shot);
      }
      shot = null;
    }
  }
  let info = await api("GET", `/api/info/${id}`);
  if (!["FINISHED", "INTERRUPTED"].includes(info.status)) {
    await api("DELETE", `/api/runner/${id}`).catch(() => {});
    info = await api("GET", `/api/info/${id}`);
  }
  const log = await api("GET", `/api/log/${id}`);
  const pick = (r) => [...new Set(log.filter((e) => e.result === r).map((e) => e.src))];
  return { id, status: info.status, result: info.result, failures: pick("FAILURE"), warnings: pick("WARNING") };
}

function judge(mod, r) {
  const knownF = EXP.known_failures[mod] ?? [];
  const knownW = EXP.known_warnings[mod] ?? [];
  const newF = r.failures.filter((s) => !knownF.includes(s));
  const newW = r.warnings.filter((s) => !knownW.includes(s));
  if (r.status !== "FINISHED") return { red: true, note: `終わらなかった（${r.status}）` };
  if (newF.length) return { red: true, note: `新しい赤: ${newF.join(", ")}` };
  const gone = knownF.filter((s) => !r.failures.includes(s));
  const notes = [];
  if (r.failures.length) notes.push(`わかっている赤: ${r.failures.join(", ")}`);
  if (gone.length) notes.push(`消えた赤（expected.json を直す）: ${gone.join(", ")}`);
  if (newW.length) notes.push(`新しい警告: ${newW.join(", ")}`);
  if (r.result === "REVIEW") notes.push("画像を出した（人の確かめ待ち）");
  return { red: false, note: notes.join(" / ") };
}

const plan = await api("GET", `/api/plan/${EXP.plan}`);
const want = process.argv.slice(2).map((s) => (s.startsWith(PREFIX) ? s : PREFIX + s));
const mods = plan.modules.filter((m) => !want.length || want.includes(m.testModule));
if (want.length && mods.length !== want.length) {
  console.error("計画に無い試験:", want.filter((w) => !mods.some((m) => m.testModule === w)).join(", "));
  process.exit(2);
}

const rows = [];
let red = 0;
let down = null;
const { browser, page } = await newBrowser();
try {
  for (const m of mods) {
    let r;
    try {
      r = await runOne(page, m.testModule, m.variant);
    } catch (e) {
      if (e instanceof SuiteDown) {
        down = e.message;
        break;
      }
      r = { id: "-", status: "ERROR", result: String(e.message).slice(0, 200), failures: [], warnings: [] };
    }
    const j = judge(m.testModule, r);
    if (j.red) red++;
    rows.push({ mod: m.testModule.slice(PREFIX.length), ...r, ...j });
    console.error(`${j.red ? "赤" : "可"} ${m.testModule.slice(PREFIX.length)} ${r.result ?? ""} ${j.note}`);
  }
} finally {
  await browser.close();
}

const out = [
  `## rust-idp の適合試験（計画 ${EXP.plan}、${EXP.host}）`,
  "",
  down ? `**試験官に届かなかった**（rust-idp の赤ではない）: ${down}\n` : "",
  `流した ${rows.length} 本 / 計画 ${mods.length} 本。新しい赤 ${red} 本。`,
  "",
  "| 試験 | 結果 | 判定 | 中身 |",
  "|---|---|---|---|",
  ...rows.map((r) => `| ${r.mod} | ${r.result ?? r.status} | ${r.red ? "赤" : "可"} | ${r.note} |`),
].join("\n");
console.log(out);
fs.writeFileSync(path.join(process.env.RUNNER_TEMP ?? HERE, "conformance.json"), JSON.stringify(rows, null, 1));
process.exit(down ? 3 : red ? 1 : 0);
