# Changelog (branch `feature/fullstack-integration`)

## 0643a70 - Foundation
- Preserved the C++ backend, old docs and tests under `legacy/`; renamed `Find_My_Team_Connected_Frontend` to `frontend`.
- New MySQL schema (19 tables) reusing users/skills/user_skills/user_projects/applications/team_members; `projects` became `teams`; added requirements, emergency requests, invitations, tasks, polls, announcements, activity log, notifications, notification preferences, token blocklist.
- Flask skeleton: config (fails fast without a strong JWT secret), per-request PyMySQL connection, transaction helper, JSON envelope + error handlers, auto-registered blueprints, CORS from env.
- Dev seed generator (`scripts/make_seed.py`) with real Werkzeug hashes.
- Frontend shell: router with exactly four tabs, central API client, toasts, shared components, fixed `build` script.
- Removed: `TeamForge_Frontend.zip` (obsolete), tracked `.vscode`, committed `__pycache__`; rewrote `.gitignore`.

## 5087878 - Features
- Auth (register/login/logout/me/change-password/delete account, rate limit, revocation).
- Discover (teams, members, recommendations, emergency, apply, invite), Teams (CRUD, members, roles, requirements, applications, invitations, transfer/leave/delete), Collaboration (tasks, dashboard, polls, announcements, activity, workspace summary), Profile (profile, privacy, notification prefs, projects, public profile, skills), Notifications.
- 72 REST endpoints; React pages for all four tabs and the notification bell.
- Isolated per-process test database; deterministic match ranking.

## Uncommitted at time of writing -> committed in the final commit
- Integration fixes: Workspace/Discover team scope, `open_roles` consistency, auto-closing sibling requests on join, central client for account deletion, favicon, link styling.
- E2E scripts (`backend/tests/e2e_workflow.py`, `e2e_browser.py`), final docs and README.
