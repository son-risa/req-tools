# amate-apple: check settings and the map to AMATE

amate-apple (son-risa/amate-apple) is the iPhone and Mac app for AMATE. `links.json`, `drift.json` and `run.sh` are the check settings described in the top README; the ledger and its runner scripts are in amate-apple's `.vicara/`.

The files below moved here from the private req-tools-private on 2026-12-19. AMATE's lists and routes are public in son-risa/amate, so the map is made from the public repo. The earlier notes (including the mutation trials of 2026-12-08 and 12-09) stay in the archived private repo.

| File | What it is |
|---|---|
| `ios-calls.txt` | The requests the app sends to AMATE, as method and path (surveyed on 2026-12-07, 133 requests). Masked words are restored by the script |
| `amate-map.ts` | Maps each request in `ios-calls.txt` to the rows (A-xxx) of AMATE's six lists |
| `amate-map.json`, `amate-map.md` | The output of `amate-map.ts`. Do not edit by hand |
| `upstream-routes.json` | For each requirement detail of the app (`RD-xx`) that depends on how AMATE's server behaves, the AMATE routes (`METHOD /path`) it depends on. links.ts does not read it yet |
| `intake.sh` | The catalogue of six places where device-only promises are found (below) |

## Remaking the map

```sh
node systems/amate-apple/amate-map.ts --apple <amate-apple tree> \
  --base <son-risa/amate tree>/deploy/layers/amate/six-lists/base.json \
  --aliases <son-risa/amate tree>/src/api/browser-session.ts \
  --calls systems/amate-apple/ios-calls.txt --out systems/amate-apple/amate-map \
  --base-from "son-risa/amate <sha> deploy/layers/amate/six-lists/base.json" \
  --aliases-from "son-risa/amate <sha> src/api/browser-session.ts"
```

`API_ALIASES` in `browser-session.ts` maps the portal's `/api/*` to the core's `/v1/*`. The map of 2026-12-19 (son-risa/amate 0ee8620, amate-apple b4360f7): of 133 requests, 122 hit a row and 11 do not. The six rows A-214 to A-217, A-219 and A-220, which AMATE retired from its lists on 2026-12-14, no longer appear. AMATE's route list is `deploy/layers/amate/six-lists/links/routes.txt` in son-risa/amate.

## Where device-only promises are found

Promises that live only on the device cannot be found from AMATE's portal. `intake.sh` counts six places with grep; each line found is made a requirement detail, a non-functional row, or neither. Run it at the root of amate-apple after `scripts/prepare-qm.sh`, so that it counts the tree that is built (`Generated/qm/QM`, `Amate/`, `project.yml`) and not upstream lines that the patches remove.

```sh
bash <req-tools>/systems/amate-apple/intake.sh
```

| Place | Lines on 2026-12-07 (ed4dbef) | Where mostly | Requirement details, non-functional |
|---|---|---|---|
| 1. What the app declares to the OS (usage texts, entitlements, PrivacyInfo) | 7 | project.yml, PrivacyInfo.xcprivacy. No ATS exceptions or associated domains | RD-75, 82, 84, 85, NF-8 |
| 2. Secrets on the device (Keychain attributes, when they are deleted) | 10 | SessionVault, APIClient, AmateApp (writes by UI tests) | RD-66, 68 |
| 3. Files on the device (protection class, kept out of backup, when deleted) | 26 | DraftStore, UploadAttachment, FilePreview, NativeDictation, APIClient, NativeTheme | RD-68, 72, 73, 74 |
| 4. Ways in from outside (URL scheme, Universal Links, opening a notification) | 5 | CFBundleURLSchemes, the ASWebAuthenticationSession callback, AppDelegate. No onOpenURL or Universal Links | RD-69, 75, 76, 77 |
| 5. Where the device connects directly (OpenAI, logos, APNs) | 5 | URLSession.shared for logos, APIClient, registerForRemoteNotifications, ASWebAuthenticationSession, WebRTC | RD-78, 79, 80 |
| 6. How it connects (ATS, https only, sign out on 401) | 17 | Does not follow redirects, keeps no cookies or cache, 401, 10 https checks, http only in Debug | RD-67, 70, 71, 81, 82 |
