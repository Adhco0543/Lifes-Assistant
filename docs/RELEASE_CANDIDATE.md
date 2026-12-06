# Life's Assistant — Replit migration review candidate

Verified in the development workspace on **2026-12-06**. No publishing, old Firebase access, live customer-data changes or external email sends were performed.

## Review safely

- Open `/demo` for the original fictional interactive demo. The smoke test confirmed **zero API requests** from this route.
- Open `/` or `/sign-in`. The managed dark Clerk widget renders email sign-in and Google. The unsubmitted signup widget renders a password field and fits a 390-pixel viewport.
- Choose **Open isolated test workspace** for a reserved fictional development identity, then complete onboarding. This is not a real Clerk signup. Real AI usage applies; do not enter private information.
- The development entry is absent from production assets. Server test sessions require explicit opt-in, `NODE_ENV=development`, no `REPLIT_DEPLOYMENT`, a reserved `test_` identity and a signed HTTP-only cookie.

**Data boundary:** this is an approved provider migration, not a copy of the old cloud database. Existing Firebase accounts, history and documents were not read or imported. The old project remains untouched; new Clerk identities have new PostgreSQL workspaces.

## What changed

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
- Browser `lib/backend` keeps all 33 backend methods currently referenced by the existing UI. Its legacy `firebaseBackend` identifier is a compatibility alias only.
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

## Actual verification results

| Check | Actual result |
| --- | --- |
| Development Drizzle schema push | Passed; table/index changes applied only to the workspace database |
| OpenAPI client/Zod generation | Passed, including generated-library typecheck |
| `pnpm run typecheck` | Passed across all packages |
| `pnpm lint` | Passed error gate; separate report: **0 errors, 47 warnings** |
| `pnpm test` | **83 backend/contract + 15 frontend = 98 passed**, 0 failed, 0 skipped |
| Frontend production build | Passed: `PORT=24387 BASE_PATH=/ pnpm --filter @workspace/lifes-assistant run build` |
| API production build | Passed: `NODE_ENV=production pnpm --filter @workspace/api-server run build` |
| `pnpm test:app` | Passed complete workspace browser smoke with real AI and fictional identities |
| Production frontend test entry | Confirmed absent from built assets |
| Managed sign-in/signup UI | Rendered without submitting an account; email/Google and signup password field observed |
| Desktop/mobile inspection | Demo, managed auth and signed-in Tasks; signed-in Ledger also inspected |

New database/HTTP tests prove unsigned rejection, forged-owner rejection, A/B document isolation, a single optimistic-concurrency winner, message deduplication and rollback, atomic Radar task/receipt/resolution and rollback, idempotent tool receipts, in-flight chat exclusion, cached chat replay/reclaim, cross-origin rejection, server-owned chat claims, document-size enforcement and production-disabled test auth.

The existing frontend tests retain loading/error/all-clear and stale-response races, Radar retry, evidence-backed local Focus Brief, snoozed/resolved exclusion, memory errors/pause, explicit transcript editing, owner-scoped handoffs, all three modes and blocked-storage capture.

### Real AI checks — not mocked

1. Responses API, `gpt-6.2-astra`: forced `record_probe` function call returned valid `ok: true` arguments.
2. Responses image input, `gpt-6.2-astra`: correctly identified a generated red image.
3. `gpt-4o-mini-transcribe`: transcribed the generated fictional sample as **“The assistant test is ready.”**
4. Browser smoke: completed fresh mixed-mode onboarding; received a real chat reply; asked the assistant to create a task through its tool; observed the task in Tasks and its receipt in Action Ledger; reloaded the conversation; signed out and observed both tabs clear and protected reads return 401.

The browser smoke asserts no uncaught page errors. Expected unsigned-session 401s and Clerk's development-key notice are not authentication failures.

## Remaining configuration and unverified behavior

**Core workspace services are provisioned.** No additional owner-supplied secret is needed for the tested fictional session + PostgreSQL + real AI flow.

- **Real Clerk accounts:** no actual signup, verification email, password reset, Google authorization or Apple authorization was submitted. Email/password form rendering was checked; real delivery/session lifecycle still needs account-based QA. Apple currently needs enabling/configuration in Replit's Auth pane. Development and Production Clerk user stores are separate.
- **Old Firebase history:** intentionally not imported. Bringing it into the new workspace would require separate explicit approval and a controlled export/import plan.
- **Optional Google/GitHub:** configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `INTEGRATION_STATE_SECRET`, `INTEGRATION_TOKEN_SECRET` as applicable. Authorization, refresh, revoke, scopes and real account reads remain unverified. Register the actual callback origin; `NEXT_PUBLIC_APP_URL` is optional.
- **Email:** optional `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_DOMAIN_VERIFIED`, `RESEND_DOMAIN_ID` and a verified domain are needed. No email was sent; real delivery and provider-side deduplication remain unverified.
- **Scheduling:** optional `CRON_SECRET` is needed for unattended cron authorization. App-open sweeps were exercised by the smoke; no production scheduler or autoscale timer reliability was tested.
- **Voice/images:** real SDK image/transcription calls passed. Physical microphone permissions, mobile recording and the complete recorded-WebM upload/conversion flow were not exercised.
- **Fallbacks:** the smaller model and Chat Completions compatibility path were not forced through a live provider failure.
- **Retained tools:** their contracts/tests and backend method coverage pass; every quote/project/note/person/search/email editing path was not separately exercised in a real browser.
- **Production:** no published app, production database, production schema migration, live auth tenant or production domain was touched or verified.
- **Performance:** current main frontend chunk is about **805.86 kB / 207.76 kB gzip**, excluding separately loaded managed-auth resources. Chunk-size warnings remain; slow-mobile-network performance was not measured.
- **Lint/toolchain:** 47 warning-level findings remain, mainly inherited unused variables and hook dependencies. Vite's sandbox config warning and expected development-auth/browser notices do not fail the checked app.

## Security review boundary and historical findings

Current tests verify application-level owner isolation, verified sessions, nonce/owner checks, optimistic writes, atomicity, retry safety and approval-first policy. This is not an independent penetration test or a fresh comprehensive dependency/privacy scan.

The previous review recorded **4 critical, 39 high, 35 moderate and 4 low** dependency findings in the unused `.migration-backup` archive, plus two medium static findings concerning archived setup material and allowlisted OAuth nonce-cookie forwarding. These historical findings were not rescanned or hidden. The archive is excluded from the running/deployed application; do not reuse it without review. No archived setup value was used.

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

Logs, lint JSON, fictional audio and desktop/mobile screenshots are retained in ignored `generated-artifacts/`. They are not committed or deployed. The review branch is **`replit-main`**; publishing still requires separate approval.
