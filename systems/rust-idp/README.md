# rust-idp: conformance, ZAP and the non-functional table

This folder holds the checks for rust-idp (son-risa/rust-idp) that run outside rust-idp's own CI. The link and drift settings (`links.json`, `drift.json`, `run.sh`) are described in the top README. The three checks below moved here from the private req-tools-private on 2026-12-19. The owner decided to publish them, including the known failures and the open warnings, so that anyone can see how rust-idp is tested. Their earlier history stays in the archived private repo.

What is still not published: the secrets (in this repo's Actions secrets) and the monitoring alert thresholds and recipients. The thresholds live only in the alert policies in Cloud Monitoring, not in any repo. rust-idp's `docs/observability-alerts.md` names each alert and what it watches, without the values.

## Conformance tests (OIDF FAPI2)

`.github/workflows/rust-idp-conformance.yml` runs the OpenID Foundation conformance plan for rust-idp's staging (id-staging.amate.ai; FAPI2 Security Profile Final, 53 tests), one test at a time. It runs every Tuesday at 04:00 JST. A pull request that changes `conformance/` runs three tests. A pull request from a fork runs nothing, because it gets no secrets. Production is never tested.

How it works:

- `conformance/run.mjs` starts each test through the suite's API and opens the URL the test gives in Chrome (Playwright).
- On rust-idp's sign-in page it presses the sign-in button. The passkey is the staging test account's key, put in Chrome's virtual authenticator (CDP). Only the test where the user refuses to sign in (user-rejects-authentication) clears the cookies and presses Cancel. The test that reuses a request_uri before sign-in completes (par-ensure-reused-request-uri-prior-to-auth-completion-succeeds) only opens the sign-in page the first time, with cookies cleared, and signs in the second time.
- Each URL is reported to the suite before it is opened (`POST /api/runner/browser/{id}/visit`). Without this, a test that waits for the visit stops after 120 seconds as INTERRUPTED (the failures of 2026-12-07 and 12-14). Reporting after opening makes the suite count one visit too few when the browser comes back from sign-in, and the test FAILS as if it signed in on the first visit. The suite removes a reported URL from `runner.browser.urls`, so every URL left in that list is opened.
- A page that stays on staging after opening (an error page) is captured as an image for the suite. Such a test ends in REVIEW (waiting for a person).
- The results are compared with the known failures and warnings in `conformance/expected.json`. A new failure exits 1; an unreachable suite exits 3. Each test stops after 8 minutes.

rust-idp refuses a passkey whose use count (signCount) does not grow, as a possible copy, so `run.mjs` makes the count from the time in seconds. A local run does not break the next CI run.

Secrets (Actions secrets of this repo, registered by the owner on 2026-12-19):

- `OIDF_TOKEN`: the token for the suite's API.
- `STAGING_TEST_PASSKEY`: the staging test account's passkey (the CDP WebAuthn credential as JSON). The account was made on 2026-12-04 through `/oidc/signup`. Its mail address is not written here. If it leaks, it signs in to that staging test account only.

Run it locally:

```sh
cd systems/rust-idp/conformance
npm ci
OIDF_TOKEN=... STAGING_TEST_PASSKEY=... node run.mjs happy-flow   # leave out the names to run all
```

`DEBUG=1` prints where each opened page went and the start of its body to stderr.

Known failures: write the test name and the suite's item (`src`) in `known_failures` or `known_warnings` of `expected.json`, and the reason in `why`. When a failure goes away, the table says so; then remove it. As of 2026-12-19, the two known failures are the TLS 1.2 cipher suites, which Cloudflare's free plan cannot narrow, and the one warning is rust-idp's own `custom_endpoints` in discovery.

## ZAP baseline

`.github/workflows/rust-idp-zap.yml` runs the OWASP ZAP baseline against staging every Tuesday at 03:00 JST. The baseline is passive: it crawls and reads the responses, and sends no attack requests. The host is fixed to staging in the workflow, and the seeds and the report's hosts are checked against it.

- `zap/rules.tsv`: the rule id, IGNORE / WARN / FAIL, and the reason for each rule. A rule not listed is WARN. The run fails when a High-risk alert appears that is not IGNORE (`zap/judge.py`).
- `zap/hook.py`: adds the seed pages (sign-up, recovery, CIBA, sign-out, JWKS, invitation and an authorize request) to the spider.
- The report is kept as a run artifact for 14 days.

As of 2026-12-19, the open warnings are the CSP (the HTML pages allow inline scripts and styles; moving to nonces or hashes would close it) and Cross-Origin-Opener-Policy (not decided until it is known whether a relying party uses a pop-up). nosniff and Permissions-Policy are in place in rust-idp (`src/web/mod.rs`).

## Non-functional sorting table

`nonfunctional/ipa-2018.json` sorts all 238 items of IPA's non-functional requirements grade (2018) into rust-idp's seven lists, its non-functional list (`site/requirements/data/nonfunctional.json` in rust-idp, rows `NF-<n>`) or "not needed". `name`, `body` and `why` are in our own words; the standard's text is not copied. `nonfunctional/sort.md` is the reading table made by `nf-sort.ts`; do not edit it by hand.

`.github/workflows/rust-idp-nonfunctional.yml` checks the table against rust-idp's main every day and on each pull request, and fails when `sort.md` differs from what `nf-sort.ts` rebuilds:

```sh
node nf-sort.ts <rust-idp tree> --name rust-idp --table systems/rust-idp/nonfunctional/ipa-2018.json --out systems/rust-idp/nonfunctional/sort.md
```

How items are sorted is in `rules/nonfunctional.md`. The item numbers were matched against IPA's sheet and item list on 2026-12-04 with no gaps; eight pairs (16 items) are duplicates.

Decided by the owner on 2026-12-04:

- Published targets: availability 99.9% (NF-2), at most 1 hour of data lost and 4 hours to restore (NF-4), responses within 300 ms and 1 s and a cold start within 3 s (NF-7). They are targets, not contractual guarantees.
- Three items stay "not needed" with aligned reasons: C.5.3.1 (an open-source project promises no support period; only the latest version is maintained), E.10.1.2 (sized for about 30 users on the free tier; reconsider if users grow a lot) and E.3.1.2 (no outside security audit). In place of E.3.1.2, NF-31 promises our own checks against staging: the ZAP baseline every week, and the conformance tests every week and by hand before each release and on pull requests that change the authorization flow. Both run here.
