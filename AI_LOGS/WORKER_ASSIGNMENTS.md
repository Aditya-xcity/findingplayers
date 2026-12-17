# Worker Assignments and File Ownership

Rule: a worker may only create/edit files it owns. Anything in "Lead-owned" is read-only for workers; ask the lead.
Backend route modules are auto-registered (`app/routes/*.py` exporting `bp`), so no shared file needs editing.
Concurrency is capped at 3 workers at a time (RAM). Workers run against the shared dev MySQL (port 3307); each must
create their OWN test users via the API (unique emails) and must NOT re-run schema.sql/seed.sql.

| # | Worker | Wave | Owns (backend) | Owns (frontend) |
|---|---|---|---|---|
| 1 | Repository Architect (lead) | 0 | `backend/app/{__init__,config,db,utils}.py`, `backend/app.py`, `database/*`, `scripts/*`, `AI_LOGS/*`, root README, `.gitignore`, `legacy/` | `frontend/src/{App.jsx,main.jsx,shell.css,api/,components/common.jsx,context/ToastContext.jsx}`, `App.css` (read-only) |
| 2 | Authentication & Security | 1 | `routes/auth.py`, `tests/test_auth.py`, security review of config | `context/AuthContext.jsx`, `pages/Login.jsx`, `pages/Register.jsx`, `pages/Auth.css` |
| 3 | Discovery & Matching | 1 | `routes/discover.py`, `tests/test_discover.py` | `pages/Discover.jsx` + `pages/discover/*`, `pages/Discover.css` |
| 4 | Team Management | 1 | `routes/teams.py`, `routes/requests.py`, `tests/test_teams.py` | `pages/MyTeams.jsx` + `pages/myteams/*`, `pages/MyTeams.css` |
| 5 | Collaboration | 2 | `routes/collaboration.py`, `tests/test_collaboration.py` | `pages/Workspace.jsx` + `pages/workspace/*`, `pages/Workspace.css` |
| 6 | Profile & Notifications | 2 | `routes/profile.py`, `routes/notifications.py`, `tests/test_profile.py` | `pages/Profile.jsx` + `pages/profile/*`, `pages/Profile.css`, `components/NotificationBell.jsx` |
| 7 | Frontend Integration & UI | 3 | - | cross-cutting polish only: loading/empty/error states review, responsive fixes in page CSS, removal of leftover dummy UI |
| 8 | QA & Testing | 3 | `backend/tests/e2e_workflow.py`, `AI_LOGS/TEST_REPORT.md`, `AI_LOGS/KNOWN_ISSUES.md` | browser-level verification (read-only otherwise) |

Waves: 0 = lead foundation (done before launch). 1 = Auth, Discover, Teams in parallel. 2 = Collaboration, Profile/Notifications
(Workspace needs teams from wave 1). 3 = integration review then QA.

Each worker's final report must list: features completed, files modified, dependencies on other workers, tests run (real results),
unresolved issues. The lead reviews every diff before merging into `feature/fullstack-integration`.
