// Runs the OIDF conformance tests (FAPI2 Security Profile) one at a time against rust-idp's staging, and compares the results with the known failures and warnings in expected.json.
// Usage: node run.mjs [tail of a test name ...] (omit to run the whole plan)
// env: OIDF_TOKEN (token for the suite's API), STAGING_TEST_PASSKEY (passkey of the test account, JSON in CDP's WebAuthn form)
// The redirect alias is shared across the plan, so tests are not run in parallel.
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
// Tests that do not log in on the first visit (the suite's FAPI2SPFinalPAREnsureServerAcceptsReusedRequestUriBeforeAuthenticationCompletion)
const LOOK_FIRST = "par-ensure-reused-request-uri-prior-to-auth-completion-succeeds";
const onStaging = (u) => new URL(u).host === EXP.host;

async function newBrowser() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  // rust-idp picks the page language from Accept-Language. Fix it to Japanese so the button names have a known form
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
  // rust-idp refuses a passkey whose use count (signCount) does not go up, as a suspected copy. The saved key's count stays at its registration value, so
  // derive it from the time (seconds) so it grows on every run. Within one run, the authenticator adds 1 each time.
  const cred = { ...JSON.parse(KEY), signCount: Math.floor(Date.now() / 1000) - 1_700_000_000 };
  await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: cred });
  return { browser, page };
}

// Opens a URL the test hands out. On rust-idp's login page, passes with the passkey. A page that stays on staging (an error page) returns a screenshot.
// how: "login" (normal), "reject" (refuse the login), "look" (only open the login page and do nothing).
async function visit(page, url, how) {
  if (!onStaging(url)) throw new Error(`staging の外の URL: ${url}`);
  // If the previous test's login remains, the login page does not appear and the refuse/look actions cannot run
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
  // The suite removes a URL reported as visited from runner.browser.urls (BrowserControl.urlVisited).
  // What remains in the list are URLs not yet opened. For tests that open the same URL twice, add it back after reporting the first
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
      // Tests that reuse request_uri before authentication only open the login page the first time (no login) and log in the second time
      const how = mod.includes("user-rejects") ? "reject" : mod.includes(LOOK_FIRST) && opened === 0 ? "look" : "login";
      opened++;
      // Tell the suite before opening. Otherwise tests that wait for the visit (the reuse test above) stop after 120 seconds.
      // Telling it after opening leaves the suite's count one short when the login returns, and it treats the first visit as the login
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
