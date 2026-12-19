# amate-apple の要求と amate の 6 覧の行の対応

`systems/amate-apple/amate-map.ts` の出力（手で直さない）。入力は公開の son-risa/amate。

amate-apple `b4360f7`・amate の 6 覧 son-risa/amate 0ee8620 deploy/layers/amate/six-lists/base.json・API_ALIASES son-risa/amate 0ee8620 src/api/browser-session.ts。要求 133 本のうち、amate の行に当たった 122 本、当たらない 11 本。

目録（routes.md）にだけ在る道: `/api/apps/:id/:id`。ios-calls にだけ在る道: `/api/projects`・`/api/projects/:id`・`/api/projects/:id/members`・`/api/projects/:id/members/:id`・`/api/projects/:id/slack-channel`。

## 当たらない要求

| method | 道 | 外部の物×処理 | core の道 | 読み替え |
|---|---|---|---|---|
| GET | `/api/apps/:id/share` | XO-010 | `/api/apps/:id/share` | そのまま |
| POST | `/api/apps/:id/share` | XO-010 | `/api/apps/:id/share` | そのまま |
| PATCH | `/api/crons/:id` | XO-028 | `/v1/crons/:id` | API_ALIASES |
| DELETE | `/api/crons/:id` | XO-028 | `/v1/crons/:id` | API_ALIASES |
| POST | `/drop/:id` | XO-109 | `/drop/:id` | そのまま |
| POST | `/api/projects` |  | `/api/projects` | そのまま |
| PATCH | `/api/projects/:id` |  | `/api/projects/:id` | そのまま |
| PUT | `/api/projects/:id/slack-channel` |  | `/api/projects/:id/slack-channel` | そのまま |
| DELETE | `/api/projects/:id/slack-channel` |  | `/api/projects/:id/slack-channel` | そのまま |
| POST | `/api/projects/:id/members` |  | `/api/projects/:id/members` | そのまま |
| DELETE | `/api/projects/:id/members/:id` |  | `/api/projects/:id/members/:id` | そのまま |

## 全体

| method | 道 | 外部の物×処理 | core の道 | amate の行 |
|---|---|---|---|---|
| GET | `/me` | XO-110 | `/v1/web/me` | A-515 |
| GET | `/auth/desktop` | XO-107 | `/auth/desktop` | A-450 |
| POST | `/auth/desktop/redeem` | XO-108 | `/auth/desktop/redeem` | A-450 |
| GET | `/api/dictation` | XO-031 | `/v1/web/dictation` | A-457 |
| POST | `/api/dictation` | XO-031 | `/v1/web/dictation` | A-458 |
| POST | `/api/files/upload` | XO-035 | `/v1/files/upload` | A-122 |
| POST | `/api/blobs` | XO-011 | `/v1/web/blobs` | A-525 |
| GET | `/api/runs/:id/events` | XO-064 | `/v1/runs/:id/events` | A-227 |
| GET | `/api/runs/:id` | XO-063 | `/v1/runs/:id` | A-230 |
| GET | `/api/runs/active` | XO-068 | `/v1/runs` | A-229 |
| POST | `/api/runs/:id/signal` | XO-066 | `/v1/web/runs/:id/signal` | A-524 |
| PATCH | `/api/runs/:id/input` | XO-065 | `/v1/runs/:id/input` | A-228 |
| POST | `/api/runs/:id/withdraw` | XO-067 | `/v1/runs/:id/withdraw` | A-231 |
| GET | `/api/sessions` | XO-071 | `/v1/sessions` | A-263 |
| GET | `/api/contexts` | XO-025 | `/v1/contexts` | A-054 |
| POST | `/api/sessions/:id` | XO-072 | `/v1/sessions/:id` | A-466 |
| GET | `/api/sessions/:id` | XO-072 | `/v1/sessions/:id` | A-265 |
| GET | `/api/sessions/row` | XO-085 | `/v1/sessions/row` | A-260 |
| GET | `/api/sessions/:id/approvals` | XO-073 | `/v1/sessions/:id/approvals` | A-250 |
| POST | `/api/turn` | XO-091 | `/v1/web/turn` | A-526 |
| POST | `/api/approvals/:id` | XO-001 | `/v1/web/approvals/:id` | A-523 |
| POST | `/api/sessions/:id/goal/cancel` | XO-080 | `/v1/sessions/:id/goal/cancel` | A-258 |
| POST | `/api/sessions/:id/detach` | XO-077 | `/v1/sessions/:id/detach` | A-268 |
| POST | `/api/sessions/:id/fork` | XO-079 | `/v1/sessions/:id/fork` | A-267 |
| GET | `/api/sessions/:id/items/:id` | XO-081 | `/v1/sessions/:id/items/:id` | A-254 |
| GET | `/api/sessions/:id/children` | XO-076 | `/v1/sessions/:id/children` | A-253 |
| POST | `/api/sessions/:id/share` | XO-082 | `/v1/sessions/:id/share` | A-266 |
| GET | `/api/sessions/:id/background` | XO-074 | `/v1/sessions/:id/background` | A-252 |
| GET | `/api/sessions/:id/background/:id/output` | XO-075 | `/v1/sessions/:id/background/:id/output` | A-251 |
| GET | `/api/sessions/:id/side-chats` | XO-083 | `/v1/sessions/:id/side-chats` | A-467 |
| POST | `/api/sessions/:id/expand` | XO-078 | `/v1/sessions/:id/expand` | A-468 |
| GET | `/api/sessions/:id/swarm` | XO-084 | `/v1/sessions/:id/swarm` | A-261 |
| POST | `/api/sessions/:id/swarm` | XO-084 | `/v1/sessions/:id/swarm` | A-262 |
| GET | `/api/runtime-config` | XO-069 | `/v1/runtime-config` | A-234 |
| PUT | `/api/runtime-config` | XO-069 | `/v1/runtime-config` | A-235 |
| PUT | `/api/push/device` | XO-061 | `/v1/web/push/device` | A-582 |
| DELETE | `/api/push/device` | XO-061 | `/v1/web/push/device` | A-583 |
| GET | `/api/files/:id/content` | XO-034 | `/v1/files/:id/content` | A-123 |
| GET | `/api/playgrounds/:id` | XO-060 | `/v1/playgrounds/:id` | A-511 |
| GET | `/api/apps` | XO-002 | `/v1/apps` | A-087 |
| GET | `/api/apps/:id` | XO-003 | `/v1/apps/:id` | A-089 |
| POST | `/api/apps/:id/display-name` | XO-006 | `/v1/apps/:id/display-name` | A-092 |
| POST | `/api/apps/:id/embed-ancestors` | XO-007 | `/v1/apps/:id/embed-ancestors` | A-093 |
| POST | `/api/apps/:id/name` | XO-008 | `/v1/apps/:id/name` | A-092 |
| POST | `/api/apps/:id/archive` | XO-005 | `/v1/apps/:id/archive` | A-095 |
| POST | `/api/apps/:id/restore` | XO-009 | `/v1/apps/:id/restore` | A-095 |
| GET | `/api/apps/:id/share` | XO-010 | `/api/apps/:id/share` | （無し） |
| POST | `/api/apps/:id/share` | XO-010 | `/api/apps/:id/share` | （無し） |
| GET | `/api/composio/toolkits` | XO-021 | `/v1/composio/toolkits` | A-035 |
| GET | `/api/composio/connections` | XO-014 | `/v1/composio/connections` | A-028 |
| POST | `/api/composio/disconnect` | XO-015 | `/v1/composio/disconnect` | A-038 |
| POST | `/api/composio/authorize` | XO-013 | `/v1/composio/authorize` | A-040 |
| POST | `/api/composio/slack/reply-status` | XO-020 | `/v1/composio/slack/reply-status` | A-034 |
| POST | `/api/composio/slack/reply` | XO-019 | `/v1/composio/slack/reply` | A-033 |
| GET | `/api/composio/slack` | XO-016 | `/v1/composio/slack` | A-030 |
| POST | `/api/composio/slack/authorize` | XO-017 | `/v1/composio/slack/authorize` | A-032 |
| POST | `/api/composio/slack/complete` | XO-018 | `/v1/composio/slack/complete` | A-031 |
| GET | `/api/crons` | XO-027 | `/v1/crons` | A-062 |
| POST | `/api/crons/:id/run` | XO-029 | `/v1/crons/:id/run` | A-067 |
| PATCH | `/api/crons/:id` | XO-028 | `/v1/crons/:id` | （無し） |
| DELETE | `/api/crons/:id` | XO-028 | `/v1/crons/:id` | （無し） |
| GET | `/api/crons/:id/runs` | XO-030 | `/v1/crons/:id/runs` | A-060 |
| GET | `/api/files` | XO-033 | `/v1/files` | A-121 |
| PUT | `/api/ui-state` | XO-092 | `/v1/ui-state` | A-340 |
| GET | `/api/inbox` | XO-036 | `/v1/inbox` | A-137 |
| POST | `/api/inbox/sync-cron` | XO-041 | `/v1/loops/inbox/sync-cron` | A-158 |
| POST | `/api/inbox/selection` | XO-037 | `/v1/inbox/selection` | A-520 |
| GET | `/api/loops/:id/items/:id` | XO-053 | `/v1/loops/:id/items/:id` | A-166 |
| POST | `/api/loops/:id/items/:id/action` | XO-054 | `/v1/loops/:id/items/:id/action` | A-167 |
| POST | `/api/loops/:id/items/:id/followup` | XO-055 | `/v1/loops/:id/items/:id/followup` | A-168 |
| GET | `/api/loops/:id/items/:id/image` | XO-056 | `/v1/loops/:id/items/:id/image` | A-163 |
| POST | `/api/loops/:id/outputs/:id/decide` | XO-057 | `/v1/loops/:id/outputs/:id/decide` | A-169 |
| GET | `/api/inbox/sent` | XO-038 | `/v1/connectors/gmail/sent` | A-043 |
| GET | `/api/inbox/sent/:id` | XO-040 | `/v1/connectors/gmail/sent/:id` | A-044 |
| POST | `/api/inbox/sent-chat` | XO-039 | `/v1/loops/inbox/sent-chat` | A-159 |
| POST | `/api/keychain/approvals/:id` | XO-042 | `/v1/keychain/approvals/:id` | A-139 |
| GET | `/api/connectors` | XO-022 | `/v1/connectors/oauth/status` | A-047 |
| GET | `/api/keychain/overview` | XO-046 | `/v1/keychain/overview` | A-150 |
| POST | `/api/connectors/:id/start` | XO-023 | `/v1/connectors/oauth/:id/start` | A-513 |
| POST | `/api/connectors/revoke` | XO-024 | `/v1/connectors/oauth/revoke` | A-048 |
| DELETE | `/api/keychain/credentials/:id` | XO-043 | `/v1/keychain/credentials/:id` | A-144 |
| POST | `/api/keychain/grants/:id/revoke` | XO-045 | `/v1/keychain/grants/:id/revoke` | A-149 |
| POST | `/api/keychain/drops` | XO-044 | `/v1/keychain/drops` | A-146 |
| POST | `/drop/:id` | XO-109 | `/drop/:id` | （無し） |
| GET | `/api/loops` | XO-047 | `/v1/loops` | A-171 |
| GET | `/api/loops/:id` | XO-048 | `/v1/loops/:id` | A-173 |
| GET | `/api/loops/:id/ingestion` | XO-051 | `/v1/loops/:id/ingestion` | A-161 |
| PATCH | `/api/loops/:id` | XO-048 | `/v1/loops/:id` | A-174 |
| POST | `/api/loops/:id/triage/preview` | XO-058 | `/v1/loops/:id/triage/preview` | A-170 |
| PATCH | `/api/loops/:id/ingestion/:id` | XO-052 | `/v1/loops/:id/ingestion/:id` | A-162 |
| POST | `/api/loops/:id/fire` | XO-050 | `/v1/loops/:id/fire` | A-176 |
| POST | `/api/loops/:id/autopilot` | XO-049 | `/v1/loops/:id/autopilot` | A-177 |
| POST | `/api/loops/:id/ingestion` | XO-051 | `/v1/loops/:id/ingestion` | A-160 |
| GET | `/api/memory` | XO-059 | `/v1/memory` | A-187 |
| PATCH | `/api/memory` | XO-059 | `/v1/memory` | A-188 |
| DELETE | `/api/memory` | XO-059 | `/v1/memory` | A-189 |
| POST | `/api/projects` |  | `/api/projects` | （無し） |
| PATCH | `/api/projects/:id` |  | `/api/projects/:id` | （無し） |
| PUT | `/api/projects/:id/slack-channel` |  | `/api/projects/:id/slack-channel` | （無し） |
| DELETE | `/api/projects/:id/slack-channel` |  | `/api/projects/:id/slack-channel` | （無し） |
| POST | `/api/projects/:id/members` |  | `/api/projects/:id/members` | （無し） |
| DELETE | `/api/projects/:id/members/:id` |  | `/api/projects/:id/members/:id` | （無し） |
| GET | `/api/contexts/:id/ambient-policy` | XO-026 | `/v1/contexts/:id/ambient-policy` | A-052 |
| PUT | `/api/contexts/:id/ambient-policy` | XO-026 | `/v1/contexts/:id/ambient-policy` | A-053 |
| GET | `/api/channel-header-pin` | XO-012 | `/v1/channel-header-pin` | A-026 |
| PUT | `/api/channel-header-pin` | XO-012 | `/v1/channel-header-pin` | A-027 |
| GET | `/api/directory/resolve` | XO-032 | `/v1/directory/resolve` | A-102 |
| GET | `/api/user-model-auth/status` | XO-100 | `/v1/user-model-auth/status` | A-353 |
| POST | `/api/user-model-auth/account` | XO-093 | `/v1/user-model-auth/account` | A-355 |
| POST | `/api/user-model-auth/disconnect` | XO-099 | `/v1/user-model-auth/disconnect` | A-356 |
| POST | `/api/user-model-auth/claude/start` | XO-098 | `/v1/user-model-auth/claude/start` | A-351 |
| POST | `/api/user-model-auth/chatgpt/start` | XO-096 | `/v1/user-model-auth/chatgpt/start` | A-349 |
| POST | `/api/user-model-auth/api-key` | XO-094 | `/v1/user-model-auth/api-key` | A-354 |
| POST | `/api/user-model-auth/claude/complete` | XO-097 | `/v1/user-model-auth/claude/complete` | A-352 |
| POST | `/api/user-model-auth/chatgpt/poll` | XO-095 | `/v1/user-model-auth/chatgpt/poll` | A-350 |
| GET | `/api/skills` | XO-086 | `/v1/skills` | A-284 |
| GET | `/api/skills/:id` | XO-087 | `/v1/skills/:id` | A-286 |
| POST | `/api/skills` | XO-086 | `/v1/skills` | A-285 |
| PUT | `/api/skills/:id` | XO-087 | `/v1/skills/:id` | A-287 |
| DELETE | `/api/skills/:id` | XO-087 | `/v1/skills/:id` | A-288 |
| POST | `/api/skills/:id/restore` | XO-088 | `/v1/skills/:id/restore` | A-290 |
| POST | `/api/suggested-activities` | XO-089 | `/v1/suggested-activities` | A-325 |
| POST | `/api/suggested-activities/dismiss` | XO-090 | `/v1/suggested-activities/dismiss` | A-326 |
| GET | `/api/voice` | XO-101 | `/v1/web/voice` | A-457 |
| PUT | `/api/voice` | XO-101 | `/v1/web/voice` | A-584 |
| POST | `/api/voice/sessions` | XO-102 | `/v1/web/voice/sessions` | A-456 |
| GET | `/api/webhooks` | XO-103 | `/v1/webhooks` | A-364 |
| POST | `/api/webhooks/:id/enable` | XO-105 | `/v1/webhooks/:id/enable` | A-367 |
| POST | `/api/webhooks/:id/disable` | XO-104 | `/v1/webhooks/:id/disable` | A-367 |
| POST | `/api/webhooks` | XO-103 | `/v1/webhooks` | A-365 |
| GET | `/api/webhooks/:id/events` | XO-106 | `/v1/webhooks/:id/events` | A-362 |
| GET | `/api/search` | XO-070 | `/v1/sessions/search` | A-263 |
| GET | `/api/resources/search` | XO-062 | `/v1/resources/search` | A-223 |
