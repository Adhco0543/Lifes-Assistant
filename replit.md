# Life's Assistant

Existing personal/business assistant for chat, planning, tasks, quotes, notes, people, projects, email drafts, memory and Life Radar. This is a preservation migration, not a replacement app.

## Standing safety and migration rules

- The owner approved replacing Firebase/Vercel/direct OpenAI dependencies with Replit-managed Clerk, PostgreSQL and Replit AI Integrations.
- Do not touch, read or delete anything in the old Firebase project. Existing Firebase accounts/history were **not imported**; old cloud data remains untouched.
- Preserve screens, original scoped styling, public method/data shapes, approval-first external actions, Action Ledger receipts and honest loading/error states.
- Do not publish without separate approval. Migration work belongs on `replit-main`, never `main`; never force-push.
- Never present an unconfigured integration as connected. Never use workspace-owner GitHub access as an end user's integration.

## Run and verify

- Managed workflows: `artifacts/lifes-assistant: web` and `artifacts/api-server: API Server`. They supply ports/base paths; do not create duplicate servers.
- `pnpm run typecheck` — all packages.
- `pnpm lint` — ESLint error gate; warning-level findings remain.
- `pnpm test` — **83 backend/contract tests + 15 frontend tests**. Database contract tests use reserved fictional `test_db_` owners and clean up only their own rows. They skip without a development database or in a production/published process.
- `PORT=24387 BASE_PATH=/ pnpm --filter @workspace/lifes-assistant run build` — frontend production build.
- `NODE_ENV=production pnpm --filter @workspace/api-server run build` — API production build.
- `pnpm test:app` — workspace-only Playwright smoke. Uses fictional accounts **and real Replit AI calls**, which consume AI usage. Exercises onboarding, chat, tool task creation, Tasks, Ledger, reload and two-tab sign-out.
- `pnpm --filter @workspace/api-spec run codegen` — regenerate OpenAPI client/Zod output.
- `pnpm --filter @workspace/db run push` — development schema only; never point this at production without separate approval.
- Read [docs/RELEASE_CANDIDATE.md](docs/RELEASE_CANDIDATE.md) for actual results, limitations and optional setup.

## Stack and boundaries

- pnpm workspaces, Node.js 24, TypeScript, Vite/React/wouter, original CSS and scoped styled-jsx.
- Express serves the preserved native Request/Response API handlers.
- Replit-managed Clerk provides app-owned sign-in, not Replit SSO. Browser API authentication uses cookies; verified server sessions determine ownership.
- PostgreSQL/Drizzle: one `user_documents` table, bound owner + collection + document key, JSONB data, optimistic versions, size limits and collection/order/kind indexes.
- Server `DocumentStore` keeps the imported Firestore-shaped method contract without contacting Firestore.
- Browser `src/lib/backend.ts` preserves existing component methods. Its historical `firebaseBackend` export is only a compatibility identifier, not a Firebase client.
- Subscriptions use fetch, local-write/workspace events, focus and visible-tab polling around every 20 seconds. Stale/account-switched responses are ignored; failed reads throw.
- Save-message and Radar-to-task operations use PostgreSQL transactions. Chat claims and deterministic tool receipts prevent duplicate retry actions.
- Replit AI Integrations use `gpt-6.2-astra`, fallback `gpt-5.4-mini`, and `gpt-4o-mini-transcribe`; model overrides are optional. No separate OpenAI account/key is needed.

## Entry points and test isolation

- `/demo` is fictional, public and isolated. It makes no API calls and sends nothing.
- `/`, `/sign-in`, `/sign-up`, `/dashboard`, `/onboarding`, `/test` and the error/not-found screens remain.
- In development, **Open isolated test workspace** creates a signed, HTTP-only session for a reserved `test_` identity, never a Clerk account. Do not enter private information.
- The API dev command explicitly enables `ENABLE_DEV_TEST_AUTH=true`. Test authentication additionally requires `NODE_ENV=development` and refuses a process with `REPLIT_DEPLOYMENT` set. The frontend entry is absent from production assets.
- `REPLIT_ENVIRONMENT=production` is not a published-app detector; it can appear in the workspace. Use `REPLIT_DEPLOYMENT` and explicit runtime guards.
- Every data/AI route requires a verified session, except the explicitly enabled fictional dev sign-in. Health, Clerk's auth proxy and nonce-checked OAuth callbacks are public. Cron uses its separate `CRON_SECRET` machine authorization, never a client-supplied owner.

## Configuration

Replit provisions `DATABASE_URL`, `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `VITE_CLERK_PUBLISHABLE_KEY`, `AI_INTEGRATIONS_OPENAI_BASE_URL` and `AI_INTEGRATIONS_OPENAI_API_KEY`. Keep `VITE_CLERK_PROXY_URL` empty in development; publishing supplies its managed value.

Optional only:

- Models: `OPENAI_MODEL`, `OPENAI_FALLBACK_MODEL`, `TRANSCRIPTION_MODEL`.
- Google connection: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
- GitHub connection: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`.
- OAuth state/token protection: `INTEGRATION_STATE_SECRET`, `INTEGRATION_TOKEN_SECRET`.
- Email: `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_DOMAIN_VERIFIED`, `RESEND_DOMAIN_ID`.
- Scheduled endpoint: `CRON_SECRET`; stable callback origin override: `NEXT_PUBLIC_APP_URL`.

Configure social sign-in in Replit's Auth pane. Google and email/password widgets render in this development setup; Apple is not currently enabled/displayed. No real account signup, password reset or social authorization was submitted.

Radar runs on app open at most once per user's local day; the authenticated cron and 07:00 UTC in-process schedule remain. Do not assume timers survive autoscaling. No Google service account is needed, and sweeps never send external actions.

## Files and operational notes

- `artifacts/lifes-assistant/src`: preserved UI and browser libraries.
- `artifacts/api-server/src/imported`: preserved API/tool/autonomy logic and original tests.
- `artifacts/api-server/src/lib`: verified-session binding, PostgreSQL store, AI and audio transport.
- `lib/db/src/schema`: PostgreSQL schema; `lib/api-spec`: API contract.
- `.migration-backup`: unused original archive, excluded from publishing; retain its historical security findings in the release document.
- `generated-artifacts/`: ignored screenshots/logs/audio fixtures, not source or deployable user storage.
- Zod is an explicit API runtime dependency and externalized from esbuild to preserve its module initialization.
- After React dependency changes, compare installed versions before clearing only the affected Vite optimizer cache if an old optimized React copy remains.
