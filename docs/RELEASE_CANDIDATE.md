# Life's Assistant — review candidate

Verified locally on 2026-11-28. This is an improvement of the imported application, not a replacement application or a production release.

## Review safely

Start the existing managed web and API workflows, then open Preview:

- `/demo`: public, isolated, fictional sample workspace. Draft edits, copy, mark-done, undo and mode examples do not access Firebase or send anything. These interactions are not evidence that a live integration works.
- `/`: original Firebase sign-in/signup/reset flow. Missing configuration is shown explicitly, with a link to the demo. No authentication bypass was added.
- `/dashboard` and `/onboarding`: retained protected entry points.

Do not point automated checks at production Firebase. No production deployment, external email, live-data mutation, provider connection, or paid-service commitment was performed for this work.

## What changed

- Incorporated the behavior inspected in GitHub draft PR 23: home Radar has distinct loading, ready and error states; counts use a dash until known; an older successful or failed refresh cannot overwrite a newer response.
- Applied honest loading/error/retry states to the attention center and compact Radar. A failed read is not presented as an empty list. Background scan failure is reported rather than leaving the scan button spinning.
- Radar retains the existing evidence/source context, snooze, resolution, archive/restore and tool handoffs. “Make task” now uses a deterministic task ID and an atomic Firestore transaction for the task, audit event and loop resolution, avoiding duplicate tasks on retries.
- Firebase auth-state observation handles cross-tab sign-out and account changes. Profile results from a previous owner are ignored and user-scoped view state is remounted on identity changes. User-data access no longer falls back to a shared `local-user` identity.
- Browser handoff drafts for quotes, tasks and email are now owner-scoped. Unidentified, unscoped legacy browser handoffs are retained but are not automatically assigned to the next person signing in. Existing cloud drafts and saved records are unchanged.
- Fast-capture handoffs have an in-memory, owner-scoped fallback when browser storage is blocked. Existing voice capture still requires explicit permission, an editable transcript review and “Use this text.” Copying a transcript handles clipboard failure without claiming success.
- Daily Focus Brief can produce a useful, read-only summary from actual saved records and Radar evidence without AI. AI refinement remains an explicit optional request; it does not represent local fallback text as a working AI service.
- Memory controls can pause saved memory for new chats without deleting it. Forgetting requires confirmation, failed reads are not called empty, and a failed audit-event write does not make a successfully saved memory appear unsaved.
- External tool actions always wait for approval, including when older saved autonomy settings say auto-send or trust a recipient. Existing preferences are retained, with the protection explained in the settings UI.
- Email sends receive a verified-owner/content-scoped provider idempotency key. Identical approved content is deduplicated by Resend for its 24-hour retention window, including after reload/retry. **This also suppresses an intentional identical re-send within that window.** Delivery success is distinguished from a subsequent workspace-history failure. Email readiness checks now authenticate correctly.
- Improved the original dark shell and sign-in contrast, visible keyboard focus, touch targets, narrow-screen layout, password visibility, reduced motion, mobile drawer keyboard containment/Escape/focus restoration, and hidden-drawer focus behavior.
- Corrected scoped styling on public demo links. Quotes, projects, notes, tasks, people, search, email drafts, existing integrations and the Action Ledger remain in the existing application. No data or Git history was deleted.
- Repaired full-workspace type checking for the imported native Web API handlers, added a lint gate and frontend regression tests, and updated Firebase dependencies. Targeted compatible dependency overrides address the active gRPC and selector-parser advisories.

## Actual verification results

| Check | Result |
| --- | --- |
| Baseline original backend tests | 67 passed before changes |
| Baseline full typecheck | Failed in imported backend typing; repaired |
| `pnpm run build` | Passed: full workspace typecheck, frontend production build, API production build and sandbox build |
| `pnpm test` | Passed: **68 backend + 15 frontend = 83 tests**, zero failures |
| `pnpm lint` | Passed error gate: **0 errors, 38 warnings** |
| `pnpm test:app` | Passed against the running proxied preview |
| `git diff --check` | Passed |
| Desktop review | Public demo at 1365 × 960 and smoke flow at 1280 × 900; inspected |
| Mobile review | Public demo at 390 × 844 and sign-in at 390 × 844; inspected; no horizontal overflow in demo smoke test |
| Browser runtime | No uncaught page errors in smoke checks; expected missing-Firebase warning at sign-in |

Backend tests include approval-first enforcement even with legacy auto-send, owner-scoped email retry keys, malformed-send rejection, tool contracts, scheduling idempotence, OAuth/revocation behavior and existing parsing contracts. Provider calls in automated tests are mocked; no email is sent.

Frontend tests cover home loading/failure/all-clear transitions, stale success and failure races, Radar retry, workspace-only focus briefs, snoozed/resolved exclusion, memory failure and pause, explicit transcript editing, owner-scoped handoffs, all three mode configurations, and fast capture with blocked storage.

Running-app smoke checks cover API authentication failures, safe callback origins, health, fictional demo draft editing/cancel, completion/undo, everyday/business demo switching, mobile overflow, 404 and the `/test` sign-in redirect. These are **not** credentialed end-to-end tests of private user records.

Reproducible checks:

```sh
pnpm lint
pnpm test
pnpm run typecheck
PORT=24387 BASE_PATH=/ pnpm run build
pnpm test:app
```

The build environment above matches the current managed frontend artifact. Use managed workflows for normal preview startup; do not create duplicate servers. Browser smoke needs installed Chromium or `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.

Local evidence is retained under the ignored `generated-artifacts/` directory: release build/test/browser logs, `rc-lint.json`, desktop/mobile demo screenshots and the mobile sign-in screenshot. Generated evidence is excluded from Git and publishing.

## Security review and limits

- Active `pnpm-lock.yaml`: the dependency scanner reported **zero remaining findings** after the direct dependency updates and compatible transitive overrides. This is a scanner result, not a security certification.
- The preserved, unused `.migration-backup` dependency archive still produces **4 critical, 39 high, 35 moderate and 4 low** findings. It is excluded from deployment and not imported by the running app. It was not deleted or rewritten to hide findings.
- Static analysis still reports two medium items: an inherited Google-key-like string in the archived setup script, and cookie forwarding in the native-handler adapter. The archived value was not restored, printed, or used. Review/restrict/rotate it with the project owner as appropriate before reusing any archived setup.
- The adapter cookie warning was reviewed: forwarding is now allowlisted to the two OAuth nonce cookie names. Those handlers generate random nonces; Firebase bearer tokens, not these nonce cookies, authenticate the API. The scanner warning remains and should stay visible for review.
- Privacy scan reported no findings.
- Firebase request identity comes from verified Firebase lookup, not a client-provided UID. Firestore paths remain owner-scoped. A proposed owner-only `firestore.rules` and `firebase.json` are included for review, but **no rules were deployed** and the actual project's deployed rules were not inspected or emulator-tested.
- Root lint currently reports inherited unused-variable and React dependency-array warnings. The lint command gates errors and does not claim those 38 warnings are resolved.

## Missing configuration and unverified behavior

The available environment does not contain usable Firebase, AI, email or OAuth credentials. The preview is therefore **reviewable, not certified production-ready**.

1. **Firebase sign-in/data:** restore matching browser `VITE_FIREBASE_*` and server `NEXT_PUBLIC_FIREBASE_*` settings from the existing project's configuration through workspace configuration/secrets. The required browser keys are API key, auth domain, project ID and app ID; storage bucket/messaging sender settings are also listed in `artifacts/lifes-assistant/.env.example`. Never place private credentials in `VITE_` variables. Preserve the existing production identity and data provider; do not migrate it to a new backend.
2. **Credentialed QA must be isolated:** use a designated test Firebase project or emulator with fictional users, not live customer data. Real signup/reset, persistent sessions, cross-tab sign-out, cross-account isolation, onboarding save/resume, CRUD/search across all retained tools and real transaction/rules behavior are not verified here. Private signed-in screens were exercised through mocked component logic, not rendered in an authenticated browser session.
3. **AI/voice:** `OPENAI_API_KEY`, model access and actual transcription/provider behavior remain unverified. Microphone permission, device recording and successful live transcription were not exercised. Typed capture and editable transcript behavior are retained.
4. **Email:** sending requires `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_DOMAIN_VERIFIED=true`, and a verified sending domain. Configure `RESEND_DOMAIN_ID` for the readiness check. Test only to an explicitly approved staging recipient with separate approval. Successful provider delivery, provider-side deduplication and subsequent live ledger persistence were not exercised.
5. **Google/GitHub:** existing routes remain, but OAuth client credentials, correct preview callback origin, provider scopes, `INTEGRATION_STATE_SECRET` and `INTEGRATION_TOKEN_SECRET` must be configured. Authorization, refresh, revocation, reconnect and real account reads remain unverified. Nothing was shown as connected to compensate for absent credentials.
6. **Scheduled Radar:** `CRON_SECRET`, any required service-account configuration and the scheduler require an isolated test. No production schedule or credentials were changed. Radar describes saved workspace evidence, not continuous monitoring of unconnected email/calendar/bank feeds.
7. **Performance:** the main frontend bundle is still approximately 1.27 MB minified / 349 KB gzip. The production build succeeds but warns about chunk size and an ineffective dynamic import. Test on slow mobile networks; deliberate screen-level code splitting is a useful follow-on.
8. **Toolchain warnings:** the inherited TypeScript test loader uses Node's experimental-loader interface; Vite reports native-config-loader compatibility notices. These warnings do not fail the checks.

Before any later production release: complete isolated credentialed QA and deployed-rule review, resolve or explicitly accept the documented security/performance findings, then obtain separate publishing approval. This handoff does not authorize publishing.
