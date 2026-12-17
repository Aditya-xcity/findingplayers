# Test Report

All results below were produced by commands actually run in this session (Windows 10, Python 3.14, Node 26, MySQL 8.0.46, Microsoft Edge via Playwright).
Where something was NOT verified it says so.

## 1. Automated backend tests (isolated database)
`cd backend && python -m unittest discover -s tests -t .` -> **Ran 116 tests, OK** (about 15 s).

| File | Tests | Covers |
|---|---|---|
| test_auth.py | 14 | register/login validation, identical error for unknown email vs wrong password, rate limit (429), logout revocation, change-password, delete account (owner 409), hash-not-plaintext, SQL-injection-style input |
| test_discover.py | 42 | search/filters/sort, LIKE-wildcard escaping, privacy, exact match scores, deterministic ranking + limit-after-scoring regression, apply/invite/emergency rules and notifications |
| test_teams.py | 26 | CRUD, permission matrix, accept/reject/withdraw/invitations, **concurrent accept on a team with one free slot: exactly one succeeds**, cascade delete |
| test_collaboration.py | 22 | task lifecycle, permissions on 14 endpoints, dashboard maths, polls (revote keeps one row), announcements, activity, summary |
| test_profile.py | 9 | profile round trip, privacy effects, notification preferences honoured by `notify()`, notification isolation between users, skills autocomplete |
| test_foundation.py | 3 | health, error envelope, fixtures |

**Isolation:** `tests/helpers.py` creates a throw-away database `teamforge_test_<pid>` from `schema.sql` (CREATE TABLE statements only, so the DROP/CREATE/USE lines can never touch the dev database), runs against an empty DB, and drops it at process exit. Verified after a full run: no `teamforge_test_*` databases remain and the dev DB contains 0 `@example.test` accounts.

## 2. Frontend production build
`cd frontend && npm run build` -> built successfully (vite 6, ~1640 modules, ~4 s).

## 3. Live API workflow over real HTTP (`backend/tests/e2e_workflow.py`)
Run against a second backend process (port 5001) on a throw-away database `teamforge_e2e` (dropped afterwards). **35/35 checks passed** including the 18-step workflow:
register two users, login, create team, publish requirement, discover (match score > 0), apply (+duplicate 409), leader notified (+unread count), non-manager accept -> 403, accept, membership + requirement slot closed + applicant notified, create/assign task, assignee progress -> done (`completed_at`), dashboard 100%, poll create + both vote + results 2 votes/100%, invalid option 400, emergency request published and listed, profile edits.
Negative cases: 401 without token, 400 field errors on invalid registration/team, 401 wrong password, 403 member deleting team, 404 unknown team, 400 assigning to non-member, 401 after logout (token revoked).
**Step 18 (restart):** the backend process was killed (PID 11904) and started again (PID 8044); `verify` mode then passed 5/5 (login, team+members, task done, poll votes, activity history all persisted in MySQL).

## 4. Browser E2E with two separate users (`backend/tests/e2e_browser.py`)
Edge (Chromium) headless, two isolated browser contexts (Alice, Bob), real frontend (Vite dev server on 5174) -> real backend/DB. **17/17 steps passed, 0 console/page errors** (final run):
protected route redirects to /login; two registrations; exactly four primary tabs in the right order; create team; publish requirement; Bob discovers via search; Bob applies; card flips to Pending from server state; Alice's bell badge; notification names the applicant; Alice accepts; Bob sees the team in My Teams; Alice creates + assigns task; Bob updates status (persists on reload); poll created and both vote -> "2 votes"; emergency request published; profile edit persists after reload; logout + protected redirect.
Also visually reviewed (screenshots) Discover, Workspace overview, Profile with the seeded account `aditya@example.com`.

## 5. Bugs found by testing and fixed
| # | Found by | Bug | Fix |
|---|---|---|---|
| 1 | full suite | `test_recommendations` flaked: shared dev DB accumulated test users | isolated per-process test DB (above) |
| 2 | root-cause of #1 | Discover applied `LIMIT 300` ordered by name **before** scoring, so best matches could be cut off | score everyone (cap 5000), deterministic sort `(-score, name, id)`, then limit; regression test added |
| 3 | integration review | `open_roles` computed two ways (count vs sum of slots) in Teams vs Discover | Teams now uses the contract (sum of open slots) |
| 4 | integration review | joining via one path left the user's other pending application/invitation dangling | closed in the same transaction |
| 5 | browser E2E | Workspace showed "Join or create a team" to a team owner (`scope=joined` excludes owned teams) | `scope=all` |
| 6 | code review | Discover invite/urgent picker used `scope=created`, hiding teams where the user is admin | `scope=all` (filtered by role) |
| 7 | browser E2E | brand/avatar links rendered with default underline | shell.css |
| 8 | code review | account deletion bypassed the central API client with raw `fetch` | `api.del(path, body)` |
| 9 | browser E2E | favicon 404 console error | inline empty icon |
| 10 | my own harness | first version of the test-DB harness misfired when imported twice / swallowed SQL after inline comments, and (while debugging) the dev DB was reset to empty | harness rewritten (idempotent, CREATE TABLE only); dev DB reloaded from schema+seed; no user data was lost (dev DB only held seed + test users) |

## 6. NOT verified (be aware)
- `scripts/setup.ps1`, `scripts/start.ps1`, `start.bat`: syntax-checked (0 PowerShell parse errors) but **never executed**; the dev servers were started manually with the equivalent commands.
- MySQL service on port 3306 with a real root password: all testing used a private `mysqld` on port 3307 with an empty root password.
- Browsers other than Edge/Chromium; mobile/responsive layouts (desktop 1440x900 only); keyboard/screen-reader accessibility; load/performance; behaviour behind a reverse proxy.
- Backend-failure UI: the 503/`database_unavailable` and network-error paths exist in code (`client.js`, error handlers) but the UI banner for a stopped backend was not exercised in the browser.
