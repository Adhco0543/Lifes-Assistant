# Life's Assistant — stage 4 review candidate

## Stage 4: Bella for any situation — 2026-12-06

No publishing, deployment change, old Firebase access, scheduler creation, VAPID key generation or notification-service enrollment occurred. Owner details on `/privacy` and `/terms` are "Whiskey Bent and Hell Bound LLC (WBHB)", `adh@wbhb666.com`.

### Shipped

- **Situation planner** ("Something came up"): proposal → editable review → explicit confirmation → project, tasks, lists, reminders and drafts. Nothing is created before confirmation; a partly invalid selection writes nothing; replays are idempotent.
- **Look it up**: only exact passages from public HTTPS pages fetched in that request are shown, with the retrieved URL (model-supplied URLs are ignored). Private, HTTP and app-owned destinations are refused before any network access. If nothing can be confirmed, it says so instead of answering.
- **Inventory**: idempotent stock adjustments, count-edit history, reorder flagged when on hand is at or below the reorder point, low-stock episodes that reopen after restocking, supplier order lists and draft emails. No order or payment is placed.
- **Mail-app handoff** (Open in mail app / Share / Copy): recorded only as `handed_to_mail_app` or `marked_sent_by_user`, always `providerConfirmed: false`. Never recorded as sent.
- Fixed during verification: draft tones in the browser did not match the server (new drafts with the default tone were rejected); Copy produced a status the UI did not recognize; a handed-off draft vanished from Inventory before it could be marked sent.

### Not shipped (hidden behind an off-by-default flag)

- Household routines, weekly meal plans, the appointments view, their role-tailoring shortcuts, and the gentle catch-up card (reminder follow-ups). Server: `BELLA_STAGE4_PREVIEW=true`; browser: `VITE_BELLA_STAGE4_PREVIEW=true`. Both unset by default; the server refuses `routine.*`/`meal.*` actions and withholds their assistant tools.
- Web push remains "not set up yet". `scripts/src/reminder-job.ts` is prepared but no scheduler exists.

### Actual verification

| Check | Result |
| --- | --- |
| `pnpm run typecheck` | Passed |
| `pnpm lint` | Passed, 0 errors / 0 warnings |
| `pnpm test` | **157 backend/contract + 35 frontend = 192 passed**, 0 failed / 0 skipped |
| Frontend and API production builds | Passed |
| `node tests/signed-viewport-smoke.mjs` (real AI, six sizes) | Passed all six sizes. Run before the final mail-draft fixes, which that suite does not exercise |
| `node tests/bella-stage4-smoke.mjs` (real AI) | Passed: navigation shows shipped screens only; AI situation plan created only after confirmation; inventory adjustment at reorder boundary; Copy handoff then user-reported send, never provider-confirmed; Look it up showed 1 verified passage |

Real AI checks: a situation proposal returned an AI plan (14 items, `source: "ai"`). Look it up for the US federal minimum wage returned an exact passage from dol.gov. Look it up for California landlord entry notice returned **no confirmed passage** (the official page could not be read), so it showed the "do not rely on this" notice instead of an answer. Expect this for some legal questions.

Not verified: real phones, screen readers, real mail apps/share sheets, and the hidden features' screens.


## Stage 3: Bella fits your life — 2026-12-06

Built on the existing Replit-native app and dark design. No publishing, old Firebase access, live customer-data changes, real Clerk signup, notification-service enrollment or new paid commitment occurred.

### What changed

- Optional reviewed role setup in onboarding and Settings, with voice-to-editable-text input, editable tools/prompts/tone/Radar priorities and starter lists/trackers. Existing users retain their setup. Confirmation is required; preset fallback works when AI is unavailable. Reset does not remove existing work.
- Owner-scoped Lists, recurring/time-zone-aware Reminders and confirmed custom Trackers, their assistant tools, deterministic retry receipts, home shortcuts and search/recall/export/removal coverage.
- Mobile check-off/group/reorder/share/edit controls; saved materials estimates with assumptions; estimator-to-list and list-to-unpriced-quote handoff. Pricing is explicitly required before final quote actions. Bella does not order or pay.
- Atomic reminder occurrences, in-app due banner and Radar evidence; optional encrypted multi-device push subscriptions and verified-email delivery with explicit opt-in. Existing snoozes/resolutions remain authoritative. Rescheduling withdraws stale due notices.
- Existing transactions, auth/owner boundaries, guarded fictional sign-in, usage limits, approval-first external tools, streaming and retry caches remain.

### Actual verification

| Check | Result |
| --- | --- |
| `pnpm run typecheck` | Passed across all packages |
| `pnpm lint` | Passed, 0 errors / 0 warnings |
| `pnpm test` | **145 backend/contract + 35 frontend = 180 passed**, 0 failed / 0 skipped |
| Frontend production build, explicit workspace `PORT` / `BASE_PATH` | Passed |
| API `NODE_ENV=production` build | Passed |
| `node tests/viewport-smoke.mjs` | Passed all six sizes; 42 onboarding advances / 120 primary-action reachability checks, including doubled computed text |
| `node tests/daily-polish-smoke.mjs` | Passed desktop/360px navigation, conversation CRUD, export/deletion and keyboard flows; 38 screen audits reported 0 accessibility violations / no horizontal overflow |
| `node tests/pwa-smoke.mjs` | Passed bounded local production fixture: security headers, manifest, real worker control, offline shell and no API/private cache |
| `node tests/bella-stage3-smoke.mjs` | Passed receptionist at 390×560 and carpenter at 1280×560; distinct confirmed homes; real-AI grocery/check-off, in-app timed reminder, reviewed tracker/log entry and estimated materials-to-unpriced-quote handoff |
| `node tests/signed-viewport-smoke.mjs` | **Passed all six:** 390×560, 360×520, 844×390, 1280×560, 1024×600 and 390×844 with computed text doubled. Real streamed reply/task tools, regeneration/edit without duplicate actions, web-source links, Stop/Continue, Tasks/Ledger, reload, memory and two-tab sign-out passed at every size |
| `node tests/life-offline-smoke.mjs` | Passed lost-response-after-commit retry with the original request ID, unchanged record version / one item, reload persistence, and offline check-off held until explicit Retry; phone 360×520 and desktop 1280×560 screenshots inspected |

New database tests cover confirmation/prompt-injection boundaries, protected preferences, list retries/version conflicts/isolation, real ToolExecutor receipt replay, tracker validation/isolation, recurrence/DST/first weekday/month-end/leap-year behavior, concurrent occurrence/transport claims, snooze/reschedule, Radar evidence preserving snoozes, and export/deletion of all new kinds. Unit transports are mocked, not proof of delivered push/email.

### Real-provider results and limitations

- Primary remains `gpt-6.2-astra`, fallback `gpt-5.4-mini`. Real AI generated the reviewed receptionist proposal and executed list/reminder/tracker flows. Carpenter onboarding successfully used the visible preset fallback. Materials handoff was also exercised through real chat.
- Unpaced real-AI runs hit confirmed upstream **429 `RATELIMIT_EXCEEDED`**, surfaced honestly as retryable assistant-unavailable errors. Tests now space real chat actions 30 seconds apart; this is verification under quota, not a latency or load benchmark. App protections/models were not relaxed and committed tools were not regenerated to bypass a failure.
- **Actually delivered:** a due notice in the running app's banner. **Not actually delivered/verified:** browser/OS push, email or an unattended published-app reminder. Push/email concurrency tests used injected fake transports only.
- VAPID keys/contact still require secure owner configuration; no private key was fabricated, printed or committed. Email sender/domain setup remains optional. No scheduler, production deployment or paid service was enabled. The active server and foreground sweeps are not a guarantee while autoscale is asleep. See `docs/OPERATIONS.md`.
- Physical microphones, real phone notification permission/lock-screen behavior, real Clerk account lifecycle, external social authorizations and long-history/load performance were not newly verified. Existing legal owner placeholders remain drafts.
- Pending network writes are labeled **awaiting confirmation**, not “unsaved”: a dropped response may follow a successful commit. Browser storage can be unavailable; the offline message therefore asks the person to keep the tab open until confirmation rather than promising durable storage on every device.

---

## Earlier release evidence

The sections below preserve the previous stage's results and limitations; their counts are historical, not the current Stage 3 totals.

Verified in the development workspace on **2026-12-06**. No publishing, old Firebase access, live customer-data changes or external email sends were performed.

## Review safely

- Open `/demo` for the original fictional interactive demo. The smoke test confirmed **zero API requests** from this route.
- Open `/` or `/sign-in`. The managed dark Clerk widget renders email sign-in and Google. The unsubmitted signup widget renders a password field and fits a 390-pixel viewport.
- Choose **Open isolated test workspace** for a reserved fictional development identity, then complete onboarding. This is not a real Clerk signup. Real AI usage applies; do not enter private information.
- The development entry is absent from production assets. Server test sessions require explicit opt-in, `NODE_ENV=development`, no `REPLIT_DEPLOYMENT`, a reserved `test_` identity and a signed HTTP-only cookie.
- `/privacy` and `/terms` are public drafts with conspicuous owner business/contact placeholders. They need owner completion and legal review before any public release.
- Install/offline behavior is enabled in the production build, not the live-editing preview. A bounded local production-asset fixture verified the real service worker without connecting to any account or API.

**Data boundary:** this is an approved provider migration, not a copy of the old cloud database. Existing Firebase accounts, history and documents were not read or imported. The old project remains untouched; new Clerk identities have new PostgreSQL workspaces.

## Onboarding short-viewport correction — 2026-12-06

**Confirmed cause:** `html/body` deliberately prevent document scrolling, while onboarding previously imposed a 650px desktop minimum (or `100vh` on mobile) without an inner scrolling region. The sticky footer was inside a clipping shell and could remain below the visible viewport. The original tall-only smoke did not catch this.

The shell is now capped to the available viewport, with `100vh`/`100dvh` fallbacks and Visual Viewport resize tracking for software-keyboard overlays. A `min-height: 0`, touch-scrollable question area is separate from the non-shrinking bottom action bar, which includes safe-area padding. Enabled Continue is visibly green; disabled actions remain legible. Selecting a mode keeps its confirmation and focuses Continue without advancing; Enter on a selected option continues. Each new step resets its content scroll/focus.

Standalone legal, error/not-found, loading, offline and account-recovery screens now own bounded scrolling. Existing sign-in/signup, Settings, Memory, Connections, Tasks, Ledger and drawer scrollports were checked; native confirmation dialogs and floating chat are constrained to available height. System Check now says **AI service**, not “OpenAI configuration”. Authentication guards, approval rules, data shapes, Ledger behavior and backend action logic were not changed.

### Current verification

| Check | Actual result |
| --- | --- |
| `pnpm run typecheck` | Passed across all packages |
| `pnpm lint` | Passed: 0 errors, 0 warnings |
| `pnpm test` | **120 backend/contract + 35 frontend = 155 passed**, 0 failed, 0 skipped |
| Frontend production build | Passed with `PORT=24387 BASE_PATH=/ pnpm --filter @workspace/lifes-assistant run build` |
| API production build | Passed with `NODE_ENV=production pnpm --filter @workspace/api-server run build` |
| `pnpm test:viewport` / direct viewport smoke | Passed all 6 scenarios: **36 onboarding advances and 114 action reachability checks** |
| Full `pnpm test:app` | **Passed, exit 0**, including all six real-AI signed-in scenarios, privacy/accessibility smoke and production PWA fixture |
| Broader accessibility/privacy component | 44 audits, 0 axe violations, 0 horizontal document overflows; fictional export/deletion, conversation operations, keyboard and offline draft checks passed |
| Production PWA component | Real SW control, offline shell, manifest, security headers and no API/private cache requests passed |

These are the current direct CLI results. The configured `app-smoke` workflow still displays an older failed run (502 on its initial unauthenticated chat probe); it was not rerun in addition to the successful expanded CLI run, to avoid repeating paid AI calls. Both managed web/API workflows were left running.

| Viewport | Six onboarding Continue/Save clicks | Full real-AI signed-in smoke |
| --- | --- | --- |
| 390×560, touch | Passed | Passed |
| 360×520, touch | Passed | Passed |
| 844×390, touch landscape | Passed | Passed |
| 1280×560 | Passed | Passed |
| 1024×600 | Passed | Passed |
| 390×844, 200% computed text sizes | Passed | Passed |

Onboarding checks inspect the entire action bounding box against the **visual** viewport and hit-test its centre before clicking; no auto-scroll masks an unreachable onboarding footer. Auth, legal, panel, conversation-dialog and typed account-deletion actions additionally must be reachable through their own scrollports. Layout tests intercept optional AI acknowledgements and remove only their own guarded fictional accounts; real signup is not submitted. The final enlarged-text regression also doubles fixed-pixel/important input typography, not just root rem sizes.

Real-AI smoke verified streamed replies, task tools, Regenerate/Edit without duplicate tasks, provider web citations, Stop/visible Continue, Tasks/Ledger, PostgreSQL memory/preferences, reload continuity and two-tab sign-out at all six sizes. The `Continue` generation itself is not invoked by that smoke. Public sign-in and signed-in short/enlarged onboarding screenshots were inspected.

**Limits:** keyboard height was simulated by shrinking Visual Viewport without changing layout height; physical iOS/Android browser bars/keyboards, native accessibility text settings and real screen-reader behavior remain unverified. Real Clerk signup/reset/social authorization/identity deletion and production deployment/backup restoration were not performed. Legal owner placeholders remain. No new required secret, package installation, production publish, old Firebase access or live customer-data change was needed. See `docs/OPERATIONS.md` for the focused non-AI layout command and the increased real-AI scope of `test:app`.

## What changed

### Stage 2b: daily use, privacy and upkeep

- Auto-growing multiline composer, desktop Enter/Shift+Enter behavior and phone Return/Send behavior. Offline text remains in the box/session draft and is never silently queued.
- Per-message Copy, code Copy, markdown tables, sideways-scrolling code, reading-position preservation and Jump to latest. Regenerate and Edit/resend are reply-only: the server forcibly removes tools/attachments, keeps original receipts and does not repeat committed actions.
- Conversation search runs on the owner-scoped server. Rename/pin/confirmed deletion and first-exchange titles were added. Deletion removes the conversation, its messages and linked chat retry caches atomically; task records and Action Ledger receipts remain.
- Privacy downloads one consistent owner-only JSON snapshot. Exact type-to-confirm account removal deletes documents/usage/allowances and the managed sign-in identity. A blocked retry state handles provider failure; owner locks and removal guards prevent in-flight writes resurrecting data. Finished removal retains only a one-way account digest/state/dates, not raw UID/content.
- Export and removal completions from an old account cannot download into or sign out a newly switched account. Real Clerk deletion was not performed; provider failure/retry was tested with an injected fake identity remover and development PostgreSQL.
- Public plain-language legal drafts, truthful data/AI/connection explanations and sign-in/Settings links. Removed the remaining old-host callback fallback from the interface.
- Production-only static-shell service worker, clear offline state, iOS/Android install hints and no private/API/auth caching. Both services apply CSP, HSTS, nosniff, referrer policy and frame-ancestors; development has scoped exceptions for preview tooling.
- Shared accessible dark contrast, visible keyboard focus, minimum 44px buttons, a skip link, responsive Settings categories, keyboard drawer behavior and labeled estimator fields. These are automated app-DOM checks, not a screen-reader/WCAG certification.
- Split chat and estimator into lazy chunks with loading skeletons. Removed duplicate conversation metadata polling from chat; the history browser owns its refresh/search state.
- Removed 65 unreferenced frontend source files, 51 unused frontend direct dependencies, the unused generated React-query client package, `/test`, sandbox runtime, the unused source archive and generated evidence. Original source/history remain in Git. The retired Canvas keeps only immutable artifact registration metadata and no running service.
- Fixed all inherited lint warnings, converted the test config to explicit ESM, and added owner operations/backups/rollback guidance in `docs/OPERATIONS.md`. No framework replacement, production publish or optional-service enrollment was required.

### Stage 2a: assistant, recall and reliability

- Added fetch/SSE replies with live text, actual tool/search status, tappable provider sources, Stop and Continue. Unsupported streaming transparently uses the buffered path.
- Browser disconnects do **not** cancel server work. Durable checkpoints retain exact tool-call IDs before execution; request-lease fencing and transactional receipts prevent repeat writes on retry. Finished requests replay the stored result. Explicit Stop caches the partial response and receipts, including when cancellation arrives before generation starts.
- Final assistant messages and the completed request cache are saved atomically. Cancellation and completion share the owner transaction lock. Cross-process cancellation is checked every two seconds and inside tool transactions; Stop does not undo a committed action.
- Verified built-in web search with `gpt-6.2-astra`; only actual provider citation annotations become source links. Memory's assistant preferences include a saved per-user off switch. Search results are untrusted context, never action authorization; compatibility fallback cannot pretend to browse.
- Removed browser downloading of up to 40 conversations for recall. PostgreSQL FTS searches only the verified owner's messages/records, joins that owner's conversation titles, and supplies dates with an explicit partial-coverage warning. Retrieval is bounded to 18 excerpts/18,000 characters.
- Memory retrieval considers 100 relevant saved items of up to 500 characters and selects 24 per request. Pause is enforced server-side, not by browser-supplied context. Explicit save/forget controls now also support editing. No automatic long-term saving was introduced.
- The migrated port already allowed 8,192 output tokens. Ordinary replies retain that; document/repository reviews allow 16,384. Limit/stopped responses expose Continue without repeating tool actions. Persisted message/checkpoint text can hold 100,000 characters within the existing 512 KiB document cap.
- AI/database outages return plain 503, never provider-auth 401 or raw provider errors. Missing/expired app sessions return 401 and trigger one silent browser refresh. Changed accounts prevent replaying an old mutation. After SSE headers are sent, an outage is a typed error event with status 503 rather than an impossible HTTP status change.
- Attachment validation returns 413 with the actual limit: 2.4 MB combined encoded chat-attachment payload; transcription files remain limited to 25 MiB.
- Added PostgreSQL-backed endpoint burst/minute limits, atomic daily request/attachment allowances, owner controls and count-only token usage records. Unknown provider usage stays null/unknown, including aborted requests; this accounting never logs message content.
- Defaults: 200 AI route attempts and 20 attachments per UTC day; chat 8/10 seconds and 40/minute, transcription 3/10 seconds and 10/minute, Radar 5/10 seconds and 20/minute. Helpers share the daily pool. Failed attempts count; completed cached replays do not. Verified owners are exempt.
- Canonical primary verified email/name come from the server-side Clerk SDK and refresh after a 60-second metadata cache. `OWNER_EMAIL` uses that verified email only; otherwise the first registered Clerk identity is exempt, never a synthetic dev account or browser profile. Earliest-user lookup is cached five minutes.
- Radar keyset-pages through all records/open loops, not just 200. Stable source IDs prevent new duplicate source follow-ups; legacy state is retained. Version checks and conflict re-reads preserve concurrent snooze/resolution.
- Preserved the original theme, features, development-auth restrictions, approval-first external actions and Action Ledger receipts. No model change, publishing or old Firebase access occurred.

### Sign-in and session handling

- Replaced Firebase authentication and Google identity lookup with Replit-managed Clerk and verified server sessions.
- Browser requests use same-origin cookies, not Firebase bearer tokens. Body/header user IDs cannot select an owner.
- Identity changes gate/remount private UI; generation guards reject stale reads. Clerk handles its own session changes; fictional test sign-out also clears another tab immediately.
- All data/AI APIs are protected centrally. Public exceptions are health, managed auth transport and nonce-validated OAuth callbacks. The guarded dev login and secret-authenticated cron are explicit special cases.
- Preserved the dark sign-in wording and `/demo` link. Google is visible; Apple is not enabled in the current Auth configuration. The widget will expose configured providers rather than simulated buttons.

### Persistence and preserved features

- Added the owner-scoped Drizzle `user_documents` table with JSONB data, versions, timestamps, collection/order/kind indexes and a 512 KiB document cap.
- Added a Firestore-shaped server store, relative-collection allowlist, value/depth limits, pagination and optimistic concurrency.
- The root profile uses the same document store. Message/conversation updates and Radar task/receipt/resolution writes remain atomic.
- Browser `lib/backend` preserves the original UI-facing method contract and adds conversation/account operations. Its legacy `firebaseBackend` identifier is a compatibility alias only.
- Replaced listeners with fetch/refresh on writes, workspace events and focus, plus visible-tab polling about every 20 seconds. Failures throw instead of becoming false empty lists.
- Preserved conversations, tasks, quotes, notes, projects, people, search, email drafts, capture/transcript review, memory controls, Focus Brief and Radar snooze/resolution.
- Kept the home Radar reliability behavior from the earlier draft-PR review: unknown/error counts are not zero/all-clear, and stale success/failure responses cannot win.
- Added direct Action Ledger navigation. Existing theme/scoped styles remain.
- Removed active Firebase SDK packages, Firebase configuration/rules, service-account code and Firebase environment requirements.

### AI, Radar and optional connections

- All runtime AI uses Replit AI Integrations. Primary `gpt-6.2-astra`, fallback `gpt-5.4-mini`; optional model overrides remain. No separate `OPENAI_API_KEY` is required.
- Preserved the Responses tool loop, autonomy policy and durable receipts. A Chat Completions/tools compatibility path remains if Responses rejects tools.
- Added durable owner-scoped chat claims and deterministic tool receipts/transactions to prevent duplicate retry actions.
- AI errors use plain temporary-unavailability/retry wording. They do not ask users to fix an external AI account.
- Transcription uses the managed integration; WebM normalization uses local ffmpeg before transcription.
- Daily Radar enumerates PostgreSQL users, needs no Google service account, and runs at most once per local day on app open. Cron still requires `CRON_SECRET`; no sweep sends anything.
- Google/GitHub OAuth and Resend code remain optional. Encrypted connection bundles now persist in account-scoped PostgreSQL drafts; connection callbacks are owner-bound. Missing OAuth configuration is shown as not set up.
- External actions remain approval-first even with legacy auto-send settings. Email retains verified-owner/content-scoped provider retry keys; identical intentional re-sends are also suppressed during Resend's 24-hour key-retention window.

## Original stage 2b verification results (historical)

| Check | Actual result |
| --- | --- |
| Development Drizzle schema push | Passed; table/index changes applied only to the workspace database |
| OpenAPI request/Zod generation | Passed, including generated-library typecheck |
| `pnpm run typecheck` | Passed across all packages |
| `pnpm lint` | Passed with `--max-warnings 0`: **0 errors, 0 warnings** |
| `pnpm test` | **120 backend/contract + 32 frontend = 152 passed**, 0 failed, 0 skipped |
| Frontend production build | Passed: `PORT=24387 BASE_PATH=/ pnpm --filter @workspace/lifes-assistant run build` |
| API production build | Passed: `NODE_ENV=production pnpm --filter @workspace/api-server run build` |
| Desktop live-AI smoke | Passed `node tests/migration-smoke.mjs`: onboarding, real streamed reply/task tool, real Regenerate and Edit/resend without another task/action, cited web search, Stop/visible Continue, memory/preferences, Tasks/Ledger, reload and two-tab sign-out |
| Phone live-AI smoke | Passed `APP_TEST_PHONE=true node tests/migration-smoke.mjs`, including touch Send behavior and the same live AI/database scenarios at 360px |
| Privacy/accessibility smoke | Passed `node tests/daily-polish-smoke.mjs`: **44 app-view/settings/device audits, 0 violations, 0 horizontal document overflows**; keyboard/focus, actual code Copy, search/rename/pin/confirmed cascade, account JSON export, typed fictional-account deletion and offline draft/reload/phone Return checks |
| Production PWA/headers | Passed `node tests/pwa-smoke.mjs`: real SW control, install manifest/icons, offline shell at 360px, no API requests/private cache, production headers |
| Production frontend test entry | Confirmed absent from built assets |
| Managed sign-in/signup UI | Rendered without submitting an account; email/Google and signup password field observed |
| Desktop/mobile inspection | Signed-in browser checks at 1280px and 360px, plus public demo/auth/legal and production offline-shell checks; no real signup submitted |

The original combined stage 2b `pnpm test:app` run completed desktop and reached the phone sign-out step before a test-harness navigation timeout: the script had not reopened the phone drawer to reach Sign out. The corrected phone command passed independently; unchanged desktop live-AI results were retained rather than charging for duplicate calls. Those historical component results are recorded here. The subsequently expanded root command and its successful complete run are recorded in the onboarding correction above.

Stage 2b adds ten backend contracts for account-only paged exports, export interruption, owner-bound conversation search/rename/pin/delete and rollback, revision restrictions, failed identity removal/retry/stale-write rejection and security headers. Seven frontend cases cover semantic tables, safe code Copy, legal placeholders, exact account confirmation, retry errors and old-account export/deletion completion guards. All provider calls in unit/contract tests are mocked.

The app-view audit found and fixed inherited low-contrast secondary text, unlabeled estimator fields and a non-keyboard-focusable scrolling callback URL. Browser checks also corrected their own timing/navigation assumptions: deletion assertions now wait for the committed response, and focus checks explicitly enter keyboard modality after pointer actions. Final component checks passed. Signed-in desktop/phone screenshots and unsigned sign-in/demo previews were inspected.

New database/HTTP tests prove unsigned rejection, forged-owner rejection, A/B document isolation, a single optimistic-concurrency winner, message deduplication and rollback, atomic Radar task/receipt/resolution and rollback, idempotent tool receipts, in-flight chat exclusion, cached chat replay/reclaim, cross-origin rejection, server-owned chat claims, document-size enforcement and production-disabled test auth.

Stage 2a adds 27 backend contracts and 10 frontend cases: streaming and buffered fallback, explicit cancellation/partial persistence, dropped-stream replay, checkpoint recovery after a committed tool and provider outage, dated owner-only FTS, pause/forget and larger memories, web-off enforcement, burst/minute/daily limits and concurrent reservations, verified Clerk profile refresh/owner rules, forged profile rejection, >200-record Radar scans and deterministic source IDs, concurrent snooze/resolve/CAS conflicts, 401-vs-503 and 413 handling, citation URL safety, incremental UTF-8, session refresh/account-switch fencing, memory editing and preference rollback.

The first expanded smoke attempt exposed Chromium's inability to retrieve EventStream bodies through its debugging protocol; the test now observes a cloned browser Response without substituting results. The next run found a delayed checkbox state change; that UI race was fixed with a pending state and rollback test. The final full smoke passed. A subsequent visual-only composer fix was checked separately without contacting AI: one automatic brief attempt was intercepted/blocked; Send's right edge was **366.61px inside a 390px viewport**, and no horizontal document overflow occurred.

The existing frontend tests retain loading/error/all-clear and stale-response races, Radar retry, evidence-backed local Focus Brief, snoozed/resolved exclusion, memory errors/pause, explicit transcript editing, owner-scoped handoffs, all three modes and blocked-storage capture.

### Real AI checks — not mocked

Stage 2a's standalone primary-model probe completed a real `web_search`, returned one provider citation, and streamed six text deltas (first delta **3,887 ms**). Reported usage: **5,674 input / 90 output tokens**. The explicit, billed development-only reproduction script is `node tests/stage2-ai-probe.mjs`; it is not part of unit tests.

The stage 2b desktop and phone browser checks each observed real streamed replies, a completed task function call, real Regenerate and Edit/resend answers with unchanged saved task IDs and no new actions, one real web citation rendered as a source link, and explicit Stop preserving partial text. Continue was visible; another live continuation was not generated. Both checks also passed PostgreSQL-backed memory add/edit/forget, saved search preferences, conversation reload, Tasks/Ledger visibility and two-tab sign-out. No uncaught page errors occurred.

The original migration's real-call checks below are retained as historical verification; image/audio probes were not repeated for stage 2a:

1. Responses API, `gpt-6.2-astra`: forced `record_probe` function call returned valid `ok: true` arguments.
2. Responses image input, `gpt-6.2-astra`: correctly identified a generated red image.
3. `gpt-4o-mini-transcribe`: transcribed the generated fictional sample as **“The assistant test is ready.”**
4. Browser smoke: completed fresh mixed-mode onboarding; received a real chat reply; asked the assistant to create a task through its tool; observed the task in Tasks and its receipt in Action Ledger; reloaded the conversation; signed out and observed both tabs clear and protected reads return 401.

The browser smoke asserts no uncaught page errors. Expected unsigned-session 401s and Clerk's development-key notice are not authentication failures.

## Remaining configuration and unverified behavior

**Core workspace services are provisioned.** No additional owner-supplied secret is needed for the tested fictional session + PostgreSQL + real AI flow.

Stage 2a adds no required secret. Optional non-secret configuration names are `OWNER_EMAIL`, `AI_DAILY_MESSAGES`, `AI_DAILY_ATTACHMENTS`, `AI_CHAT_BURST`, `AI_CHAT_PER_MINUTE`, `AI_TRANSCRIPTION_BURST`, `AI_TRANSCRIPTION_PER_MINUTE`, `AI_RADAR_BURST`, `AI_RADAR_PER_MINUTE`; defaults and owner exemptions are documented in `replit.md` and the API `.env.example`.

- **Real Clerk accounts:** no actual signup, verification email, password reset, Google/Apple authorization or real identity deletion was submitted. Server profile/verified-email and deletion retry checks used mocked SDK calls plus development PostgreSQL. Real delivery, identity deletion and provider lifecycle still need disposable-account QA. Apple currently needs enabling/configuration in the Auth pane. Development/Production identities are separate.
- **Old Firebase history:** intentionally not imported. Bringing it into the new workspace would require separate explicit approval and a controlled export/import plan.
- **Optional Google/GitHub:** configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `INTEGRATION_STATE_SECRET`, `INTEGRATION_TOKEN_SECRET` as applicable. Authorization, refresh, revoke, scopes and real account reads remain unverified. Register the actual callback origin; `NEXT_PUBLIC_APP_URL` is optional.
- **Email:** optional `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_DOMAIN_VERIFIED`, `RESEND_DOMAIN_ID` and a verified domain are needed. No email was sent; real delivery and provider-side deduplication remain unverified.
- **Scheduling:** optional `CRON_SECRET` is needed for unattended cron authorization. App-open sweeps were exercised by the smoke; no production scheduler or autoscale timer reliability was tested.
- **Voice/images:** real SDK image/transcription calls passed. Physical microphone permissions, mobile recording and the complete recorded-WebM upload/conversion flow were not exercised.
- **Fallbacks/outages:** buffered streaming fallback, upstream failures, rate races, token-limit Continue and dropped-connection recovery were contract-tested with mocked providers. The smaller model, a real provider outage, cross-process host death/recovery and the Chat Completions compatibility path were not forced live.
- **Retained tools:** their contracts/tests and backend method coverage pass; every quote/project/note/person/search/email editing path was not separately exercised in a real browser.
- **Production:** no published app, production database, production schema migration, live auth tenant or production domain was touched or verified.
- **Performance:** the main entry is about **371.7 kB / 111.35 kB gzip**; chat is about **65.45 / 18.87 kB gzip** and estimator **41.67 / 9.88 kB gzip**, loaded separately. Other lazy workspace/auth resources add to total transfer; this is not a full first-load or slow-network benchmark. The former chunk-size warnings are gone.
- **Accessibility/install:** app-owned DOM and keyboard checks exclude third-party iframe contents. Physical iPhone/Android installation, Safari/Firefox, VoiceOver/NVDA/TalkBack, every conditional validation/hover state and complete WCAG conformance are not certified. There is no native iOS binary or App Store submission.
- **Legal/backups:** owner placeholders and legal review remain. Production backup settings/retention and a real restore drill were not inspected or enabled; see `OPERATIONS.md`. No required new secret was added for core operation.
- **Lint/toolchain:** zero lint warnings. Expected development-key notices and Node's experimental TypeScript-loader notice are not application failures.

## Security review boundary and historical findings

Current tests verify application-level owner isolation, verified sessions, nonce/owner checks, optimistic writes, atomicity, retry safety and approval-first policy. This is not an independent penetration test or a fresh comprehensive dependency/privacy scan.

The previous review recorded **4 critical, 39 high, 35 moderate and 4 low** dependency findings in the unused archive, plus two medium static findings concerning archived setup material and allowlisted OAuth nonce-cookie forwarding. These are historical, not a fresh scan of this release. The unused archive was removed after confirming original source in local `origin/main` history; Git history was preserved. No archived setup value was used. This work does not claim a new dependency/SAST or penetration-test result.

The native-handler adapter still allowlists OAuth nonce cookies; browser identity is verified before binding the native Request. SQL is private to the server and owner-bound. Public SQL/RLS policies were not introduced.

Runtime checks also caught and fixed a Zod bundling initialization problem and an old Vite optimized React cache. Zod is now a direct externalized API runtime dependency; the installed React/React DOM versions match.

## Reproduce and evidence

Use the managed web/API workflows, not duplicate servers. Then run:

```sh
pnpm run typecheck
pnpm lint
pnpm test
PORT=24387 BASE_PATH=/ pnpm --filter @workspace/lifes-assistant run build
NODE_ENV=production pnpm --filter @workspace/api-server run build
pnpm test:app
```

The last command consumes real AI usage and creates clearly named fictional test records. It requires Chromium or `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Do not target a published app or enter private information in the test workspace.

Temporary screenshots/logs are not release source and are cleaned from `generated-artifacts/` after verification. Concise actual results are kept here; local check logs live under `/tmp` and are not a durable backup. The review branch is **`replit-main`**; never push `main` or force-push. Publishing still requires separate approval.
