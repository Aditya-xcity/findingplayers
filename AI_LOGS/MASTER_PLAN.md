# MASTER PLAN — TeamForge → findingplayers (Supabase)

Lead: integrates, owns git. Agents never run `git add/commit/push/checkout/stash/reset`.

## Situation
- Destination `Aditya-xcity/findingplayers` now holds the TeamForge tree (base: Aashish123-afk/TeamForge `5e8578a`)
  plus the prepared Supabase integration (zip bundle tip `72a653e`, 144 files). Upstream has no newer commits.
- The integration is ALREADY built and passed 13/13 unit tests + build at baseline. **Do not rebuild it.**
  Agents verify, find compatibility/security/regression defects, and fix only inside files they own.
- Cloud project `vliejjoyjoqnvqobgnch` already exists (20 tables, auth, RLS, storage). **Never run
  `supabase/setup.sql` or any DDL/DML against it. Never reset it.** Live access = read-only GET with the
  publishable key (in `frontend/.env.local`, gitignored). Do not print, log, or copy keys into tracked files.
- No service-role/secret/DB-password exists in this repo and none may be added.

## Shared contracts (all agents)
- Frontend contract: `frontend/src/api/client.js` is the single entry the UI calls; it routes to
  `supabaseProfile.js` / `supabaseTeams.js` / `supabaseCollab.js`. Return shapes must stay identical to the
  original Flask API (`AI_LOGS/API_CONTRACTS.md`). Do not change exported function names/signatures.
- DB contract: `supabase/migrations/*.sql` + `DATABASE_SCHEMA.md`. Naming: snake_case tables/columns, UUID ids.
- Authorization is enforced by RLS/RPC in the DB; client checks are UX only.

## Ownership (exclusive write access; everything else is read-only for that agent)
| Agent | Scope | Owns (write) |
|---|---|---|
| 1 DB/schema | live-schema compatibility | `supabase/**` (except `supabase/tests/**`), `DATABASE_SCHEMA.md`, `frontend/src/api/supabase.js` |
| 2 Auth/profiles | register/login/recovery/profile | `src/context/AuthContext.jsx`, `src/pages/{Login,Register,PasswordRecovery,Profile}.jsx`, `src/pages/profile/**`, `src/api/supabaseProfile.js`, `tests/supabaseProfile.test.mjs` |
| 3 Teams/discovery | team create, join, discover | `src/api/supabaseTeams.js`, `src/pages/{Discover,MyTeams}.jsx`, `src/pages/discover/**`, `src/pages/myteams/**`, `tests/supabaseTeams.test.mjs` |
| 4 Tasks/voting/collab | tasks, polls, announcements | `src/api/supabaseCollab.js`, `src/pages/Workspace.jsx`, `src/pages/workspace/**` except `useWorkspaceRealtime.js` |
| 5 Notifications/realtime | bell, realtime subscriptions | `src/components/NotificationBell.jsx`, `src/pages/workspace/useWorkspaceRealtime.js` (reads `supabaseCollab.js`; asks Agent 4 via Interface Requests) |
| 6 Security | authz/RLS/secrets review | READ-ONLY everywhere; may write `SECURITY_POLICIES.md` only. Reports findings; owners fix. |
| 7 Testing/deploy | tests, build, deploy docs | new files under `frontend/tests/` (names not above), `supabase/tests/**`, `frontend/vercel.json`, `DEPLOYMENT_GUIDE.md`, `TEST_REPORT.md`. Does NOT execute live writes. |
| Lead | integration | this file, `src/api/client.js`, `src/App.jsx`, `package*.json`, root docs, all git |

If a fix is needed in a file you don't own: add a row to **Interface Requests** below instead of editing.

## Required report (each agent, <=300 words)
Completed checks, defects found/fixed (file:line), blockers, interface requests, test commands + results.
Each agent appends its status row below (append only its own row).

## Status log (append-only, one row per agent)
| Agent | Status | Notes |
|---|---|---|
| 5 Notifications/realtime | Done | NotificationBell.jsx fixed (resubscribe on open, channel-name reuse, no resync on reconnect, stale list race); useWorkspaceRealtime.js reviewed, no defects. npm test 13/13, build OK. |
| 3 Teams/discovery | Done | Verified all RPC/table/column names vs migrations; fixed malformed-UUID (now 404), invalid deadline (400), missing transfer target (400) in supabaseTeams.js; tests 14/14, build OK |
| 7 Testing/deploy | Done | Baseline test 13/13 + build OK (545.48 kB JS, >500 kB warning, not refactored). local-pg-smoke needs uninstalled @electric-sql/pglite (not run). Added frontend/tests/live-smoke.mjs (read-only default 14/14 pass live; LIVE_WRITE=1 not run). Fixed branch name/bundle size in DEPLOYMENT_GUIDE.md, TEST_REPORT.md; vercel.json OK. |
| 4 Tasks/voting/collab | Done | Verified all RPCs/tables/columns used by supabaseCollab.js exist in migration; shapes match API_CONTRACTS. Fixed: due_date unvalidated (bad date hit DB as raw 22007 error) -> 400 field error. Added tests/supabaseCollab.test.mjs (8 tests). Workspace UI files: no defects. npm test 24/24, build OK. |
| 2 Auth/profiles | Done | supabaseProfile.js: register validates name/email, maps duplicate email (user_already_exists / empty identities) to 409 and weak_password to 400 w/ fields; change-password, forgot-password, photo, project-title validated; AuthContext.logout always clears user (try/finally); Profile.jsx href http(s) allowlist (Security LOW fixed). Session-load race, redirects, update_my_profile/RLS shapes reviewed OK. Tests 24/24 (+2), build OK. |
| 1 DB/schema | Partial | Live: all 18 repo tables exist (anon gets 42501, so RLS/grants closed to anon; OpenAPI root 401 for anon). mark_all_notifications_read exists, anon denied. Other 28 RPCs and all columns NOT verifiable with anon key; run supabase/tests or authed probe. No repo edits. Repo defines 18 tables, user said 20: 2 live-only tables unidentified. |

## Interface Requests
| From | To | Request | State |
|---|---|---|---|
| 6 Security | 7 (frontend/vercel.json) | MEDIUM: no security headers (CSP, frame-ancestors/X-Frame-Options, HSTS, Referrer-Policy, nosniff). supabase-js keeps the session in localStorage, so any XSS = account takeover; CSP is the mitigation (allow only self + the Supabase origin). | Open |
| 6 Security | 1 (supabase/functions/delete-account/index.ts:5-9,32) | MEDIUM/LOW: CORS `*`; password re-check via signInWithPassword gives a stolen-token holder an unthrottled-by-app password oracle (relies on Auth rate limits). Restrict Allow-Origin to the app origin; consider rate limit. Confirm deployed with verify_jwt=true (config.toml:60). | Open |
| 6 Security | Lead / 1 (Supabase dashboard, supabase/config.toml:19-25) | MEDIUM (unverified): config lists localhost only. Production Auth Site URL + redirect allowlist must be exact (no wildcards) or emailRedirectTo/redirectTo (supabaseProfile.js:66,75) can be abused. Cannot check cloud settings. | Open |
| 6 Security | 1 (202612170001_schema.sql:376-384) | LOW: ensure_skills lets any authenticated user insert unlimited skill rows (catalog spam). Add per-call/per-user cap or restrict to existing skills. | Open |
| 6 Security | 2 (Profile.jsx:129,144; discover/ProfileModal.jsx:24) | LOW (defence in depth): user URLs rendered as href. Safe only because DB CHECK enforces ^https?://; add client protocol allowlist in case live table lacks the CHECK. | Open |
| 6 Security | Lead (database/seed.sql:2-6, README.md:56, scripts/make_seed.py:11) | LOW: legacy Flask dir ships 8 demo accounts with a published password (Password123!) and scrypt hashes; scripts/start.ps1 uses empty-password MySQL root (127.0.0.1 only). Remove backend/, database/, scripts/ legacy files or label unusable in production. No real secrets found. | Open |
| 4 Collab | Lead (client.js:17) | LOW: cast_vote on closed poll raises 23514 -> normalizeError maps to 400, contract says 409. Map 23514 to 409 or leave (UI only toasts message). | Open |


## Lead integration steps
1. Merge agent changes (disjoint files) → `npm ci && npm test && npm run build` after each wave.
2. Lead-run live smoke test (single labelled test account) for register/login/profile/team.
3. Cross-agent review (duplicates, imports, security, regressions).
4. Verify backup branch → commit under the user's git identity (no AI trailers) → push `main` (no force).

## Lead integration log
- All 7 agent reports merged (disjoint files). After merge: `npm test` 24/24, `npm run build` OK.
- Lead fixes: `/health` treats 42501 as "up"; vercel.json security headers added (Interface Request #1); legacy demo credentials documented (SECURITY_POLICIES.md).
- Not done / deferred: delete-account CORS + Auth redirect allowlist (cloud-side, owner action); ensure_skills cap (schema change on a live DB, not applied); 23514->409 mapping (cosmetic).
- OPEN: live write test (register/login/profile/team) blocked - Supabase rejects example.com; needs a deliverable test mailbox. Live column/RPC compatibility is therefore UNVERIFIED beyond table existence.

## Follow-up (after user decision: push to feature branch only, main untouched)
- Corrected: repo defines 20 public tables (not 18). All 20 exist live (anon gets 42501); control table returns PGRST205.
- Signup rejection: live Auth has signup enabled and email confirmation REQUIRED (mailer_autoconfirm=false). `example.com` is rejected by Supabase email validation (inference from the error text; not independently confirmed). A real mailbox is needed; the user must click the confirmation link before sign-in works.
- Column/RPC-argument/RLS/policy match is still UNVERIFIED live. Run `supabase/tests/live-schema-check.sql` (generated by `gen-live-schema-check.mjs`, read-only) in the Supabase SQL editor: zero rows = match.
