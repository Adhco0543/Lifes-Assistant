# Life's Assistant owner operations

## Safety and daily operation

This is the existing app, using Replit-managed Clerk, development PostgreSQL and Replit AI Integrations. The old cloud project has not been accessed or imported. Never publish, restore a database, migrate production data, send external messages or authorize an integration without the owner's approval.

Start the two existing managed workflows: **artifacts/lifes-assistant: web** and **artifacts/api-server: API Server**. Do not create duplicate servers. The API's development command builds once, then starts Node; restart that workflow after server changes. Vite refreshes frontend changes.

Review `/demo` without signing in; it uses fictional data and makes no API calls. The development-only **Open isolated test workspace** path is also fictional, but its chat uses real, billed AI. Do not enter private information there.

## Where data lives

- Account documents, conversations/messages, tasks, notes, projects, people, quotes, drafts, memory, settings, connections and Action Ledger receipts: owner-scoped JSONB in `user_documents` in this app's PostgreSQL database.
- AI request counters and owner-configured limits: `assistant_usage` and `assistant_allowances`. Usage logs contain counts/IDs/models, not message content.
- App sign-in identities: the managed Clerk tenant, configured in Replit's Auth pane. Development and production identities are separate.
- OAuth tokens: encrypted account documents; keep the encryption/signing secrets stable and private.
- Unsent chat text: temporary, account-scoped browser session storage. Attachments are not silently queued or copied into the offline cache.
- Production service worker: generic shell and static assets only, never API responses, exports, auth state or private records. It is intentionally disabled in the live-editing Vite preview.

Settings → Privacy downloads one JSON snapshot of the account's database rows, including encrypted connection blobs and usage counters. It is not a database backup or an automatic restore/import mechanism. Store exports privately, not in GitHub.

Confirmed account removal deletes its documents, usage and allowances, then deletes its Clerk identity. A failed identity-provider step leaves a blocked, retryable removal state. Completed removal retains only a one-way account-ID digest, state and timestamps to prevent stale sessions/workers recreating deleted rows; it retains no raw user ID or content. Existing backups may contain earlier copies until retention expires. Removing app data does not delete content in Google/GitHub or undo already committed actions.

## Checking short windows and onboarding

Run `pnpm test:viewport` for the focused layout regression without AI provider calls. It uses guarded fictional development identities, renders the real managed sign-in/signup widgets without submitting them, and intercepts optional onboarding AI acknowledgements. It completes all six setup steps at 390×560, 360×520, 844×390, 1280×560, 1024×600 and 390×844 with doubled text. Actions are checked against the visible viewport and hit-tested before clicking; auth and destructive confirmations must be reachable through their own scroll containers. The fictional test accounts are removed afterward.

`pnpm test:app` additionally runs the existing real-AI signed-in smoke at all six sizes, followed by the broader accessibility/privacy and local production-PWA checks. **This consumes more real AI usage than the earlier two-size smoke.** Never point it at production. A simulated keyboard viewport/text-size audit is not a substitute for testing Safari/Android browser bars, native accessibility text settings and physical keyboards.

The app deliberately locks document scrolling. Do not reintroduce tall minimum heights in full-screen flows or put primary actions inside a clipped, non-scrollable area. Onboarding keeps the footer outside the scrolling question area, uses dynamic/visual viewport height and safe-area padding, and never auto-advances merely because a mode was selected.

## Before a future publish — not performed

1. Obtain explicit owner approval. Fill the marked business-name/contact placeholders in `/privacy` and `/terms`; obtain appropriate legal/privacy review.
2. Run the checks in `replit.md`. The browser smoke consumes real AI usage and must target only a development workspace.
3. Use Replit's Publishing pane, review the existing artifact production settings and choose the hosting region before first publication. Do not substitute the development command for the production run command.
4. Review every production database/schema change. The new deletion-guard table is additive. Never run the development schema-push command against production casually.
5. Check managed production sign-in configuration, allowed origins, social providers and redirect domains in the Auth pane. Leave the managed proxy configuration to Replit. Test real signup, reset, Google/Apple flows and account deletion with explicitly disposable accounts.
6. Review production secret configuration by **name**, not by pasting values into chat or source. Keep `ENABLE_DEV_TEST_AUTH` off; production/deployment guards must remain in place even if it is accidentally set.
7. Review capacity, AI usage budgets, privacy/visibility and optional integration permissions. Publishing is an owner action; no production publish occurred during this work.
8. After an approved publish, verify real sign-in/chat, headers, install/offline behavior, ownership isolation and optional callbacks at the actual published URL. A development preview URL is not a production webhook URL.

## Rollback and backups

Code checkpoints/Git history and database recovery are different. Revert code through Replit Checkpoints or a normal reviewed Git revert; never force-push `main` or `replit-main`. A code rollback must remain compatible with the current schema and cannot undo an already sent external action.

Replit documents development database checkpoints and production point-in-time recovery. Production PITR normally covers seven days; eligible plans can extend retention. Daily scheduled backups are optional and not necessarily enabled. Their settings, restore points and plan availability must be inspected in the Database pane; this work did **not** verify or enable a backup schedule. A project checkpoint does not restore the production database.

Before any restore: get approval, identify the database/environment and timestamp, assess which later writes will be lost, take an appropriate current backup/export and plan how to reconcile account removals. A full restore can bring back previously deleted data. Restore first to an isolated environment when supported; verify ownership, document versions, sign-in mapping, receipts and deletion safeguards before allowing traffic. Never assume this app's offline cache or Git repository backs up user data.

Official references:
- https://docs.replit.com/features/data-and-storage/data-recovery
- https://docs.replit.com/features/version-control/checkpoints-and-rollbacks

## Optional configuration — names and purpose

No extra secret is needed for the verified core fictional-session/database/AI flow.

| Names | Purpose |
| --- | --- |
| `OWNER_EMAIL` | Optional usage exemption, compared only to the server-verified primary Clerk email. Otherwise the earliest registered Clerk user is exempt, never a fictional test identity. |
| `OPENAI_MODEL`, `OPENAI_FALLBACK_MODEL`, `TRANSCRIPTION_MODEL` | Optional model overrides. Defaults remain `gpt-6.2-astra`, `gpt-5.4-mini`, `gpt-4o-mini-transcribe`. Do not add a separate provider account/key. |
| `AI_DAILY_MESSAGES`, `AI_DAILY_ATTACHMENTS` | Default per-user UTC-day allowances. |
| `AI_CHAT_BURST`, `AI_CHAT_PER_MINUTE`, `AI_TRANSCRIPTION_BURST`, `AI_TRANSCRIPTION_PER_MINUTE`, `AI_RADAR_BURST`, `AI_RADAR_PER_MINUTE` | Endpoint rate limits; failed attempts count, finished cached replays do not. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional end-user Google OAuth; register actual callback origins and request only required scopes. Not the app's managed Google sign-in. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Optional end-user GitHub OAuth; workspace-owner GitHub access is never an end user's connection. |
| `INTEGRATION_STATE_SECRET` | Signs OAuth state to prevent callback tampering. |
| `INTEGRATION_TOKEN_SECRET` | Encrypts stored optional connection tokens; losing/changing it can make existing tokens unreadable. |
| `SESSION_SECRET` | Stable signing fallback where used by the existing session/OAuth helpers; keep private and stable. Managed Clerk remains the real sign-in authority. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Optional outbound email provider and sender. Sending remains approval-first. |
| `EMAIL_DOMAIN_VERIFIED`, `RESEND_DOMAIN_ID` | Optional sender/domain configuration; flags are not proof of real delivery or provider verification. |
| `CRON_SECRET` | Authorizes the existing machine-triggered Radar sweep. App-open daily sweeps work without a continuously running timer. |
| `NEXT_PUBLIC_APP_URL` | Optional stable callback origin override. Never use a guessed production URL. |

Missing optional connections must stay **not set up yet**, never simulated as connected. No optional provider was enrolled or paid commitment enabled. Use the Auth pane for Apple/Google sign-in settings; do not replace managed Clerk with a separate tenant.

## Monitoring and maintenance

Check workflow logs and production Monitoring only in the intended environment. Watch 401/session refresh failures, 503 dependencies, 413 attachment limits, 429 allowances, unknown token-usage counts and pending account removals. Do not log chat bodies, attachment bytes, cookie values or decrypted connection tokens.

Run typecheck, zero-warning lint, unit/contract tests, both builds and the guarded desktop/phone smoke after meaningful changes. The comprehensive smoke also checks keyboard/automated accessibility, conversation CRUD, fictional-account export/deletion and a bounded local production-PWA fixture. Real provider calls and real Clerk lifecycle checks are distinct from mocks; keep that distinction in the release report.

## Bella's lists, trackers and reminders

- These are owner-bound JSON documents in the existing PostgreSQL store, not a new remote database. Lists, reminders, due occurrences, tracker definitions and entries use `records`. Reviewed role preferences live in the root profile. Tracker proposals are drafts, not created trackers.
- Account JSON export/removal already covers these collections, action receipts, reminder delivery attempts and encrypted push subscriptions. Per-device navigation counters and unsent edits use user-scoped browser keys and are removed by account deletion. Normal sign-out preserves unsent edits for the same user.
- Applying/resetting tailoring does not delete existing lists, trackers or entries. Starter items are created only if missing; existing contents and tracker definitions are not overwritten. Changes to a populated tracker's fields require a new tracker so old entries are not silently reinterpreted.
- Reminder dates use IANA time zones and local wall-clock recurrence. On a spring-forward gap, the server shifts to the next valid time; on an ambiguous fall-back time it uses the earlier occurrence, not both. Monthly dates retain their original day, constrained to the month's last day. Missed repeat occurrences are coalesced into one due notice instead of flooding a returning user.
- A due notice and its in-app receipt commit in one owner-locked transaction. Concurrent/restarted sweeps cannot create the same occurrence twice. Push/email attempts are durably claimed **before** contacting the provider. A failure after provider acceptance is ambiguous: do not automatically retry it and risk duplicate notifications. A crash after a claim can therefore miss that external notification; the in-app notice remains.
- The active server checks due reminders approximately every 30 seconds. A visible app also requests an owner-only sweep. This is **not a promise of background delivery on an asleep autoscale instance**.

### Reliable operation after a separately approved publish

No publishing or paid scheduler was enabled for this work. For unattended reminders, arrange an authenticated recurring command to call the existing `/api/cron/life-radar?scope=reminders` endpoint at the required interval, or separately approve an always-running worker. The full cron endpoint without `scope` also retains daily Radar processing.

Use a verified published origin, never a workspace preview URL. Configure `CRON_SECRET` in both the app and the caller and send it in the Authorization bearer header, not the URL. For a private published app, the caller additionally needs Replit's external-access protection bypass; that is separate from the app's cron authorization. Verify reachability and the schedule/compute availability with the chosen scheduler before claiming unattended delivery. Replit documents Scheduled Deployments as periodic command jobs; minimum cadence and this app's final scheduler configuration were **not verified**.

### Notification setup and limits

1. In-app delivery needs the running API or a foreground sweep and no notification permission.
2. Web push additionally needs **`WEB_PUSH_PUBLIC_KEY`**, **`WEB_PUSH_PRIVATE_KEY`** and **`WEB_PUSH_CONTACT`** (a valid VAPID `mailto:` or HTTPS contact). Use a matching P-256 VAPID pair generated in a trusted owner-controlled environment. Store the private key through Replit Secrets, never chat, source files, command history or a committed `.env`. Replit's documented secure form does not provide an automatic save-generated-key operation, so the workspace has not fabricated or silently stored a key pair.
3. A browser must explicitly enable notifications. Production's existing service worker handles push; the Vite preview does not register it. iPhone requires adding the app to the Home Screen and browser/OS support. Permission or a saved subscription is not proof of delivered notifications.
4. Up to 10 devices per account are supported. Subscriptions are encrypted with a key derived from the private VAPID key; changing that key requires re-enabling subscriptions. Disabling push clears that account's registered devices. The worker keeps only an account digest for matching notifications and suppresses mismatched/signed-out account messages; it never caches private API responses.
5. Email reminders are optional, only to the account's server-verified email, and require explicit per-reminder opt-in plus the existing sender configuration: **`RESEND_API_KEY`**, **`EMAIL_FROM`**, **`EMAIL_DOMAIN_VERIFIED`**. Do not enroll a sender or enable a paid service without approval. Chat-created reminders default to in-app only.
6. Monitor `settings` documents of kind `reminder_delivery`: `claimed`, `accepted`, or `failed_or_unknown`. Accepted means the provider accepted a request, not that the person saw it. Keep logs free of notification contents, endpoint tokens and email addresses.

## Stage 4: Bella for any situation

- **Shipped:** situation planner (proposal → explicit confirmation → owner-scoped project/tasks/lists/reminders/drafts), Look it up (only exact passages from pages fetched in that request; public HTTPS only, private/app-owned destinations refused), inventory (idempotent adjustments, reorder flagged when on hand is **at or below** the reorder point, supplier lists/draft emails only) and mail-app handoff (Open in mail app / Share / Copy). Handoff is recorded as `handed_to_mail_app` or `marked_sent_by_user` with `providerConfirmed: false`; Bella never records it as sent.
- **Not shipped, hidden behind an off-by-default flag:** household routines, weekly meal plans, the appointments view, role tailoring shortcuts for them, and the gentle catch-up card (reminder follow-ups). The server refuses `routine.*`/`meal.*` actions, withholds their assistant tools, and skips routine resets unless `BELLA_STAGE4_PREVIEW=true`; the browser hides them unless `VITE_BELLA_STAGE4_PREVIEW=true`. Leave both unset in production.
- `scripts/src/reminder-job.ts` is prepared for a future scheduled reminder sweep but **no scheduler was created**. Web push remains "not set up yet": add `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` and `WEB_PUSH_CONTACT` only through Replit Secrets, as described above.
- `node tests/bella-stage4-smoke.mjs` checks the shipped screens with one fictional account and two paced real-AI requests.

`pnpm test:stage3` uses reserved fictional development accounts and real Replit AI requests to exercise the new flows. It must not run against a published app. `pnpm test:app` includes that test plus the existing short-viewport, signed-in, accessibility and PWA checks.
