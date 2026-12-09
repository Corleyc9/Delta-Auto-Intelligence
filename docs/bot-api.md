# Tech Board bot API (v1.4)

This API lets a Teams assistant (for the "delta intelligence schedule" channel) make writer-level Tech Board changes.
- It writes only to the board's own tables (D1) and never to Tekmetric.
- Every change is logged in `board_change_log` with `source = 'teams-bot'`.

## Turn it on (Devin)

The key is a Cloudflare Worker secret. It is never stored in code, `wrangler.toml` or the repo. Until it is set, every bot request gets **503 (disabled)**.

1. Make a long random key, for example `openssl rand -hex 32`.
2. Set it on the Worker `delta-auto-intelligence`, using either:
   - Cloudflare dashboard → Workers & Pages → delta-auto-intelligence → Settings → Variables and Secrets → Add → type **Secret**, name `TECH_BOARD_BOT_KEY`, then paste the key and save/deploy.
   - or the command line: `npx wrangler secret put TECH_BOARD_BOT_KEY` (paste when asked).
3. Give the same key to the Teams assistant as its bearer token. Don't post it in chat or Teams.
4. To rotate the key, set a new value. To turn the API off, delete the secret.

## Calls

Every call sends `Authorization: Bearer <key>`. A wrong or missing key gets 401. The key is checked with a constant-time compare.

Times are minutes after 8:00 AM:
- 120 = 10:00 AM
- 300 = 1:00 PM

`date` is `YYYY-MM-DD` and defaults to today (Central).

| What | Request |
|---|---|
| List a day | `GET /api/tech-board/bot?date=2026-11-03` |
| Move a block | `POST /api/tech-board/bot` `{"action":"move","ro":"18402-J2","tech":"AN","startMinute":300}` |
| Resize | `{"action":"resize","ro":"18402-J1","durationMinutes":150}` |
| Add a block | `{"action":"add-block","tech":"SW","startMinute":120,"durationMinutes":60,"title":"Road test","linkedRo":"18402"}` |
| Add time off | `{"action":"add-time-off","tech":"BC","date":"2026-11-04","allDay":true,"reason":"Vacation"}` (or `startMinute`/`endMinute`) |
| Set % | `{"action":"set-percent","ro":"18402-J1","percent":50}` (100 marks it Done) |
| List schedule requests | `POST /api/tech-board/bot` `{"action":"list-schedule-requests"}` (add `"includeDone":true` for ones marked done in the last 3 days). `GET /api/tech-board/bot` also returns open `scheduleRequests` for the day. |
| Create a schedule request | `{"action":"add-schedule-request","text":"Put Bradley 38468 on Andrew this afternoon","by":"Devin"}` |
| Ack a schedule request | `{"action":"ack-schedule-request","id":12,"by":"Kody"}` (`done-schedule-request` is the same). Does not move or add a block. |
| List suggestions | `{"action":"list-suggestions"}` → `{ suggestions: [{ id, who, when, text, status, reply }] }` |
| Answer a suggestion | `{"action":"set-suggestion","id":4,"status":"Planned","reply":"On the next build"}`. Status is New, Planned, Done, or Declined. The reply shows on that person's `/tech` page. |
| Archive a suggestion | `{"action":"archive-suggestion","id":4}` hides it from the writer board, `/tech` and `list-suggestions`. Nothing is deleted and the reply is kept. `"archived":false` brings it back as Done. `{"action":"list-suggestions","includeArchived":true}` lists archived ones too. Sends no Teams message. |

**Fields:**
- `ro` is the board key from "List a day". For an RO with several jobs, each job has its own key, e.g. `18402-J2`.
- Add `"by":"Name"` to record who asked in Teams.

**Rules and replies:**
- The same rules as the writer screen apply. Blocks on the same RO (same car) never overlap. When a request would overlap, the block snaps to just after the conflicting job, and the reply's `notice` says why.
- Replies look like `{ "ok": true, "notice": "...", "date": "..." }`.

**Access:**
- Tech PIN sessions, including the shared shop login (username `tech`), can't reach this API; the server gate allows them only `/tech` and `/api/tech`.
- Only the actions above exist. PINs, deletes and pool-request approvals stay in the writer screen.
- Schedule requests are a shared writer inbox (`board_schedule_requests`). Creating or acking one does not place a job and does not write to Tekmetric. Use `move` / `add-block` when the work is actually scheduled.

## Notification feed (v1.5)

No webhook. The assistant polls this feed and posts each event to the **Delta Intelligence Schedule** Teams channel from the Delta Intelligence account, then acks it. Same bearer auth (`Authorization: Bearer $TECH_BOARD_BOT_KEY`).

`GET /api/tech-board/bot/events?since=<cursor>` returns
`{ "events": [{ "id", "type": "update" | "complete", "ro", "jobKey", "message", "createdAt" }], "cursor": <last id> }`.
`message` is ready to post: `Customer · RO#38001 · Alternator · Mike Cook: Need parts`.

`POST /api/tech-board/bot/events/ack` with `{ "ids": [12, 13] }` marks them posted; they never come back.

See docs/teams-notify.md for what creates events.

## Shop pulse (v1.6.50)

`GET /api/tech-board/bot/pulse` is read-only. Same bearer key (`Authorization: Bearer $TECH_BOARD_BOT_KEY`). A missing key is 503. A wrong key is 401. There is no POST.

The call does not claim jobs, change the board, or talk to Tekmetric. It reads the same stored rows the dashboard already shows. A figure the snapshots do not support is `null` with a `reason` on the roll-up fields. Nothing is estimated, and the response has no keys, PINs, or Tekmetric links.

`asOf` is today's date in Central time. Bands are the shared shop targets: **low** under $150, **caution** from $150 up to but not including $190, **good** at $190 and up, **not read** when the rate was not stored (a stored 0 counts as not read). On a verify row, **not read** is the same as not graded: it is not counted as low.

| Field | What it is |
|---|---|
| `verifyQueue` | The same waiting list as the Verify screen and the Overview Verify card, newest first. An RO is on it when Tekmetric's current label is Verify (or Verify Parts&Labor / Verify Parts/Labor), or when its estimate GP/hr is known and under the shared minimum. A rate that was not read does not count as low. After the reset cutoff is stored, a cycle first seen before that Central day stays off this list unless the current label is a confirmed Verify label. Each row: `roNumber`, `customer`, `vehicle`, `writer`, `estimateTotal`, `gpPerHour`, `band`, `enteredQueueAt`, `reason` (`label`, `lowGp`, `both`, or `notGraded`), `gradeNote` (`low GP/hr $X`, `not graded`, or null). |
| `breakEven` | Month-to-date gross profit from the daily End of Day snapshots the Weekly roll-up uses. `overhead` is $66,000. `percentCovered` and `remaining` come from that stored gross profit. `markerDay` is 13. `pace` is overhead × min(day, 13) / 13. `paceStatus` is `ahead`, `behind`, or `even`. Days with no snapshot are left out, not filled in. |
| `lastBusinessDay` | The previous Monday–Friday. `sales`, `grossProfit`, and `versusTarget` (sales minus the $3,000 daily target) are that day's End of Day snapshot. |
| `shopGpPerHour.weekToDate` | This Wednesday–Tuesday End of Day gross profit ÷ hours sold, when that snapshot is stored. |
| `shopGpPerHour.monthToDate` | Stored daily gross profit ÷ stored daily hours sold. It stays null when a stored day has no hours. |

## Verify reset (v1.6.50)

`POST /api/verifications/cleanup` with `{"mode":"reset","keepCreatedSince":"2026-12-06"}` closes pending cycles first seen before that Central day, unless the current Tekmetric label is confirmed Verify, Verify Parts&Labor, or Verify Parts/Labor. The row stays in history with status `cleared`, verified by `reset`, and note `reset 2026-12-09: older than 3 days, no Verify label`. It does not delete the row and it does not approve, authorize, send, or pay.

No repair-order created date is stored. `dateField` in the response is `diagnosed_at` (when the cycle first entered Verify, the same value as `enteredQueueAt`). `first_seen_at` is used when a later cycle stored an earlier time.

The response is `{ ok, mode, day, keepCreatedSince, dateField, dateFieldDetail, cleared, kept, keptByReason, lowGpCleared }`. `keptByReason.recent` is pending cycles first seen on or after the cutoff. `keptByReason.verifyLabel` is older cycles kept because the current label is a confirmed incoming Verify label. `lowGpCleared` is the ROs this run closed whose known GP/hr is under $150. Running it again does not clear those rows a second time. It stores the cutoff so an older not-graded cycle does not rejoin the queue. A new RO still joins when it has a Verify label or known GP/hr under $150.

Auth is a dashboard login, or `Authorization: Bearer $TECH_BOARD_BOT_KEY` (503 if the secret is unset, 401 if it is wrong). A POST with no mode still runs the label clear below.

## Verify backlog cleanup (v1.6.49)

`POST /api/verifications/cleanup` closes pending Verify cycles whose current Tekmetric label is confirmed and is not an incoming Verify label. The row stays in history with status `cleared` and note `auto-cleared YYYY-MM-DD: no Verify label in Tekmetric` (Central date). It does not delete the row and it does not approve, authorize, send, or pay.

A label counts as current only when the RO is on the latest Job Board snapshot, or the shop reader opened that repair order and posted the chip, or a label webhook stored the chip. `ro_diagnosis_watch` is not used. If the label cannot be confirmed, the RO is left pending and counted in `skipped`.

The response is `{ ok, day, cleared, skipped, kept, lowGpCleared, lowGpFlagged }`. `lowGpCleared` is the ROs this run closed that have a known GP/hr under the shared minimum, each with `roNumber`, `gpPerHour`, and `gradeNote` (`low GP/hr $X`). `lowGpFlagged` is that same list across earlier runs, so a later POST still shows them. Running it again does not clear those rows a second time.

Auth is a dashboard login, or `Authorization: Bearer $TECH_BOARD_BOT_KEY` (503 if the secret is unset, 401 if it is wrong). The shop reader runs this clear after each ticket audit. The off-board repair-order label check is off unless `verify_offboard_label_checks` is true. The default is false, so the reader does not open old repair orders.
