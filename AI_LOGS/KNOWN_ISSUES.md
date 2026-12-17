# Known Issues and Limitations

## Open
1. **Setup/start scripts unexecuted** - `scripts/setup.ps1` and `scripts/start.ps1` pass PowerShell parsing but were not run end to end (see TEST_REPORT section 6). Manual commands in README are the verified path.
2. **Login rate limiter is in-memory** - resets on restart, not shared across processes, keyed on `request.remote_addr` (all clients share an IP behind a reverse proxy unless ProxyFix is configured).
3. **JWT in localStorage** - an XSS bug would expose it. Tokens last 12 h; change-password does not revoke other existing tokens (only logout/delete-account revoke the current one).
4. **Slot model** - `team_requirements.slots` has `CHECK 1..20`, so the last slot closes the requirement (`is_open=0`) instead of reaching 0. Emergency requests do count down to 0 (`filled`).
5. **Capacity rules** - schema allows capacity 1-50; API enforces 2-50.
6. **Team deletion** - `notifications.team_id` becomes NULL, so "team deleted" notifications carry no link.
7. **Invitations do not check capacity** when sent (only when accepted).
8. **UI nits** - "1 members"/"1 votes" pluralisation in a few places; the "Recommended for you" strip on Discover repeats cards that also appear in the main list; first load of the Workspace overview takes about 2 s on the Vite dev server.
9. **Emergency deadlines use MySQL `NOW()`** - a timezone mismatch between the DB server and users would shift "expired" by hours.
10. **Mobile layout** not verified (desktop-first by requirement).
11. **Production hardening not done** - Flask dev server, no HTTPS, no email verification / password reset, no pagination on list endpoints (searches cap at 300 results, scoring at 5000 candidates).

## Intentional scope decisions
- The C++ Crow backend was replaced by Flask on the owner's explicit instruction; it is preserved in `legacy/backend-cpp/`. The OS-scheduler/deadlock demo (`/os-demo`) from the earlier frontend was not ported (not part of the four-tab product); it remains in git history and `legacy/`.
- "Connection requests" between members (prototype button) were replaced by team **invitations**, which have real semantics.
