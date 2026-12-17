# TeamForge — PostgreSQL schema

The Supabase migration preserves the existing React API vocabulary and database concepts instead of relabeling working frontend features. All application identifiers are UUIDs. Passwords and login email are managed **only** by Supabase Auth; the public profile has no email/password columns.

## Core relations

| Relation | Primary key | Main columns and relations |
|---|---|---|
| `users` | `user_id` (FK to `auth.users.id`) | Name, unique case-insensitive username, course, college, semester, CGPA (0–10), GitHub/LeetCode, availability, discoverability, experience, profile picture path |
| `teams` | `id` | `owner_id → users`, name, description, event, capacity (2–50), recruiting |
| `team_members` | `(team_id, user_id)` | Both foreign keys, role (`owner/admin/member`), title; one owner per team |
| `skills` | `id` | Case-insensitive unique name, category |
| `user_skills` | `(user_id, skill_id)` | Both foreign keys, proficiency |
| `team_requirements` | `id` | `team_id → teams`, role title, skill-name array, slots, minimum CGPA, open/urgent status, deadline |
| `applications` | `id` | Join requests: `team_id → teams`, `user_id → users`, optional requirement/emergency link, status/decision; unique per team and applicant |
| `tasks` | `id` | `team_id → teams`, creator, assignee, title, priority/status, due date, completed time |
| `polls` | `id` | `team_id → teams`, creator, question, status, closing time |
| `poll_options` | `id` | `poll_id → polls`, option label |
| `poll_votes` | `(poll_id, user_id)` | Vote: option constrained to its poll via composite foreign key; one current vote per voter/poll |
| `notifications` | `id` | Recipient (`user_id → users`), optional team, type, title/body, destination tab, read flag |

The names `applications` and `poll_votes` are the existing TeamForge equivalents of the requested Join Requests and Votes relations. Membership and skills use composite keys instead of redundant IDs. `users.github_url` is GitHub; `teams.owner_id` is the team leader. Auth email is fetched for the signed-in account via Auth, not exposed in the public user table.

## Additional relations (preserve existing working features)

| Relation | Purpose |
|---|---|
| `team_skills` | Many-to-many relation between teams and skill tags used by team cards and recommendations |
| `user_interests` | Profile and interest matching |
| `user_projects` | Portfolio/experience project CRUD |
| `notification_prefs` | Per-user settings with urgent opt-out |
| `emergency_requests` | Existing urgent recruitment cards with unique title, role, slots, deadline and status |
| `invitations` | Team-to-candidate invitations and decision history |
| `announcements` | Existing private workspace announcements |
| `activity_log` | Existing private team activity feed |

## Relationships

```mermaid
erDiagram
    AUTH_USERS ||--|| USERS : identity
    USERS ||--o{ TEAM_MEMBERS : joins
    USERS ||--o{ TEAMS : owns
    TEAMS ||--o{ TEAM_MEMBERS : contains
    USERS ||--o{ USER_SKILLS : lists
    SKILLS ||--o{ USER_SKILLS : classifies
    SKILLS ||--o{ TEAM_SKILLS : classifies
    TEAMS ||--o{ TEAM_SKILLS : desired
    USERS ||--o{ USER_INTERESTS : lists
    USERS ||--o{ USER_PROJECTS : publishes
    USERS ||--o| NOTIFICATION_PREFS : configures
    TEAMS ||--o{ TEAM_REQUIREMENTS : lists
    TEAMS ||--o{ EMERGENCY_REQUESTS : publishes
    TEAMS ||--o{ APPLICATIONS : receives
    USERS ||--o{ APPLICATIONS : submits
    TEAM_REQUIREMENTS o|--o{ APPLICATIONS : targets
    EMERGENCY_REQUESTS o|--o{ APPLICATIONS : targets
    TEAMS ||--o{ INVITATIONS : sends
    USERS ||--o{ INVITATIONS : receives
    TEAMS ||--o{ TASKS : contains
    USERS o|--o{ TASKS : assigned
    TEAMS ||--o{ POLLS : contains
    POLLS ||--o{ POLL_OPTIONS : offers
    POLL_OPTIONS ||--o{ POLL_VOTES : receives
    USERS ||--o{ POLL_VOTES : casts
    USERS ||--o{ NOTIFICATIONS : receives
    TEAMS o|--o{ NOTIFICATIONS : references
    TEAMS ||--o{ ANNOUNCEMENTS : contains
    TEAMS ||--o{ ACTIVITY_LOG : records
```

## Key integrity and implementation decisions

- Supabase Auth creates the associated profile and notification preferences through a database trigger. No Flask JWT blacklist or password hash storage is required.
- The same student can belong to multiple teams. Each membership is unique; the leader must be transferred or the team removed before deleting the leader's account.
- Team capacity is checked at the database level; atomic RPC operations serialize joining and accepting applications or invitations.
- Requirements and emergency recruitment link applications to the applicable availability/slot constraints.
- Poll votes are linked to valid options and cannot create duplicate rows; RPCs enforce membership, poll status and deadline before accepting a vote.
- Dates/timestamps are stored as `date` or timezone-aware `timestamptz`, allowing consistent clients across time zones.
- RLS policies and restricted RPCs govern data access and permissions. See `SECURITY_POLICIES.md`.
- Photos live in the private Storage bucket `profile-pictures`. Profile records retain an object path; the frontend requests a signed URL for eligible viewers rather than storing a public URL.
- GitHub and LeetCode links/handles and CGPA are self-reported profile data; no external account metrics are fabricated or stored automatically.
- The original MySQL tables and Flask code remain in the repository for reference. This schema is a PostgreSQL implementation, not an automatic old-database migration. Importing actual users requires a separately approved data and identity migration plan.
