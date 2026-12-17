# TeamForge Supabase integration — test report

Date: 17 December 2026. Base commit: `5e8578af1455a19bf404b606ca5dbbfbd7b17a82`. Branch: `migrate/teamforge-supabase`.

## Executed checks

| Check | Result | Scope |
|---|---|---|
| Vite production build | PASS | 1688 transformed modules; minified JS 545.48 kB / gzip 154.00 kB (re-run 2026-12-17). Nonfatal >500 kB chunk warning. |
| `npm test` in frontend | PASS (13/13) | 7 mocked team/discovery contracts and ranking tests, 6 mocked auth/profile tests. These use injected deterministic clients, not live Supabase. |
| Collaboration adapter mock smoke | PASS | Transient mock of workspace tasks/dashboard/polls/notifications, aggregation, UUIDs, RPC payloads and denied membership. |
| PostgreSQL migration 001 and 002 | PASS | Executed on PGlite 0.6.3 (PostgreSQL 19 WASM) with stub Supabase Auth/Storage schemas, roles and claims. |
| Consolidated SQL Editor setup | PASS | Repeated all SQL smoke checks using the consolidated setup in a clean database. |
| RLS authorization smoke | PASS | Authenticated and anonymous roles, protected data access and direct-write rejection; rollback fixtures. |
| Multi-user RPC integration | PASS | Profile trigger, atomic profile edits, skills/interests, preferences, urgent matching, CGPA, requests, capacity/slots, tasks, poll limits, ownership transfer, invite access, notifications, announcements and storage ownership. |
| Development seed script syntax and refusal guards | PASS | Confirm flag, production env, absent credentials, wrong target origin. No hosted data written. |
| Git remote main verification | PASS | Remote main remained at base commit; no force push or merge. |
| Remote feature branch creation | BLOCKED | GitHub integration reported push=true but create-reference request returned 403 Resource not accessible by integration. Local commits delivered as a Git bundle. |

The SQL harness executes real PostgreSQL logic but **does not** emulate hosted GoTrue, PostgREST, email, Realtime, Edge Functions or Storage HTTP. No hosted credentials or development project were provided. It does not prove concurrency under real network workloads, browser sign-up/login, or actual provider behavior.

## Reproduce local tests

From the repo root:

```bash
cd frontend
npm ci
npm test
npm run build
node --check scripts/seed-dev.mjs
cd ..
```

For SQL tests against local WASM PostgreSQL, install `@electric-sql/pglite@0.6.3` into a temporary directory. Set `PGLITE_MODULE` to that package's absolute `dist/index.js` path, then run:

```bash
node supabase/tests/local-pg-smoke.mjs
# or set TEAMFORGE_CONSOLIDATED=1 to test supabase/setup.sql instead
```

A real Supabase dev project can also run `supabase/tests/rls_smoke.sql` in its SQL Editor; it uses transaction-scoped synthetic auth fixtures and rolls back.

## Still required before deployment

- Apply SQL once on an authorized isolated development project and supply public URL/key.
- Test real email registration, login, confirmation/reset links, session persistence and logout.
- Exercise real PostgREST APIs using separate ordinary authenticated accounts, including concurrent capacity/vote tests.
- Validate real profile image uploads/signing and Realtime events, including reconnects and permission changes.
- Deploy and test the Edge Function with disposable accounts; Deno deployment was not performed.
- Verify Vercel preview, SPA links, environment variables, auth callbacks and responsive browser behavior.
- Run the fictional seed only in a disposable project; no real users or existing MySQL data were imported.
- Review large-candidate discovery performance: currently batched client-side scoring with a 5,000-candidate cap. The matching algorithm uses self-reported academic/skill details, not independently verified statistics.
- Existing MySQL backend/history retained; production data migration is a separate task. Profile email is always private.

No live test was marked passed. Do not promote the branch to production until these hosted checks pass.

## Re-verification 2026-12-17 (migrate/teamforge-supabase)

- `npm test`: 13/13 pass. `npm run build`: pass (545.48 kB JS, >500 kB warning; code-splitting not done).
- `supabase/tests/local-pg-smoke.mjs`: NOT re-run; needs `@electric-sql/pglite` which is not installed in the repo.
- `frontend/tests/live-smoke.mjs` read-only mode against the hosted project: 14/14 pass (auth health 200; anon denied on all probed tables; anon `create_team` rejected with 42501). Write mode not executed.
