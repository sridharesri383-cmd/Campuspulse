# CampusPulse Deployment Guide

## Status

Deployment is **not started**. The user-provided GitHub repository exists at
`https://github.com/sridharesri383-cmd/Campuspulse`, but public metadata reports that it is currently
public. Its `main` branch contains an initial README commit. The local `origin` points to that URL,
but no project commit has been created or pushed. `gh auth status` reports that GitHub CLI is not
authenticated. No Vercel project, backend service, or hosted database has been created; no deployment
URLs are available yet.

Do not deploy real student data with the current runtime store. The app persists users, audit
records, movement, and other operational data in a local JSON file. `db/schema.sql` is a PostgreSQL
target schema only; the application has no PostgreSQL adapter or migration runner. Ephemeral
frontend/serverless storage is not a safe replacement.

## Detected stack

- Frontend: React 19 + TypeScript SPA, built with esbuild and Tailwind CSS 4.
- Backend: plain Node.js HTTP server in TypeScript (`server/main.ts`, `server/app.ts`).
- API: same-origin REST endpoints under `/api/`.
- Live updates: `ws` WebSocket endpoint at `/ws`.
- Runtime storage: local JSON file and local upload directory.
- Database schema: PostgreSQL SQL target in `db/schema.sql`, not connected at runtime.
- Redis: not used.
- Frameworks not in use: Next.js, NestJS, Vite, and Express.
- Node.js requirement: 22 or newer.

## Local checks

The following checks passed in this workspace before deployment preparation:

- `npm run typecheck`
- `npm test` (46/46)
- `npm run build` (outputs `web/dist`)
- `npm ls --depth=0` (all declared dependencies are installed)
- `npm install` completed; `npm audit` reports zero vulnerabilities after updating Zod.

The production server serves both the built frontend and API from one Node process. Frontend API
and WebSocket URLs are currently same-origin; no separate Vercel frontend/backend URL configuration
or CORS allowlist exists.

## Secret and data handling

- `.gitignore` excludes environment files, private-key formats, runtime data, databases, uploads,
  logs, and generated build output.
- `.env.example` contains placeholders only. The runtime does not load `.env` files automatically;
  configure environment variables in the process or hosting provider.
- Source/manifests/docs were scanned for private-key blocks and common token patterns. No private
  key or recognizable access-token pattern was found. The documented `campus-demo-2026` value is a
  public demo-only password, not a production credential; demo accounts and data must not be copied
  into production.
- The `data/` directory contains local JSON data and must remain untracked.
- The supplied GitHub repository is currently public. Change it to **private** before any project
  push. Verify the staged file list and scan it again before committing or pushing.

## Environment variable checklist

| Variable | Purpose | Status |
|---|---|---|
| `JWT_SECRET` | Required in non-demo mode; at least 32 characters | Placeholder in `.env.example`; not provisioned |
| `ADMIN_ID`, `ADMIN_PASSWORD` | Create the first admin in a new production data store | Placeholders only |
| `HOST`, `PORT` | Bind the Node HTTP service | Defaults documented |
| `DATA_FILE`, `UPLOAD_DIR` | Runtime JSON store and local uploads | Not suitable for production hosting |
| `CAMPUS_TZ` | Campus timezone | Defaults to `Asia/Kolkata` |
| `DEMO_MODE`, `DEMO_DATA_FILE` | Isolated local demo mode and demo file path | Demo mode must remain off in production |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional browser push | Not configured |
| `RESEND_API_KEY`, `LOCATION_ALERT_FROM_EMAIL` | Guardian location-alert email via Resend | Optional; configure both |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | Guardian location-alert SMS via Twilio | Optional; configure all three |
| `DATABASE_URL` | Intended PostgreSQL connection | Unsupported by current runtime |
| `REDIS_URL` | Redis connection | Not used |
| Frontend API/socket URLs | Separate frontend deployment endpoints | Not implemented; frontend currently uses same origin |

Never put `JWT_SECRET`, `ADMIN_PASSWORD`, `DATABASE_URL`, or any private VAPID key in browser
bundles or `NEXT_PUBLIC_*`/`VITE_*` variables.

Guardian location escalation requires a verified invite-code-linked guardian and a complete Resend
or Twilio configuration. Provider acceptance is recorded as **Sent**; no configured provider is
recorded as **Not sent**, never as successful delivery. Delivery-receipt webhooks are not integrated,
so **Delivered** is not currently produced. Administrators control escalation timers,
reminders and the short location-retention period in the Location page. Test provider credentials
and message routing before any use with real student contact details.

## Hosting assessment

- Vercel can host static frontend files, but the current build has no Vercel routing configuration
  and the app expects the API and WebSocket on the same origin. A separate frontend deployment
  requires explicit API/socket URL support, backend CORS/origin policy, and a WebSocket-capable
  backend host.
- The backend is a persistent Node HTTP + WebSocket service and should run on a Node service host,
  not as a static frontend. No provider has been selected or authenticated.
- There is no health-check endpoint yet.
- PostgreSQL must be connected through a tested adapter and migrations before handling production
  student records. The SQL schema alone does not provide runtime persistence or concurrency safety.
- Do not configure production to run `npm run demo`, set `DEMO_MODE=1`, use the demo data file, or
  enable demo reset routes.

## Deployment progress

| Phase | Status |
|---|---|
| Project/framework inspection | Complete |
| Local secret/data safeguards | Prepared; staged file list reviewed; local data/build outputs excluded |
| Local build/tests/typecheck | Passed (46/46 tests) |
| Git initialization | Local repository initialized on `main`; files staged and whitespace checked |
| GitHub repository privacy | Blocked: the supplied repository is public; make it private before pushing |
| GitHub authentication/push | Blocked: GitHub CLI is not authenticated; no project commit or push |
| GitHub push | Not started |
| Vercel connection/deployment | Not started; requires GitHub/Vercel authorization and frontend/backend URL design |
| Persistent backend hosting | Not started; requires provider credentials and production storage |
| PostgreSQL/Redis | PostgreSQL runtime adapter is missing; Redis is not used |
| Live production test | Not possible until the above services are deployed |

## Before continuing

1. Authenticate GitHub CLI with `gh auth login`, then verify using `gh auth status`.
2. Authenticate with Vercel and select the intended Vercel account/team.
3. Choose and authorize a persistent Node backend host and PostgreSQL provider.
4. Approve implementation of the PostgreSQL runtime adapter, migrations, health check, frontend API
   and WebSocket URL configuration, and CORS allowlist.
5. Decide whether CampusPulse needs a separate private/staging demo deployment. Production must not
   auto-seed demo accounts; the current local demo mode binds to loopback and is not public-demo
   hosting.
6. Only after the database and auth design is ready: make the supplied repository private, authenticate
   GitHub CLI, review staged files, preserve the existing `main` history, commit with a configured
   author identity, push `main`, and then import the repository into Vercel. Do not force-push.

No live URLs, repository identifiers, or provider configuration should be recorded here until they
have actually been created and verified.
