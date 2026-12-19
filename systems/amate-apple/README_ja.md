<!-- source: README.md@5274a21c359f -->
# amate-apple：照らしの設定と AMATE への対応表

amate-apple（son-risa/amate-apple）は、AMATE の iPhone と Mac のアプリ。`links.json`・`drift.json`・`run.sh` は、頭の README にある照らしの設定。台帳とその走らせ役の script は、amate-apple の `.vicara/` にある。

下の file は、2026-12-19 に非公開の req-tools-private からここへ移した。AMATE の一覧と経路は公開の son-risa/amate にあるので、対応表は公開の repo から作る。それより前の覚え書き（2026-12-08・12-09 の変異の試しも含む）は、アーカイブした非公開の repo に残る。

| file | 何か |
|---|---|
| `ios-calls.txt` | アプリが AMATE に出す要求の method と道（2026-12-07 の調べ。133 本）。伏せ字の語は台本が戻す |
| `amate-map.ts` | `ios-calls.txt` の要求を、AMATE の 6 覧の行（A-xxx）に対応づける |
| `amate-map.json`・`amate-map.md` | `amate-map.ts` の出力。手で直さない |
| `upstream-routes.json` | アプリの要件詳細（`RD-xx`）のうち AMATE のサーバの振る舞いに頼るものについて、頼っている AMATE の経路（`METHOD /path`）。links.ts はまだ読まない |
| `intake.sh` | 端末だけの約束を拾う 6 つの場所の目録（下） |

## 対応表を作り直す

```sh
node systems/amate-apple/amate-map.ts --apple <amate-apple の木> \
  --base <son-risa/amate の木>/deploy/layers/amate/six-lists/base.json \
  --aliases <son-risa/amate の木>/src/api/browser-session.ts \
  --calls systems/amate-apple/ios-calls.txt --out systems/amate-apple/amate-map \
  --base-from "son-risa/amate <sha> deploy/layers/amate/six-lists/base.json" \
  --aliases-from "son-risa/amate <sha> src/api/browser-session.ts"
```

`browser-session.ts` の `API_ALIASES` は、portal の `/api/*` を core の `/v1/*` に読み替える。2026-12-19 の表（son-risa/amate 0ee8620、amate-apple b4360f7）：要求 133 本のうち、行に当たった 122 本、当たらない 11 本。AMATE が 2026-12-14 に一覧から外した A-214〜A-217・A-219・A-220 の 6 行は、もう出ない。AMATE の経路の一覧は、son-risa/amate の `deploy/layers/amate/six-lists/links/routes.txt`。

## 端末だけの約束を拾う場所

端末の中にだけある約束は、AMATE の portal からは拾えない。`intake.sh` が 6 つの場所を grep で数え、見つかった行ごとに、要件詳細にするか、非機能の行にするか、どちらにもしないかを決める。build される木（`Generated/qm/QM`・`Amate/`・`project.yml`）を数え、パッチで消える上流の行を数えないように、amate-apple の根で `scripts/prepare-qm.sh` の後に流す。

```sh
bash <req-tools>/systems/amate-apple/intake.sh
```

| 場所 | 2026-12-07（ed4dbef）の行 | 主な在処 | 要件詳細・非機能 |
|---|---|---|---|
| 1. OS への申告（用途の文・entitlements・PrivacyInfo） | 7 | project.yml・PrivacyInfo.xcprivacy。ATS の例外・associated domains は無い | RD-75・82・84・85、NF-8 |
| 2. 端末の秘密（Keychain の属性・消す時） | 10 | SessionVault・APIClient・AmateApp（UI 試験の書き込み） | RD-66・68 |
| 3. 端末の file（保護の級・backup から外す・消す時） | 26 | DraftStore・UploadAttachment・FilePreview・NativeDictation・APIClient・NativeTheme | RD-68・72・73・74 |
| 4. 外から入る口（URL scheme・Universal Link・通知を開く） | 5 | CFBundleURLSchemes・ASWebAuthenticationSession の callback・AppDelegate。onOpenURL・Universal Link は無い | RD-69・75・76・77 |
| 5. 端末から直接つなぐ先（OpenAI・logo・APNs） | 5 | logo の URLSession.shared・APIClient・registerForRemoteNotifications・ASWebAuthenticationSession・WebRTC | RD-78・79・80 |
| 6. 通信の構え（ATS・https だけ・401 でサインアウト） | 17 | redirect を辿らない・cookie と cache を持たない・401・https の確かめ 10 か所・Debug だけの http | RD-67・70・71・81・82 |
