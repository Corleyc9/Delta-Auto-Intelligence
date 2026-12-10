# Delta Auto Intelligence

Internal management dashboard for **Delta Auto & Towing** (Canton, MS). A shop-floor Windows PC stays signed into Tekmetric, Steer, and NAPA. A visible Python/Playwright reader copies report and Job Board data into this Cloudflare Worker dashboard.

This rebuild keeps the existing business behavior (Wednesday–Tuesday `America/Chicago` week, targets, payroll tables, API payloads) while hardening the reader and splitting the dashboard UI into shop / front / office views.

This repository does **not** publish to `deltaintelligence.cc`. Domain cutover is a later, explicit step owned by the shop.

## Architecture

- **Dashboard:** Vinext `0.0.50` (Next-compatible React 19 / TypeScript / Vite) running as a Cloudflare Worker
- **Database:** Cloudflare D1 through logical binding `DB`
- **Object storage:** Cloudflare R2 through logical binding `BUCKET` (lot-walk videos and schedule screenshots). Runtime also accepts a legacy `delta_auto_lot_walks` binding name if an older Worker still uses it.
- **Shop reader:** Python 3 + Playwright Chromium, persistent visible Chrome profile under `%LOCALAPPDATA%\DeltaAutoReader`
- **Tekmetric webhooks:** authenticated `POST /api/webhooks/tekmetric` (optional unguessable path token) for Custom Integration live events
- **Auth:** shared dashboard user `delta`; payroll then asks for `PAYROLL_PIN`; tech PIN sessions stay on `/tech`; Cfo calls payroll with `Authorization: Bearer $PAYROLL_BOT_KEY`; reader posts with `x-reader-key`

Tekmetric shop URLs are shop **4326**. Do not invent new shop IDs, pay tables, or target numbers.

## Ask GM backup (Grok Bot)

While signed in, the dashboard header includes **Ask GM backup** next to Sign out. That control is a deep link into the **Grok Bot desktop app** (`grokbot://…`) for Devin’s shop GM backup chat. The Grok Bot app must be installed on the machine; the dashboard does not host that conversation itself.

## Local development

Requires Node.js `>=22.13.0` and Linux helpers (`flock`, GNU `timeout`) for the Sites-oriented scripts. Python 3 is only needed to run the Windows-reader parser fixtures (`reader/tests`); Cloudflare Workers Git builds pack the downloadable ZIP with Node and do not need `python3`.

```bash
npm run install:ci          # locked Sites install; uses scripts/sites-env.sh
# If install:ci cannot run outside the Sites image:
npm ci

npm run pack:reader         # rebuilds public/downloads/delta-auto-reader.zip (Node, no python3)
npm run build               # packs the reader, then vinext build + artifact check
npm test                    # pack, build, Node tests; Python parser fixtures when python3 exists
npm run validate:artifact   # checks dist/server/index.js after a build
npm run dev                 # local Vite/Wrangler preview
```

`npm run pack:reader` is also invoked by `npm run build`, so changing any file under `reader/` and building refreshes the downloadable ZIP, `reader/build-hash.json`, and `public/reader-version.json`. Those three must always share the same 12-character hash.

Worker name and bindings for `npx wrangler deploy` are in `wrangler.toml`: Worker `delta-auto-intelligence`, D1 `DB`, R2 `BUCKET` (runtime also accepts a legacy R2 binding named `delta_auto_lot_walks`).

## Secrets (names only)

Configure these on the Worker. Never commit values.

| Name | Used for |
| --- | --- |
| `DASHBOARD_PASSWORD` | Shared login for user `delta` |
| `TECH_SCHEDULE_PIN` | Optional override for the shop schedule PIN (username `tech`). Leave unset and set the PIN on the Tech Board instead. Never commit the value. |
| `DASHBOARD_SESSION_SECRET` | Signs `delta_dashboard_session` (falls back to the dashboard password if unset) |
| `PAYROLL_PIN` | Optional. If this Worker secret is set, it is the payroll PIN and it wins over a PIN saved in the app. If it is not set, the first visit to `/payroll` after the dashboard login asks Devin to create a 4–8 digit PIN. Only a salted hash is stored in D1. |
| `PAYROLL_BOT_KEY` | Optional Worker secret for Cfo. If it is unset, open Payroll → Settings → **Connect Cfo**. The key is shown once. Only its hash is stored. The bot API stays off until a secret or a saved key exists. |
| `PAYROLL_CFO_WEBHOOK_URL` | Where a new payroll request is POSTed. A plain variable is fine. |
| `PAYROLL_CFO_WEBHOOK_SECRET` | HMAC-SHA256 secret for `X-Payroll-Signature`. Store it as a Worker secret. |
| `PAYROLL_PASSWORD` | Unused. The old second password is not used. Payroll uses the PIN created on `/payroll`, or `PAYROLL_PIN` when that secret is set. |
| `PAYROLL_SESSION_SECRET` | Unused. It signed the old `delta_payroll_session` cookie. |
| `READER_API_KEY` | Windows reader `x-reader-key` |
| `SITES_MACHINE_TOKEN` | Optional Sites dispatch header; local/Cloudflare deploys can use a placeholder |
| `AI_ENCRYPTION_KEY` | Encrypts the optional stored OpenAI key for Delta AI |
| `TEKMETRIC_WEBHOOK_PATH_TOKEN` | Unguessable path segment for the Custom Integration URL (`/api/webhooks/tekmetric/<token>`). Generate with `openssl rand -hex 32`. |
| `TEKMETRIC_WEBHOOK_SECRET` | Optional shared secret. Put it in the webhook URL as `?secret=...` (Tekmetric’s Custom Integration UI is name + URL + event checkboxes; it does not document HMAC). Also accepted as `X-Tekmetric-Webhook-Secret`, `Authorization: Bearer`, or HMAC-SHA256 if a signature header is ever sent. |
| `TEKMETRIC_SHOP_ID` | Optional. Defaults to `4326`. Events with a different shop id are stored but do not change shop signals. |
| `TEKMETRIC_VERIFY_LABEL` | Optional. Exact Tekmetric Job Board label applied after dashboard **Verified**. Defaults to `Verified/Send Estimate` (slash, no spaces — confirmed on Devin’s teach demo). Set this only if the live chip text ever changes. |
| `BAYSCAN_DEVICE_KEY` | Bay Scan devices. `POST /api/bayscan/scan`, `POST /api/bayscan/photo-request`, `POST /api/bayscan/scan-request/claim`, and `POST /api/bayscan/scan-request/status`. One shared secret, or per-bay `bay1:<secret>,bay2:<secret>`. Never a Tekmetric credential. |

Logical bindings in `wrangler.toml` and `.openai/hosting.json`: `d1` = `DB`, `r2` = `BUCKET`. This rebuild does not reuse the previous Sites `project_id`.

## Windows reader install

1. Download `public/downloads/delta-auto-reader.zip` from the dashboard **Download Windows reader** button (the hash next to Download must match **Reader build** on the dashboard).
2. Unzip on the shop PC.
3. Run `install-reader.ps1` in PowerShell. It copies the full package (`reader.py`, parsers, `version.py`, `build-hash.json`, scripts) into `%LOCALAPPDATA%\DeltaAutoReader`, creates a venv, and installs Playwright Chromium.
4. Paste the dashboard URL, reader key, and machine token when prompted (`--configure` is interactive on purpose).
5. Sign into Tekmetric, Steer, and NAPA **yourself** in the visible Chrome window. The reader never stores those passwords and will not type credentials.
6. Optionally run `register-scheduled-task.ps1` while logged in as the same Windows user. The task must be interactive (visible desktop). Do not install it as a Windows service.

The reader logs `Delta Auto reader {version}+{hash} starting`. If the shop PC hash does not match the dashboard Download hash, reinstall from the ZIP.

When Tekmetric, Steer, or NAPA needs a human sign-in, the loop reports **Needs Attention** and continues. It never blocks on `input()` during sync. Empty Job Board, shop, Steer, or Goal Miss scrapes are refused so the last valid snapshot stays in D1.

## Windows reader cadence (D1 / CPU)

Defaults are slower than the original ~1 minute Job Board loop so the shop PC and Cloudflare D1 free-tier row reads last through a Canton workday. Existing `reader-config.json` files that still have `sync_minutes: 1` are upgraded on the next start.

| Work | Default | Notes |
| --- | --- | --- |
| Main loop / Job Board | **8 minutes** | `sync_minutes`. Needs Attention still posts every cycle. |
| Full End of Day / technician / writer reports (Today, this week, last week) | **20 minutes** | `full_report_minutes`. Not every 5 minutes. |
| WIP ticket audit + Goal Miss scrape | **60 minutes** | `wip_audit_minutes`. Was ~20 minutes. |
| Schedule screenshots | **Hourly, 7am–7pm Central** | Unchanged on purpose; still not more than once per hour. |
| Steer hot list | **6 hours** | Unchanged. |
| Vehicle-history customer crawl | **Overnight only, 10pm–6am Central** | `vehicle_history_mode` default `overnight`. Set `off` to pause entirely, or `always` only if you accept daytime D1/CPU. Batches of 2 customers, 20 minutes apart, during that window. |

Reinstall the reader ZIP from the dashboard after this build so the shop PC actually runs the new loop. Editing `reader-config.json` by hand is optional.

## Tech Board schema (v1.6.51)

Every Tech Board request was creating its D1 tables again (about 50 statements). The shop Mac claims a photo every few seconds, and the reader and the board hit the same routes, so D1 sometimes answered HTTP 500 because the database was overloaded for that 10 second window.

Setup now runs once per Worker isolate and is checked again after 10 minutes. Calls that overlap share that one run. A failed setup is tried again on the next request. Deploy the Worker. The shop PC reader build is unchanged.

## D1 read burst (v1.6.52)

The Job Board snapshot table stored a full copy of the board on every reader sync and never deleted one. The dashboard (every 30 seconds), the Tech Board (every 60 seconds), the shop pulse, and Verify cleanup each asked for the newest row with `WHERE repair_orders_json <> '[]' ORDER BY captured_at`. That filter is on the JSON itself, and the table has no index for it, so D1 read every stored snapshot. Reads now take the newest rows by the primary key and skip an empty payload in memory. Each sync also deletes up to 25 snapshots older than the newest 48.

The photo claim every few seconds listed every open photo request and then counted photos on each one. A fresh request is left alone. Only a request that is old enough to expire is touched. Photo lists for the board read the photos for those scans, not every photo ever stored. The Pi's photo-request status includes `seqs`, the camera numbers already stored (1 bay, 2 door, 3 cam-3, 4 cam-4).

A scan now queues 5 Tekmetric attach jobs (the report and 4 photos). The reader claim default is 10, which is the existing cap, and the jobs still come oldest first. The reader does not send a smaller Bay Scan limit.

## GM dashboard

Overview is a four-card glance a GM can read without opening anything else. The Verify queue is the large card when repair orders are waiting. An RO is waiting when Tekmetric currently has a Verify label, or when its estimate GP per hour is under the shared minimum ($150 in `reader/shop_targets.json`). A rate that has not been read is shown as not graded and is not counted as low. Next to it: month-to-date gross profit against $66,000 overhead with the day-13 marker, sales pace (today against $3,000, or the week against $60,000), and this week's shop GP/hr ($150 floor, $190 goal). Color is only for a figure that needs a look. Needs Attention, aged WIP, GP flags, billed hours, car count, ARO, hours per RO, the recovery grid, labor, A/R, technician bars, the sales trend, webhook signals, and Ask Delta AI stay on that screen under **More stats**, collapsed until opened. Nothing was removed.

GP per labor hour is judged from `reader/shop_targets.json` (also imported by `app/lib/goals.ts`): under $150 is low, $150 up to but not including $190 is caution, and $190 and up is good. The $150 floor is the rate needed for a 15% net. The previous single line was $170. The Verify queue shows that band before **Verified / Send Estimate**. **Weekly**, under More, rolls up writer and tech GP/hr, posted or billed hours, daily sales against a $3,000 target, and progress toward $66,000 of monthly overhead with a marker on calendar day 13. Those figures come only from reader snapshots already in D1. The $60,000 weekly sales goal is unchanged. Margin percent stays 60% target / 58% acceptable.

The left rail keeps **Overview**, **Verify**, and **Board** in sight. Lot Walk, Goal Miss ticket detail, Ticket Auditor, Warranty, AI Review, Leads, Writers, Schedule, Payroll, Reader, and Settings are under **More**. Nothing was deleted.

**This month** is hidden until the reader captures a real monthly range. The picker is Today / this week / last week only. Sample monthly numbers are not shown as if they were live.

**Ask GM backup** stays in the header. Tekmetric Custom Integration webhook paths are unchanged. Do not invent a Tekmetric API. Webhooks and the shop PC reader remain the only live data paths.

## Verify → Tekmetric label

Dashboard **Verified** still saves immediately (including when the shop PC is offline). It also enqueues a durable job keyed by RO# so the Windows reader can change that RO’s Tekmetric Job Board label on the next loop.

- **Default label string:** `Verified/Send Estimate` (slash, no spaces — confirmed on Devin’s Job Board dropdown teach demo; orange/red chip). Incoming tags `Verify`, `Verify Parts&Labor`, and `Verify Parts/Labor` still mean *needs review* and are not written back.
- **Override:** Worker env/secret `TEKMETRIC_VERIFY_LABEL` (no code change). Leave unset unless the live chip text ever changes.
- **UI:** Verify history shows Tekmetric label **waiting for shop reader** / **applying** / the applied name / **failed** plus the reader error.
- **Behavior:** the shop reader uses the signed-in Chrome profile on **Job Board ACTIVE column view** (`shop 4326`). It opens the status/label dropdown **on the RO card** and selects `Verified/Send Estimate`, replacing e.g. In-Progress. RO deep links look like `/admin/shop/4326/repair-orders/{internalId}` and are a fallback only; a session-expired redirect becomes Needs Attention, not a burned job. No Tekmetric password is stored on the Worker.

After deploy, reinstall the reader ZIP from the dashboard so the shop PC loop actually claims these jobs.

## Verify queue reset (v1.6.50)

On 12/9/2026 the Verify screen is cleared down to two kinds of repair orders: ones first seen in Verify on or after 2026-12-06 Central, and ones Tekmetric currently confirms as Verify, Verify Parts&Labor, or Verify Parts/Labor. Everything else that is still pending is cleared, including rows whose label was never confirmed. Cleared rows stay in history with the note `reset 2026-12-09: older than 3 days, no Verify label`.

No repair-order created date is stored. The reset uses `diagnosed_at`, the time the cycle first entered Verify (the same moment the pulse shows as `enteredQueueAt`). A later cycle for that RO uses `first_seen_at` when that earlier time is stored.

```
POST /api/verifications/cleanup
Authorization: Bearer $TECH_BOARD_BOT_KEY
Content-Type: application/json

{"mode":"reset","keepCreatedSince":"2026-12-06"}
```

A dashboard login works in place of the bearer key. The call is safe to repeat. The response counts `cleared` and `keptByReason` (`recent`, `verifyLabel`) and lists `lowGpCleared` for cleared ROs whose known GP/hr is under $150. It stores the cutoff, so an older not-graded cycle does not come back. A new RO from today still joins Verify when it has a Verify label or its GP/hr is under $150. The call does not approve, authorize, send, or pay.

The off-board label check that opens repair-order pages is off unless `verify_offboard_label_checks` is true in the reader config. The default is false. Reinstall the reader ZIP so the shop PC picks that up. The reader still does not open old backlog ROs.

A POST with no body still runs the v1.6.49 clear: only a confirmed label that is not Verify.

## Verify queue cleanup (v1.6.49)

Pending cycles used to stay open until someone clicked Verified, including ROs that no longer have a Verify label. The clear closes those cycles without deleting them.

An RO is cleared only when its **current** Tekmetric label is known and is not Verify, Verify Parts&Labor, or Verify Parts/Labor. Current means the RO is on the latest Job Board snapshot, the reader opened that repair order and read the chip, or a label webhook stored the chip. The old diagnosis-watch label is not used. If the label is not confirmed, the RO stays in the queue and the response counts it as skipped.

`POST /api/verifications/cleanup` with a dashboard login, or `Authorization: Bearer $TECH_BOARD_BOT_KEY`, and no reset mode. The reader runs the same clear after each ticket audit. It is safe to run more than once. `lowGpCleared` in the response, and `lowGpFlagged` on later runs, lists cleared backlog ROs whose known estimate GP/hr is under the shared minimum, with a note like `low GP/hr $120.50`. The worker log line starts with `verify cleanup low-gp`. Repair orders opened for low GP after this release stay in the queue. The clear never approves, authorizes, sends, or pays.

The hourly ticket audit only grades estimates and WIP that are on the Job Board. Digits-only RO matching still joins an audit row when the RO is in it (`RO#38775` and `38775`). Opening other repair-order pages for a label read is off in v1.6.50 unless the reader config sets `verify_offboard_label_checks` to true.

## Tekmetric Custom Integration (webhooks)

The shop does not have a full Tekmetric API. Use Custom Integration webhooks for live events, and keep the Windows reader for reports and Job Board detail.

Tekmetric’s Custom Integration / Webhooks UI (admin: **Settings → Integrations → Webhooks → Add Webhook**) exposes a name, a destination URL, and event checkboxes. Public partner docs do not show a signature secret field. This receiver therefore uses **URL secrecy** plus an optional shared secret you can paste into that URL.

### Worker secrets

```bash
openssl rand -hex 32   # TEKMETRIC_WEBHOOK_PATH_TOKEN
openssl rand -hex 32   # TEKMETRIC_WEBHOOK_SECRET (optional but recommended)
npx wrangler secret put TEKMETRIC_WEBHOOK_PATH_TOKEN
npx wrangler secret put TEKMETRIC_WEBHOOK_SECRET
```

Never commit the values. If neither secret is set, the endpoint returns 401 (fail closed).

### URL to paste into Tekmetric

Replace the host with the Worker that actually serves the dashboard (do not assume `deltaintelligence.cc` was updated by this repo):

```
https://<dashboard-host>/api/webhooks/tekmetric/<TEKMETRIC_WEBHOOK_PATH_TOKEN>?secret=<TEKMETRIC_WEBHOOK_SECRET>
```

Path-only also works if only `TEKMETRIC_WEBHOOK_PATH_TOKEN` is configured:

```
https://<dashboard-host>/api/webhooks/tekmetric/<TEKMETRIC_WEBHOOK_PATH_TOKEN>
```

If you only set `TEKMETRIC_WEBHOOK_SECRET`, use:

```
https://<dashboard-host>/api/webhooks/tekmetric?secret=<TEKMETRIC_WEBHOOK_SECRET>
```

If both secrets are set, both must match. If Tekmetric later sends `X-Tekmetric-Signature` / `X-Hub-Signature-256`, HMAC-SHA256 of the raw body is verified with `TEKMETRIC_WEBHOOK_SECRET`.

### Create the integration

1. Sign into Tekmetric as an admin.
2. Open **Settings → Integrations**.
3. Scroll to **Webhooks** (Custom Integration) and click **Add Webhook**.
4. **Name:** `Delta Auto Intelligence`
5. **URL:** the URL above.
6. Enable these events:

**Repair Orders:** Create; Customer Viewed Estimate; Work Approved/Declined; Complete; Post; Send to A/R; Unpost; Status or Label Change; Save for Later; Open; Delete

**Appointments:** Create; Update; Delete

**Orders:** Order Received

**Inspections:** Inspection Complete; Customer Viewed Inspection

**Payments:** Payment Received

7. Save. Tekmetric should POST JSON to the Worker. Raw payloads (and normalized fields) are stored in D1 (`tekmetric_webhook_events`). Delivery is idempotent on `X-Tekmetric-Delivery-Id` / similar headers when present, otherwise on a SHA-256 of the raw body.

### What webhooks cover vs the shop PC reader

Webhooks **do** cover live event notifications: RO created/posted/completed/unposted/sent to A/R, work approved or declined, status/label changes, appointments, inspection viewed/complete, parts order received, and payment received.

Safe side effects (only from fields actually present in the payload — hours, labels, and names are never invented):

- Work Approved/Declined → approval-timing rows; sold-hours deltas only when the payload includes hours
- Status or Label Change → Needs Diag / Verify enrollment and warranty-label watches
- Post / Complete / A/R / Payment → overview freshness signals
- Appointment create/update/delete → schedule recapture request for the existing reader

The Windows reader is **still required** for:

- Sales / GP / labor / ARO / car count / technician billed hours reports (Today, this week, last week)
- Job Board card detail (customer, vehicle, writer, complaints, sold hours on the board, WIP aging)
- Ticket auditor, Goal Miss, Delta AI review
- Steer Opportunity Hub
- NAPA warranty invoice matching
- Hourly schedule screenshots and lot-walk video
- Applying the **Verified/Send Estimate** label after a dashboard Verify click (no Tekmetric write API)
- Anything Tekmetric does not put in the webhook body

Do not turn off the shop PC reader after enabling webhooks.

## What changed versus the previous system

- Shop-floor UI uses auto-shop blue and steel instead of the old red-on-black single page.
- `app/page.tsx` is orchestration only; views live under `app/components/`.
- Reader sources are split into `config.py`, `numeric.py`, `version.py`, and `parsers/`.
- Reader version/build hash is visible on the dashboard, in `reader.log`, inside the ZIP, and beside Download.
- Empty critical snapshots are rejected (HTTP 422) instead of wiping last-known state.
- Sign-in needs are reported per system (`tekmetric_signin_required`, `steer_signin_required`, `napa_signin_required`) without freezing the loop.
- Default reader cadence is 8 / 20 / 60 minutes (Job Board / full reports / WIP audit). Vehicle-history crawl is overnight Central only.
- Overview is four cards a GM can read quickly. The rest of those numbers stay under **More stats** on Overview. Lower-daily-use screens live under **More**. This month sample is hidden.
- Lazy `CREATE TABLE IF NOT EXISTS` statements from API routes are centralized in `db/ensure-schema.ts` and `drizzle/0001_consolidate_tables.sql`.
- Tekmetric Custom Integration webhooks persist to D1 (`drizzle/0002_tekmetric_webhooks.sql`) without replacing the reader path.
- Sanitized parser fixtures live in `reader/tests/fixtures/`.

Payroll tables, technician targets, GP formulas, and API payload shapes are unchanged from the companion source.

## Bay Scan check-in uploads

Handhelds (the bay Raspberry Pi) POST a scan to `POST /api/bayscan/scan`. The route stores the scan in D1 and matches the VIN to the latest synced Job Board snapshot. It never creates a Tekmetric ticket. v1.6.23 also lets the Tech Board ask the shop Mac to run that scan; see below.

Device auth (the same headers on every Bay Scan device route):

- Header `Authorization: Bearer <secret>`
- Header `x-bayscan-device: bay1` (the device id; the body `deviceId` is the fallback)
- Worker secret `BAYSCAN_DEVICE_KEY`: one shared secret, or per bay `bay1:<secret>,bay2:<secret>` (or the same map as JSON)
- Routes: `POST /api/bayscan/scan`, `POST /api/bayscan/photo-request` (and its GET), `POST /api/bayscan/scan-request/claim`, `POST /api/bayscan/scan-request/status`

A missing or wrong key returns **401** `Invalid device key`. If `BAYSCAN_DEVICE_KEY` is unset, the route returns **503** and does not crash. A single open-RO VIN match returns `matchedBy: "vin"`. If no full VIN matches, the last 6 characters match only when exactly one open RO fits (`matchedBy: "last6"`). `openRosWithoutVin` counts open job-board ROs that still have no VIN. Anything else stays on the Tech Board **Unmatched scans** list.

```bash
npx wrangler secret put BAYSCAN_DEVICE_KEY
```

Do not put the secret value in git, logs, or the dashboard.

## Bay Scan from the Tech Board (v1.6.26)

There is one **Bay Scan** button, in the Tech Board page header (above the day toolbar). It is not on RO cards and not in the ticket drawer. Anyone signed in to the Tech Board can press it, including the shared Lobby TV login. A tech PIN session cannot open the Tech Board, so the same button is on `/tech` and posts to `/api/tech`. No extra role gate. Pressing it does not create an RO.

## Shop schedule sign-in (v1.6.27)

Techs open `/tech` (the iPhone home-screen icon opens this PIN screen). Username `tech` shows every tech’s column and every day, including appointments, Needs placing, and Unassigned. That sign-in cannot move, resize, place, edit, or delete anything. A writer signed in as `delta` sets the shop PIN on the Tech Board (Shop schedule). It is stored only as a salted hash. A Worker secret `TECH_SCHEDULE_PIN`, if set, overrides that hash. Do not put the PIN in git, chat, or a pull request. A tech’s own initials and personal PIN still mark % done, status, estimate, and comments on that tech’s own jobs, and can still send a suggestion. Time off and job requests from `/tech` are refused. Writers stay on the shared `delta` login with the same edit rights as before.

Job cards show a concern, a parts status, and labor lines only when the reader includes them on each job: `concern` (or `customerConcern` / `complaint`), `partsStatus`, and `laborLines` as `{ "name", "hours" }`. The Tech Board payload this repo already reads has `laborData[].hours` and `technicianFullName` only. It does not include a concern, a parts status, or a labor-line name, so those lines stay blank until the shop reader sends the three fields above. Nothing is written back to Tekmetric.

The button stores one scan request with **no RO** (`ro`, `roId`, and `vin` are empty). Pressing again while any request is still active (`pending`, `claimed`, or `scanning`) does not start another one; the status line keeps showing the active request. The board polls every 4 seconds only while a request is active, and every 60 seconds otherwise.

The status line next to the button says:

- `Requested…` while the request is pending
- `Scanning…` while it is claimed or scanning
- `Matched to RO 38307, queued for Tekmetric` when the VIN matched one open RO and the reader has not attached the file yet
- `Matched to RO 38307, attached to Tekmetric` after the reader acks the report job
- `Done — no matching RO, sent to Unmatched` when nothing matched (or more than one open RO has that VIN)
- `Failed: …` with the reason (`dongle not found`, `car has no power`, `no computer found`, `the scan did not upload`)

Unmatched scans stay in the existing **Unmatched scans** list on the Tech Board (under Needs placing, `id="unmatched-scans"`). A writer picks the RO there. The same list is what a Pi scan with no match uses, and those rows keep re-matching when a new open RO gets that VIN.

The shop Mac listens in the background, claims the oldest pending request, runs the Bay Scan dongle, then posts the scan with `scanRequestId`. On success it calls `POST /api/bayscan/photo-request` with that `scanId`. The photo is stored on the scan even when the scan is unmatched. The Tekmetric photo job waits until the scan has an RO (the VIN match, a later re-match, or a writer attach). The photo then follows the scan.

The Mac uses the device auth above. It does not use the Tech Board bot key.

A pending request expires after 5 minutes unclaimed. A claimed or scanning request expires 10 minutes after it was claimed if it is still not `done` or `failed`. Expiry runs on claim, on each board read, and before a `scanRequestId` scan is accepted. Only one request is claimed or scanning at a time.

An RO on the create body still queues the older per-RO request. The listener does not have to change its claim or scan payload.

### `POST /api/bayscan/scan-request/claim`

`200 { "request": { "id", "ro", "roId", "vin" } }` for the oldest pending request, which is then `claimed`. For a Tech Board button request, all three of `ro`, `roId`, and `vin` are JSON `null`:

```json
{ "request": { "id": 4, "ro": null, "roId": null, "vin": null } }
```

When the request was created for an RO, `ro` is that RO number string. `roId` and `vin` are JSON `null` when the board does not know them. `200 { "request": null }` when nothing is waiting, or while another request is still `claimed` or `scanning`.

### `POST /api/bayscan/scan-request/status`

JSON `{ "id", "status": "scanning" | "failed" | "done", "reason"?, "message"? }` → `200 { "ok": true }`.

Shop wording for reason codes: `no_dongle` (Dongle not found), `no_car_power`, `no_ecu`, `upload_failed`, `vin_mismatch`. A request that is already `done` or `failed` stays that way. `scanning` does not revive an `expired` request. `done` or `failed` on an expired request is still recorded.

An unknown id is **404**. A missing id, or a status outside that set, is **400**.

### `POST /api/bayscan/scan`

The existing body takes an optional `scanRequestId`.

When that id is an open request **with an RO**, the scan is saved on **that** RO (a VIN is still required). If the VIN matches a different open RO, the requested RO still gets the scan, and the saved scan plus the check-in notes say the VIN does not match. The request is marked `done`. Notes, the PDF, the attach queue, and photo handling then run exactly as they do for a VIN-matched scan. The success body keeps the usual fields and adds `matchedBy: "request"`, `vinMismatch` (boolean), and `scanRequestId`.

When that id is an open request **with no RO**, matching is the same full-VIN, then unique last-6 path as a scan with no `scanRequestId`. One open RO is saved on that RO. Zero or two-or-more matches are stored as unmatched (the Unmatched scans list). The request is marked `done` and records the matched RO, or records that nothing matched. A matched response:

```json
{ "matched": true, "ro": "38307", "customer": "Jim Smith", "vehicle": "Sierra", "scanId": 12, "display": "RO 38307 – Smith", "matchedBy": "vin", "openRosWithoutVin": 1, "scanRequestId": 4 }
```

`matchedBy` is `"vin"` or `"last6"`. An unmatched response:

```json
{ "matched": false, "ro": null, "customer": null, "vehicle": null, "scanId": 12, "display": "Unmatched – pick on board", "matchedBy": null, "openRosWithoutVin": 1, "scanRequestId": 4 }
```

Without `scanRequestId`, matching stays full VIN, then unique last-6, and the response is unchanged (no `scanRequestId`).

A `scanRequestId` that is present but not a positive integer is **400** `scanRequestId is invalid` (it does not fall through to VIN matching). An unknown id is **404**. A request that is already `done`, `failed`, or `expired` is **409** `Scan request is not open`.

Reports still go only on that RO's own Bay Scan check-in report concern, through the existing attach queue. This does not create an RO and does not approve, authorize, send, or pay.

## Payroll

Open it from **More → office → Payroll**, or go directly to `/payroll`. Sign in with the dashboard user `delta` and `DASHBOARD_PASSWORD`. That login is the manager access. The shop PIN (`/tech`) cannot open payroll or `/api/payroll`. After that login, payroll asks for its own PIN. The first time, the page says **Create your payroll PIN**: enter 4 to 8 digits twice on the keypad. Only a salted hash is stored. **Change PIN** in Settings asks for the current PIN first. If the Worker secret `PAYROLL_PIN` is set, that secret is the PIN and the saved one is not used. **Lock payroll** clears the 12-hour cookie. Five wrong tries lock entry for 15 minutes.

Pay weeks start on Wednesday and end on Tuesday (`America/Chicago`) unless Settings changes the start day. Tow sheets are due Wednesday unless that day is changed. A driver with no entries after the due day shows **sheet not received**.

Settings (rates, tiers, bases, writer splits, manager brackets, tow percents, business hours, holidays) are stored in D1 and edited on the Settings tab. Locking a week saves it as history. Export CSV and Print / PDF are on the week view.

### What comes from Tekmetric

The shop reader already stores these. Payroll reads them for the Wednesday start date. This environment cannot sign into Tekmetric, and the repo does not call a Tekmetric API.

| Figure | Source |
| --- | --- |
| Technician billed hours | Technician Hours report, **Billed Time** |
| Writer sales | Realtime Service Writer, **Posted** column |
| Manager profit | End of Day **Profit Summary**, the **Subtotal** row’s **Profit $** (profit before fees), minus the Sublet amount. If that export has no Subtotal row, payroll uses Total Profit $ minus the Fees row’s Profit $ and flags the week. **Profit Details** is used only when End of Day cannot be read. Fees are never subtracted again. |
| Manager sublet | Profit Summary Sublet row, **Net Sales** (or the Profit Details totals **Sublet** column when End of Day could not be read). |
| Manager parts/other | Not taken from fees. Parts **Cost** is stored and shown. It is subtracted only when Settings → “Subtract Tekmetric parts cost” is on. That switch defaults off. No setting subtracts fees. |
| Tow calls | Towbook, not Tekmetric. The reader skips the “Towing Josh” writer. |

A typed manager amount replaces the Tekmetric figure for that week. Clearing the override uses the snapshot again.

### Towbook

Towbook does not let a shop create its own API key. API access is turned on by Towbook support (`support@towbook.com`). This repo does not call that private API. Two paths are wired, and both use the same column mapper:

1. **Call Analysis export (the one the shop uses).** In Towbook open **Reports → Dispatching Reports → Call Analysis → Export to Excel**. The file is `CallAnalysis.xlsx`. Payroll also accepts that sheet saved as CSV. Sheet `Export`: row 1 is the company, row 2 is the export time, row 3 is the headers, and calls start on row 4. The importer keys on **Call Number** (Invoice Number if the call number is blank) and uses **Dispatched** for on-call classification (**Received** if Dispatched is blank). It stores **Towing Services Sub Total + Recovery Sub Total** as the gross service amount. That gross already includes the fuel surcharge (18.9% of selected service lines) and, on some calls, a $135 admin fee. No Towbook report lists those per call. Only the invoice in the Dispatch Editor does. Storage columns, **Parts Sub Total**, and **Tax** are separate and stay out of the gross. Rows whose **Status** is not Completed are listed as “not completed” and are not paid. Notes, VIN, and address columns are not stored. Drivers look like `Josh Hardin` and `ZOE WHITE`; matching is the first name or the full name, ignoring case. Re-importing the same call number replaces the row and keeps fuel, admin, and other exclusions already entered.

Commission base = gross − fuel surcharge − admin fee − any other excluded amount. Until fuel surcharge and admin fee are set for a call, including an explicit 0 when there is none, the call is marked **needs invoice detail**, its pay is provisional, and the week cannot be locked. Call 3511’s export gross is 228.35. The invoice is Tow/Hook 150 + Abandonment Paperwork 50 + Fuel Surcharge 28.35, so the base is 200.00 and Zoe at 30% is $60.00. Call 3509’s towing gross 1,071.79 includes fuel 126.34 and admin 135, so the base is 810.45.

Cfo sets those amounts without replacing the imported call. Same call number updates the same row:

```bash
curl -s -X POST -H "Authorization: Bearer $PAYROLL_BOT_KEY" -H "Content-Type: application/json" \
  https://YOUR_HOST/api/payroll/bot/tows \
  -d '{"week":"2026-11-30","entries":[
    {"callNumber":"3511","fuelSurcharge":28.35,"adminFee":0},
    {"callNumber":"3509","fuelSurcharge":126.34,"adminFee":135},
    {"callNumber":"3513","fuelSurcharge":114.35,"adminFee":135,"otherExcluded":0,"otherExcludedNote":""}
  ]}'
```

`week` can be any day in the pay week. Omit a field to leave it unchanged. Send `null` to mark it unconfirmed again. The same body works from the signed-in payroll page at `POST /api/payroll/tows`.
2. **Shop PC reader (optional).** Sign into Towbook once in the reader’s Chrome profile. In `reader-config.json` set `towbook_enabled` to `true` and `towbook_report_url` to the report page. On each full sync the reader reads the HTML table and posts it. If Towbook asks for a password, the reader logs that and leaves the last import in place. It does not stop the Tekmetric sync. Reinstall the reader ZIP from the dashboard after this build so the shop PC actually runs it.

Imported calls are classified as on-call or business hours from the dispatch time, then paid at the driver’s percent. The paper sheet (a photo in Requests, or a row typed on the week) is the reconciliation. Payroll flags a call on the sheet with no Towbook match, a Towbook call missing from the sheet, and a no-call night on a date Towbook shows calls.

Towbook’s Excel file prefixes SpreadsheetML tags with `x:` (`<x:row>`, `<x:c>`, `<x:v>`, `<x:si>`, `<x:t>`, and the same prefix on `workbook.xml` and the workbook rels). The importer ignores that prefix. A Call Analysis export for 6/1–12/6 is 635 data rows.

`POST /api/payroll/towbook` accepts the shop reader (`x-reader-key`), Cfo (`Authorization: Bearer $PAYROLL_BOT_KEY`), or a dashboard session that has also entered the payroll PIN. Body is the `.xlsx` file (`Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`), raw CSV (`text/csv`), `{ "csv": "..." }`, or `{ "rows": [ ... ] }`. The reader key and the Cfo bearer token do not need the PIN. A dashboard login does.

### Payroll PIN

Opening `/payroll`, and every payroll API called with the dashboard session (including the Towbook upload), asks for the payroll PIN after the normal `delta` login. On a new shop the page says **Create your payroll PIN**. A Worker secret named `PAYROLL_PIN`, when set, is used instead. The PIN is not written to logs. Until a PIN exists, those APIs answer 503.

The entry screen is a numeric keypad. A correct PIN sets `delta_payroll_session`, an HttpOnly Secure SameSite=Strict cookie signed with the PIN, for 12 hours. **Lock payroll** clears it. Five wrong tries lock entry for 15 minutes. Cfo (`Authorization: Bearer $PAYROLL_BOT_KEY`) and the shop reader (`x-reader-key`) are not asked for the PIN.

### Pay rules

Technicians: billed hours come from Tekmetric **Technician Hours**, column **Billed Time**. Total pay = those hours × the tier rate for that week. The tier is the highest rung the hours reach. Hours under the first rung use that rung. A low week is paid at the rate those hours earned. The 6-month average is not a floor. A manual override above the earned tier is flagged **paid above earned tier** with the dollar difference (hours × rate difference). Stacy ($1,800) and Andrew ($1,100) have a guaranteed base: they still get the base when production is lower, and the bonus is never negative. Cook’s base is hours × $31 and is not guaranteed. Beau’s $728 base is subtracted and is not guaranteed, so the bonus can go negative and is flagged. Mario is straight $20 with no base. Each tech has a QuickBooks base, either hourly or a weekly salary. An hourly line is the tier total minus that rate × billed hours. Example: 45 hours at $28.75 is $1,293.75, the $24 base is $1,080.00, and the QuickBooks line is $213.75. A weekly line is the tier total minus the weekly salary. Stacy’s base is $1,800 and Andrew’s is $1,100. Their paycheck is still guaranteed at that base, so the QuickBooks line does not go below $0. Cook’s weekly base is $806 and Beau’s is $728. Their paycheck stays the tier total. When that total is under the weekly base, the QuickBooks line is negative and the week is flagged. Mario is paid $650 salary plus $20 per billed hour. QuickBooks gets a $650 salary line and a billed-hours line of $20 times the hours. Devin Corley (sheet name Corley, QuickBooks name Christopher Corley #2) is active and paid the same every week: $1,600 salary, a $300 billed-hours line, and $505 reimbursement kept as a separate non-wage line. Each of those amounts is editable on Settings. A technician left on an hourly QuickBooks rate of $0 still warns **QB base rate not set**. PTO and holiday hours are a separate line, paid at the trailing 6-month average rate (sum of up to 26 earned weekly rates ÷ 26 when 26 weeks exist).

The workbook’s “hourly holiday = $55.25 / $32.50 / $28.50” labels are hand-rounded ladder rates. The formula in the sheet is `total / 26` (Williams’ typed total 1398.29 ÷ 26 = 53.780…). Payroll uses that average, not the rounded label.

Writers: Posted sales come from Tekmetric **Real Time Service Writer**, pretax. The pool is Kody plus Andrea (a writer marked out of the pool, such as a manager, is left out). Commission = pool × 8%. Leftover = commission − that week’s bases. The default combined base is $1,880, and each writer has a default weekly base (salary portion, or the hourly total for an hourly writer). Either can be overridden on the week. A writer’s base is subtracted even when their share is 0%. Shares of the leftover follow total years of experience: 5 or more years 70%, 2 up to 5 years 30%, under 2 years 0%. The unpaid part is not given to the other writer. Years of experience is an editable field and it wins over the hire date, because the tier is total experience and not only time at Delta. Kody was hired 2024-02-07 and his experience is set to 5 years, so his share is 70%. Andrea was hired 2026-01-19 and has no experience override, so she gets 0% until 2028-01-19, then 30%. Hire dates are editable. On the 12/11 example the leftover is still $1,441.72; Kody receives $1,009.20 and Andrea receives $0. If the leftover is negative, every share is $0 and the week is flagged. Nothing carries forward.

```bash
curl -s -X POST -H "Authorization: Bearer $PAYROLL_BOT_KEY" -H "Content-Type: application/json" \
  https://YOUR_HOST/api/payroll/bot/adjustments \
  -d '{"week":"2026-07-09","writerBaseSalaries":1500,"writerBases":{"kody":1000,"andrea":880}}'
```

`{"kind":"writer_base","amount":1500}` inside `items` sets the combined base. Send `null` to clear a figure and go back to the default.

Manager profit = End of Day **Subtotal Profit $** minus **Sublet**. The chart rate applies to that whole amount: $0–$19,999.99 is 0% (Devin confirmed under $20,000 pays nothing), $20,000–$24,999.99 is 1%, $25,000–$29,999.99 is 1.5%, $30,000–$34,999.99 is 2%, $35,000–$39,999.99 is 2.5%, and $40,000 and up is 3% with no upper limit. The chart is editable on Settings. A typed rate that does not match the bracket is flagged. The week of 12/11 is $20,307.86 × 1% = $203.08. Profit of $49,226.75 is 3%, $1,476.80.

Tow commission applies only outside business hours. Default business hours are Monday–Friday, 8:00 AM–5:00 PM Central (both ends count as business hours). Weekends, times before 8:00 or after 5:00, and shop holidays are on-call. Holidays count as on-call for the whole day. That switch defaults **on**. The holiday list is editable on the Settings tab (add, rename, or remove a date). The default list for 2025–2027 is New Year’s Day, Memorial Day (last Monday in May), July 4, Labor Day (first Monday in September), Thanksgiving (fourth Thursday in November; 2026-11-26), Christmas Eve, and Christmas Day. July 4, 2026 is a Saturday, so 2026-07-03 is also included because the tech sheets paid that observed day. A call on Thanksgiving during business hours is still on-call: Zoe at 16:39 on 2026-11-26 is on-call.

Each call stores a date and time. The app classifies it, and a manual override can force on-call or business hours. A business-hours call is shown and earns no commission. Commission base = call total − excluded lines. Excluded categories default to storage, fuel surcharge, taxes, and admin fee, and the list is editable. Commission = base × the driver’s percent (Josh 27%, Zoe 30%, both editable). A call can be entered as line items or as a total plus excluded amounts. A commission can also be typed directly for history. A no-call night pays that driver’s stipend (default $50). Other flat add-ons ($25, $100, $150, including weekday) still work.

The tow sheet does not contain ticket totals or those excluded lines. It sums typed dollars. Only about 19% of Josh’s amounts and 18% of Zoe’s are exactly 27% or 30% of a whole- or half-dollar ticket, and there is no percent formula. Historical cells are commissions already computed. The exclusion rule cannot be replayed on them. Josh 12/04 still totals $1,322.02 when those cells are entered as direct commissions plus the $150 weekday add-on.

### Cfo API

Auth header: `Authorization: Bearer $PAYROLL_BOT_KEY`. Missing key: 503. Wrong key: 401. Every write is stored in `payroll_audit` with actor `Cfo bot` or `UI user`, the time, and the source.

Base URL: the origin the dashboard is served from. `wrangler.toml` names the Worker `delta-auto-intelligence` and the custom domain `deltaintelligence.cc`. This repo does not confirm that DNS is pointed here. Use `https://deltaintelligence.cc` only after cutover. Until then, use the Worker host you actually have open.

Create the key in Payroll → Settings → **Connect Cfo**. It is shown once, with **Copy** and the words **Paste this into Cfo**. Only a hash is stored. **Regenerate** replaces it and the old key stops working. A Worker secret named `PAYROLL_BOT_KEY`, when set, is also accepted. Put the key in Cfo’s secret store, not in git or chat. The bot API answers 503 until one of those keys exists.

Weeks accept any date inside the week and are stored on the week-start day (Wednesday by default). A locked or finalized week returns 409 unless the body includes `"unlock": true`. That flag allows the one write. It does not unlock the week.

```bash
curl -s -H "Authorization: Bearer $PAYROLL_BOT_KEY" \
  https://YOUR_HOST/api/payroll/bot
```

```bash
curl -s -H "Authorization: Bearer $PAYROLL_BOT_KEY" \
  "https://YOUR_HOST/api/payroll/bot/pay?week=2026-12-10&employee=stacy"
```

```bash
curl -s -X POST -H "Authorization: Bearer $PAYROLL_BOT_KEY" -H "Content-Type: application/json" \
  https://YOUR_HOST/api/payroll/bot/adjustments \
  -d '{"week":"2026-12-10","employee":"stacy","items":[
    {"id":"bonus-1","kind":"bonus","amount":100,"reason":"extra"},
    {"kind":"pto","hours":8,"reason":"Monday"},
    {"kind":"cash_advance","amount":50,"reason":"advance"},
    {"kind":"tier_override","tierHours":54,"note":"agreed"}
  ]}'
```

Sending the same adjustment `id` again updates that line instead of adding a second one.

```bash
curl -s -X POST -H "Authorization: Bearer $PAYROLL_BOT_KEY" -H "Content-Type: application/json" \
  https://YOUR_HOST/api/payroll/bot/tows \
  -d '{"week":"2026-12-10","driver":"josh","batchId":"sheet-2026-12-10","entries":[
    {"date":"2026-12-04","time":"19:30","description":"Smith","ticketTotal":400,"excluded":{"storage":50,"fuel":15,"tax":10,"admin":8}},
    {"date":"2026-12-05","time":"11:00","description":"Weekend","lines":[{"category":"tow","amount":200},{"category":"storage","amount":40}]},
    {"kind":"no_call_night","date":"2026-12-06","description":"No calls"},
    {"date":"2026-12-04","description":"Historical","commission":337.89}
  ]}'
```

`GET /api/payroll/bot/tows?week=2026-12-10&driver=josh` reads that driver’s week back. The same `batchId` replaces that sheet’s entries.

```bash
curl -s -H "Authorization: Bearer $PAYROLL_BOT_KEY" \
  https://YOUR_HOST/api/payroll/bot/requests
curl -s -H "Authorization: Bearer $PAYROLL_BOT_KEY" \
  https://YOUR_HOST/api/payroll/bot/requests/REQUEST_ID
curl -s -X PATCH -H "Authorization: Bearer $PAYROLL_BOT_KEY" -H "Content-Type: application/json" \
  https://YOUR_HOST/api/payroll/bot/requests/REQUEST_ID \
  -d '{"status":"done","resolutionNote":"Entered Josh'\''s sheet","links":[{"label":"Tows","href":"/api/payroll/bot/tows?week=2026-12-09&driver=josh"}]}'
```

File URLs in the request look like `https://YOUR_HOST/api/payroll/bot/requests/REQUEST_ID/files/FILE_ID`. Download them with the same bearer header.

### Payroll request webhook

The Requests tab lets Kim (or anyone on the dashboard login) upload tow-sheet photos or PDFs, or type a note. On submit, the app POSTs JSON to `PAYROLL_CFO_WEBHOOK_URL`.

Header: `X-Payroll-Signature: sha256=<hex>` where `<hex>` is HMAC-SHA256 of the raw body using `PAYROLL_CFO_WEBHOOK_SECRET`.

```json
{
  "id": "uuid",
  "type": "tow_sheet",
  "submitter": "Kim",
  "text": "",
  "employeeId": "josh",
  "week": "2026-12-09",
  "status": "new",
  "createdAt": "2026-12-10T20:00:00.000Z",
  "files": [{ "id": "file-uuid", "name": "josh.jpg", "contentType": "image/jpeg", "bytes": 120000, "url": "https://YOUR_HOST/api/payroll/bot/requests/uuid/files/file-uuid" }]
}
```

The POST is tried four times (immediately, then after 0.4s, 1.2s, and 3s). If all fail, the request stays saved and the inbox shows **notification failed** with Retry. If the URL is not set, the status is `not_configured` and the request is still saved.

## Production cutover for `deltaintelligence.cc` (not done in this repo)

The shop owns `deltaintelligence.cc`. Merging this PR does not change DNS or the live Worker.



1. Keep the existing D1 database and R2 bucket. Bind them as `DB` and `BUCKET`. Do not drop live tables; `ensureSchema` only adds missing tables/columns.
2. Set Worker secrets by name (values stay in Cloudflare, never in git):
   `DASHBOARD_PASSWORD`, `DASHBOARD_SESSION_SECRET`, `TECH_SCHEDULE_PIN`, `PAYROLL_PIN`, `PAYROLL_BOT_KEY`, `PAYROLL_CFO_WEBHOOK_URL`, `PAYROLL_CFO_WEBHOOK_SECRET`, `READER_API_KEY`, `SITES_MACHINE_TOKEN`, `AI_ENCRYPTION_KEY`, `TEKMETRIC_WEBHOOK_PATH_TOKEN`, `TEKMETRIC_WEBHOOK_SECRET`, `BAYSCAN_DEVICE_KEY`.
   Towbook has no Worker secret until Towbook support issues an API user. Until then, use the CSV import or `towbook_report_url` on the shop PC.
   Example: `npx wrangler secret put DASHBOARD_PASSWORD` (repeat for each name).
3. Deploy this build to the Worker that already serves `deltaintelligence.cc` (or attach the custom domain after deploy). Confirm the dashboard login still uses user `delta`.
4. On the shop PC, download the new reader ZIP from the live dashboard. The hash next to Download must match **Reader build**. Run `install-reader.ps1`, then `register-scheduled-task.ps1` as the interactive Windows user.
5. Sign into Tekmetric, Steer, and NAPA yourself in the visible Chrome profile. Confirm one Today, current Wednesday–Tuesday week, and last week cycle, and that Job Board does not go empty.

Do not claim this repository has already updated production.
