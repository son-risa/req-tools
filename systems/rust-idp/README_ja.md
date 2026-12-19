<!-- source: README.md@059f760ccbbc -->
# rust-idp：適合試験・ZAP・非機能の表

この folder には、rust-idp（son-risa/rust-idp）について、rust-idp 自身の CI の外で走らせる確かめを置く。照らしの設定（`links.json`・`drift.json`・`run.sh`）は、頭の README にある。下の 3 つの確かめは、2026-12-19 に非公開の req-tools-private からここへ移した。rust-idp がどう試験されているかを誰でも見られるように、わかっている赤やまだ開いている警告も含めて公開すると、オーナーが決めた。それより前の経緯は、アーカイブした非公開の repo に残る。

まだ公開しないもの：秘密（この repo の Actions の secrets）と、監視の警報のしきい値・知らせ先。しきい値は Cloud Monitoring の警報の設定にだけあり、どの repo にも置かない。rust-idp の `docs/observability-alerts.md` には、警報の名と何を見るかだけを書き、値は書かない。

## 適合試験（OIDF FAPI2）

`.github/workflows/rust-idp-conformance.yml` は、OpenID Foundation の試験官の計画を、rust-idp の staging（id-staging.amate.ai。FAPI2 Security Profile Final、53 本）に 1 本ずつ流す。毎週火曜 04:00 JST に走る。`conformance/` を変える PR では 3 本だけ流す。fork からの PR は秘密を受け取れないので、何も流さない。本番には当てない。

動き：

- `conformance/run.mjs` が、試験官の API で試験を起動し、試験が出す URL を Chrome（Playwright）で開く。
- rust-idp のログインの頁では、ログインの釦を押す。passkey は、Chrome の仮想の認証器（CDP）に入れた staging の試験用アカウントの鍵で通る。ログインを断る試験（user-rejects-authentication）だけは、cookie を消してキャンセルを押す。request_uri をログインが済む前に使い回す試験（par-ensure-reused-request-uri-prior-to-auth-completion-succeeds）は、1 回目は cookie を消してログインの頁を開くだけにし、2 回目でログインする。
- URL は開く前に 1 本ずつ試験官に知らせる（`POST /api/runner/browser/{id}/visit`）。知らせないと、開いたかを待つ試験は 120 秒で止まり INTERRUPTED になる（2026-12-07 と 12-14 の赤）。開いた後に知らせると、ログインから戻る時点で試験官の数える回数が 1 つ足りず、1 回目でログインしたと見なされて FAILED になる。知らせた URL は試験官が `runner.browser.urls` から外すので、その一覧に残っている URL をすべて開く。
- 開いた後も staging に留まった頁（エラーの頁）は、画像を撮って試験官に出す。その試験は REVIEW（人の確かめ待ち）で終わる。
- 結果を `conformance/expected.json` のわかっている赤・警告と比べる。新しい赤があれば終わりの値 1、試験官に届かなければ 3。1 本は 8 分で打ち切る。

rust-idp は、使用回数（signCount）が増えない passkey を写しの疑いで断るので、`run.mjs` は回数を時刻（秒）から作る。手元で流しても、次の CI は壊れない。

秘密（この repo の Actions の secrets。2026-12-19 にオーナーが登録）：

- `OIDF_TOKEN`：試験官の API のトークン。
- `STAGING_TEST_PASSKEY`：staging の試験用アカウントの passkey（CDP の WebAuthn の credential の JSON）。アカウントは 2026-12-04 に `/oidc/signup` で作った。メールアドレスはここに書かない。漏れても、入れるのはその staging の試験用アカウントだけ。

手元で流す：

```sh
cd systems/rust-idp/conformance
npm ci
OIDF_TOKEN=... STAGING_TEST_PASSKEY=... node run.mjs happy-flow   # 名前を省くと全部
```

`DEBUG=1` で、開いた頁の行き先と本文の頭を stderr に出す。

わかっている赤：`expected.json` の `known_failures` か `known_warnings` に、試験の名前と試験官の項目（`src`）を書き、理由を `why` に書く。赤が消えると表にそう出るので、そのとき消す。2026-12-19 の時点で、わかっている赤の 2 件は TLS 1.2 の暗号の組（Cloudflare の無料の plan では絞れない）、警告の 1 件は discovery にある rust-idp 独自の `custom_endpoints`。

## ZAP の baseline

`.github/workflows/rust-idp-zap.yml` は、毎週火曜 03:00 JST に、OWASP ZAP の baseline を staging に当てる。baseline は受け身の検査で、頁をたどって応答を読むだけで、攻撃の要求は送らない。host は workflow で staging に固定し、起点と報告の host をそれと照らす。

- `zap/rules.tsv`：規則の id、IGNORE / WARN / FAIL、規則ごとの理由。載っていない規則は WARN。IGNORE でない危険度 High の警告が出たら落とす（`zap/judge.py`）。
- `zap/hook.py`：起点の頁（登録・回復・CIBA・ログアウト・JWKS・招待と、authorize の要求）を spider に足す。
- 報告は run の成果物に 14 日置く。

2026-12-19 の時点で開いている警告は、CSP（HTML の頁が inline の script と style を許している。nonce か hash に移せば閉じる）と Cross-Origin-Opener-Policy（ポップアップで使う RP があるかが分かるまで決めない）。nosniff と Permissions-Policy は rust-idp に入っている（`src/web/mod.rs`）。

## 非機能の振り分けの表

`nonfunctional/ipa-2018.json` は、IPA の非機能要求グレード 2018 の 238 項目すべてを、rust-idp の 7 覧・非機能要件リスト（rust-idp の `site/requirements/data/nonfunctional.json`、行は `NF-<数>`）・対象外に振り分ける。`name`・`body`・`why` は自分の言葉で書き、規格の文は写さない。`nonfunctional/sort.md` は `nf-sort.ts` が作る読む表で、手で直さない。

`.github/workflows/rust-idp-nonfunctional.yml` は、毎日と PR ごとに表を rust-idp の main と照らし、`sort.md` が `nf-sort.ts` の作り直したものと違えば落とす：

```sh
node nf-sort.ts <rust-idp の木> --name rust-idp --table systems/rust-idp/nonfunctional/ipa-2018.json --out systems/rust-idp/nonfunctional/sort.md
```

振り分け方は `rules/nonfunctional.md` にある。項番は 2026-12-04 に IPA の活用シートと項目一覧に突き合わせ、ずれは無かった。重複の組は 8 組（16 項目）。

2026-12-04 にオーナーが決めたこと：

- 公開する目標：稼働率 99.9%（NF-2）、失ってよいデータは最大 1 時間で戻すまで 4 時間（NF-4）、応答 300 ms と 1 秒・cold start 3 秒（NF-7）。どれも目標で、契約の保証ではない。
- 理由をそろえて対象外のままにする 3 項目：C.5.3.1（オープンソースなので保守の期間は約束しない。保守するのは最新の版だけ）、E.10.1.2（無料枠で約 30 人の規模を前提にする。利用者が大きく増えたら考え直す）、E.3.1.2（外部の業者の診断は受けない）。E.3.1.2 の代わりに、NF-31 で staging への自前の確かめを約束する：毎週の ZAP の baseline と、毎週の適合試験、版を出す前と認可の流れを変える PR では手で流す適合試験。どちらもここで走る。
