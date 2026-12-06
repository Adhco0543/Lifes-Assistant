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
