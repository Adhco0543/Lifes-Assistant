# Life's Assistant

Personal and business assistant for conversations, planning, tasks, quotes, notes, email drafts, and Life Radar.

## Run & Operate

- Start the managed `artifacts/lifes-assistant: web` and `artifacts/api-server: API Server` workflows. They supply service ports and base paths.
- `pnpm test` — 68 backend unit/contract tests plus 15 frontend reliability tests.
- `pnpm lint` — ESLint error gate; known warnings and verification limits are recorded in `docs/RELEASE_CANDIDATE.md`.
- `pnpm test:app` — running-app API and Playwright smoke checks through the shared proxy. Requires Chromium; `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` overrides its location.
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- The imported app still uses Firebase Auth and Firestore, not the scaffold PostgreSQL database. Do not migrate its data provider without approval.
- Review the current release candidate, actual test results, security findings, and missing configuration in [docs/RELEASE_CANDIDATE.md](docs/RELEASE_CANDIDATE.md). `/demo` is fictional and isolated; it is not a live integration test.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- App data/auth: original Firebase project; unused PostgreSQL/Drizzle scaffold remains available
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Frontend: Vite + React + wouter, original CSS and standalone styled-jsx
- API build: esbuild (ESM bundle)

## Where things live

- `artifacts/lifes-assistant/src`: original UI, pages and browser libraries.
- `artifacts/api-server/src/imported`: original API handlers, supporting libraries and tests; handlers use native Web Requests/Responses served by Express.
- `artifacts/api-server/src/routes/imported.ts`: Express transport preserving JSON, multipart audio, headers and OAuth cookies.
- `.migration-backup`: original source retained for reference, excluded from publishing.

## Architecture decisions

- This is a preservation port, not a redesign. Keep existing markup, theme, scoped CSS, Firebase identity, and data contracts.
- The Vercel OIDC/AI Gateway fallback was removed. Direct OpenAI and its model fallback remain.

## Product

- `/`: private assistant sign-in and workspace; `/demo`: original interactive public demo.
- `/dashboard`, `/onboarding`, `/test` and the original not-found/error screens are retained.

## User preferences

Only the existing app was in scope for the import migration.

## Gotchas

- Credentials were not imported. Frontend needs `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` from the original Firebase project.
- Backend needs the original `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID` and related Firebase settings. See `artifacts/api-server/.env.example` for all server configuration names.
- Authorize the actual Replit preview/published domains in Firebase Auth. Keep frontend/backend Firebase project values consistent.
- Optional features require their original OpenAI, Google OAuth, GitHub OAuth, Resend, token encryption and state signing credentials. Do not paste secret values into source files.
- OAuth derives callback origins from requests unless `NEXT_PUBLIC_APP_URL` is set. Register the actual callback URLs with the providers.
- The daily Life Radar sweep remains at 07:00 UTC while the API server is running. Reliable unattended scheduling needs an always-on server or an external authenticated scheduler calling `/api/cron/life-radar` with `CRON_SECRET`; do not assume autoscaling keeps timers alive.
- Live sign-in and signed-in UI could not be verified without Firebase credentials. Public screens, demo interactions and API auth rejection were verified.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
