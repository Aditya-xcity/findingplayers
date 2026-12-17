# TeamForge Supabase security

This describes the intended authorization boundary implemented in
`supabase/migrations/202612170001_schema.sql` and
`supabase/migrations/202612170002_security.sql`. Apply **both** migrations to the
same Supabase project. The first migration fails closed (RLS on, no general
client table grants); the second installs precise grants and RLS policies.
Do not change to a service-role-powered frontend to work around RLS.

## Authentication and profile privacy

- Supabase Auth manages passwords, sessions, verification, resets and the
  authoritative sign-in email. A trigger provisions the user's profile and
  default notification preferences.
- `public.users.user_id` is the immutable Auth UUID. No password, password
  hash, private email or JWT is stored in the application tables. The signed-in
  account can retrieve **its own** email via the Auth SDK.
- `show_email` is a compatibility field constrained to false. Public email
  sharing is deliberately not implemented; the former toggle must not imply
  that the address is shared.
- Authenticated users can read discoverable profile fields (including
  user-entered CGPA, college, skills, GitHub/LeetCode, interests and projects).
  A hidden profile is readable only by its owner, current teammates, and
  participants in pending team requests (candidate and current team managers).
  Once the request is no longer pending, this exception ends; accepted members
  qualify through current team membership. Historical request names may be
  hidden and displayed as a generic member label.
- Discovery is not public internet access. Anonymous users receive no grants
  on TeamForge application tables. Never put private contact details, tokens
  or secrets in your own discoverable bio, project text or other profile data.
- Profiles are owner-editable only; identity, role, timestamps and email are
  not client-editable. `update_my_profile` is the transactional RPC for
  editing a profile with skills and interests.

## Table authorization matrix

All 20 application tables have RLS enabled. The database grants **SELECT
only** to authenticated clients on the critical workflow tables, then RLS
limits which rows are readable.

| Tables | Authenticated read | Direct authenticated write |
|---|---|---|
| `users` | Own, discoverable, same team, or pending-request relationship | Own editable columns only; no insert/delete |
| `skills` | Skill directory | None; use validated `ensure_skills` RPC |
| `user_skills`, `user_interests` | Same visibility as owning profile | Own rows |
| `user_projects` | Same visibility as owning profile | Own project fields; cannot change row ID or owner |
| `notification_prefs` | Own | Own |
| `teams`, `team_skills`, `team_members`, `team_requirements`, `emergency_requests` | Authenticated directory, including roster IDs/roles/titles | None; checked team/recruitment RPCs |
| `applications`, `invitations` | Candidate or current team owners/admins | None; checked state-transition RPCs |
| `tasks`, `polls`, `poll_options`, `announcements`, `activity_log` | Current team member | None; checked workspace RPCs |
| `poll_votes` | Own ballot in a team where still a member | None; checked voting RPC |
| `notifications` | Own | Own `is_read` column and delete only |

Team membership information is intentionally visible to signed-in team
discoverers, matching TeamForge's roster/count feature. A roster UUID does
not override a private profile's row policy. Do not store confidential notes
inside publicly discoverable team descriptions, role titles or recruitment
requirements. Workspace, application messages, notifications and ballot rows
are not directory data.

Ballots are private even from other members at the direct-table level.
`poll_results` checks current team membership and returns aggregate
option counts; it does not identify other voters. A small poll can still
allow deduction of a vote based on aggregate counts and known participation.

## Mutation and integrity boundary

Access-critical operations are implemented as narrow `SECURITY DEFINER`
RPCs. Their execution is revoked from `PUBLIC` and `anon`; only the
explicitly exposed functions are available to authenticated users. They use
a fixed empty `search_path`, qualified table/function names,
`auth.uid()` for the acting user, explicit membership/manager/owner checks,
and checked payload fields. The internal `private` schema is **not** an API
schema; do not add it to Supabase's exposed-schema list.

- Team creation creates the owner's membership in the same transaction.
- Request approval / invitation acceptance, capacity enforcement, role
  changes and leadership transfer run inside database transactions.
- Membership's composite key prevents duplicate membership; unique team/user
  application/invitation keys prevent duplicate requests. Team-row locks
  and capacity guards prevent concurrent overfilling.
- The owner is distinct from admins and members. A normal member cannot
  promote themselves, change owner/capacity, or directly write membership.
- Task and poll RPCs check team membership and applicable roles, validate
  assignment targets, and record activity in the database.
- Voting uses a poll/user key and a composite foreign key proving the option
  belongs to that poll. The voting RPC checks membership and deadline;
  changing a vote updates the existing one. Other members cannot supply a
  different acting user ID to cast a ballot on their behalf.
- Notifications and team activity are created by the server-side workflow.
  There is no client insert or update of their content/recipient.
- Database transactions and constraints enforce integrity even when a user
  bypasses the React UI.

## Profile picture storage

The private `profile-pictures` Supabase Storage bucket is limited to 5 MiB
per file and JPEG, PNG, WebP or GIF MIME types. Storage keys are
`<auth-user-uuid>/<random-uuid>.<extension>`; the profile records the
storage key, not a permanent public URL. Nested folders and path traversal
components are not allowed. Restrictive bucket-specific policies
also prevent an unrelated broad permissive Storage policy from granting access.

- A user may upload, replace or delete objects only within their UUID
  folder; reads are restricted by the same profile visibility rule above.
- The UI validates declared content type and size before upload. The bucket
  validates these server-side. This is not a malware scan or image-content
  inspection; add server-side image transcoding/scanning if deploying at scale.
- View profile photos using short-lived signed URLs (current frontend:
  600 seconds). A previously issued signed URL is a bearer token until it
  expires; hiding a profile cannot revoke a URL already issued or an image
  downloaded by another user.
- Keep the bucket private. Do not call `getPublicUrl` or use a service-role
  key to obtain public avatar URLs.

## Realtime

The `supabase_realtime` publication includes `notifications`, `tasks`,
`polls`, `announcements`, and `activity_log` when the publication exists.
Subscriptions should listen to INSERT/UPDATE only, filtered by current
recipient or team. RLS SELECT policies—not client filter strings—are the
row-access authorization boundary. The app refreshes deletes and poll totals
via ordinary RLS/RPC queries. The default replica identity remains in place;
do not enable full old-row replication or publish individual ballots.

Supabase Postgres Changes has limitations around DELETE events and RLS;
filters/old-row policies cannot reliably protect deleted rows. Do not put
private information in primary keys, do not subscribe to DELETE events for
protected tables, and do not assume Realtime can replace RLS/ordinary query
authorization.

## Secrets, server-only operations, and deployment

- Vite receives only the Supabase URL and publishable/legacy anon key.
  These deliberately public credentials are not a substitute for RLS.
- Never expose the database password, a Supabase secret/service-role key,
  management API token, or SMTP credentials in Vite variables, Git, the
  browser, logs or screenshots.
- The trusted `service_role` has explicit app-table DML permissions for the
  isolated development seed and the account-deletion Edge Function. This
  privileged role bypasses RLS; use it **only** in controlled server-side
  environments. Production seeding must not run.
- Keep email verification enabled and configure proper Auth redirect
  allowlists for development and the deployed Vercel URL. Restrict signup and
  SMTP rates as needed. Supabase RLS does not itself rate-limit repeated
  searches or recruitment operations. Add CAPTCHA/abuse controls, monitoring
  and verified event moderation as the project matures.
- Account deletion requires the deployed server-side Edge Function and
  password re-verification. A team owner must transfer/delete owned teams
  first; the database's owner FK prevents accidentally stranding a team.
- Avoid using the SQL Editor/service-role account to demonstrate access
  restrictions; those identities are intentionally privileged.

## Verification

`supabase/tests/rls_smoke.sql` checks all app tables for RLS and anonymous
grants, confirms credentials are not in public profiles, switches between
anonymous, outsider, member and owner roles/claims, and tests private profile
and collaboration reads, attempts to mutate protected columns and memberships,
avatar paths, private ballots/aggregate results, and isolated notifications.
Fixtures use non-loginable fictional accounts in a single transaction and roll
back. Run on a **disposable** Supabase development database only.

The two SQL migrations and this RLS test were executed successfully using
PGlite 0.6.3 with PostgreSQL roles and a minimal Supabase-compatible auth/storage
schema. That validates SQL/RLS execution in the simulation, not a live hosted
Supabase project, email verification, Storage HTTP policies, Vercel deployed
security or Realtime websocket delivery. Before production, repeat the test
against an isolated actual Supabase project and use multiple real signup/login
test sessions to verify Storage access, notifications, realtime and workflows.
See `TEST_REPORT.md` for the broader test status.

## Migration notes (findingplayers)
- `frontend/vercel.json` now sends CSP, HSTS, X-Frame-Options, nosniff and Referrer-Policy. Session tokens live in localStorage (supabase-js default), so the CSP is the XSS mitigation.
- LEGACY / DEMO ONLY: `backend/`, `database/seed.sql`, `scripts/make_seed.py` and `scripts/start.ps1` belong to the original Flask/MySQL stack. `database/seed.sql` publishes demo accounts with a known password and `start.ps1` uses a passwordless local MySQL root. Never deploy these. The Supabase frontend does not use them.
- Cloud-side settings that cannot be set from this repo and must be checked in the Supabase dashboard: Auth Site URL and redirect allowlist (exact production origin, no wildcards), email confirmation, leaked-password protection, and `delete-account` CORS origin / `verify_jwt`.
- Known limitation: Recommendations load up to 5000 candidate users client-side; a server-side RPC would remove that.
