# API Contracts (binding for all workers)

Base URL: `http://127.0.0.1:5000/api` (frontend reads `VITE_API_URL`). JSON in, JSON out. Snake_case field names.
Auth: `Authorization: Bearer <JWT>` on everything except `/health`, `/auth/register`, `/auth/login`.

## Envelope (all endpoints)
```
success: {"ok": true,  "data": <payload>}
error:   {"ok": false, "error": {"code": "validation_error", "message": "...", "fields": {"email": "..."}}}
```
Status codes: 200 OK, 201 created, 400 `validation_error`, 401 `unauthorized|invalid_token|token_expired|token_revoked`,
403 `forbidden`, 404 `not_found`, 409 `conflict`, 500 `server_error`, 503 `database_unavailable`.
Helpers live in `backend/app/utils.py` (`ok`, `created`, `bad_request`, `forbidden`, `not_found`, `conflict`, `clean_*`, `require_member`, `require_team_role`, `notify`, `notify_team`, `log_activity`) and `backend/app/db.py` (`query`, `query_one`, `execute`, `execute_count`, `transaction`).

## Shared object shapes
```
UserBrief   {id, name, initials}
Team (list) {id, name, initials, event_type, event_name, description, capacity, member_count, open_slots,
             is_recruiting, open_roles, skills:[str], owner:UserBrief,
             match_score (0-100, Discover only),
             viewer:{is_member:bool, role:"owner|admin|member|null", application_status:str|null, invitation_status:str|null}}
Team (detail) Team + {members:[Member], requirements:[Requirement], emergency:[Emergency open], my_role, permissions:{can_edit,can_manage_members,can_delete}}
Member      {id, name, initials, role:"owner|admin|member", title, availability, joined_at}
Requirement {id, team_id, role_title, skills:[str], slots, is_open}
Emergency   {id, team:{id,name,initials,event_type,event_name}, title, role_needed, skills:[str], slots, description, deadline, status, created_by:UserBrief, created_at, viewer:{application_status}}
Person (Discover) {id, name, initials, course, location, bio, availability, experience_level, skills:[str], interests:[str], match_score, github_url}
Application {id, team:{id,name,initials}, applicant:UserBrief+{course,skills:[str]}, message, status, requirement_id, emergency_id, created_at}
Invitation  {id, team:{id,name,initials}, invited_user:UserBrief, invited_by:UserBrief, message, status, created_at}
Task        {id, team_id, title, description, assignee:UserBrief|null, created_by:UserBrief, priority:"low|medium|high",
             status:"todo|in_progress|done", due_date:"YYYY-MM-DD"|null, is_overdue:bool, completed_at, created_at}
Poll        {id, team_id, question, status:"open|closed", closes_at, created_by:UserBrief, created_at,
             options:[{id,label,votes,percent}], total_votes, my_vote_option_id|null}
Announcement{id, team_id, title, body, author:UserBrief, created_at}
Activity    {id, team_id, user:UserBrief|null, action, detail, created_at}
Notification{id, type, title, body, team_id, link_tab:"discover|my-teams|workspace|profile"|null, is_read, created_at}
```

## Permission matrix (team level; enforced server-side)
| Action | owner | admin | member | non-member |
|---|---|---|---|---|
| View team public info / requirements | Y | Y | Y | Y |
| View member list | Y | Y | Y | Y (names only) |
| Edit team, requirements, recruiting flag | Y | Y | - | - |
| Publish emergency request, invite users | Y | Y | - | - |
| Accept/reject applications, revoke invitations | Y | Y | - | - |
| Remove members | Y (anyone) | Y (members only) | - | - |
| Change member role/title | Y | title only for members | - | - |
| Transfer ownership, delete team | Y | - | - | - |
| Leave team | no (transfer or delete first) | Y | Y | - |
| Tasks: create / view | Y | Y | Y | - |
| Tasks: edit/assign/delete | Y | Y | creator only (edit, delete); assignee may change status | - |
| Polls: create / close | Y | Y | create Y, close creator only | - |
| Polls: vote (one vote per member, can change while open) | Y | Y | Y | - |
| Announcements: post / delete | Y | Y | - | - |
| Activity, dashboard | Y | Y | Y | - |

## Endpoints

### Auth (Worker 2) - `routes/auth.py`
| Method & path | Body / params | Result |
|---|---|---|
| POST `/auth/register` | `{name, email, password(min 8, letter+digit)}` | 201 `{user, token}`; 409 if email exists |
| POST `/auth/login` | `{email, password}` | 200 `{user, token}`; 401 `invalid_credentials` (same message for unknown email / wrong password) |
| POST `/auth/logout` | - | 200; token jti stored in `token_blocklist` |
| GET `/auth/me` | - | 200 `{id,name,email,initials,role,availability}` |
| POST `/auth/change-password` | `{current_password,new_password}` | 200 |
| DELETE `/auth/account` | `{password}` | 200; deletes the user (409 if still owns a team) |

### Profile & settings (Worker 6) - `routes/profile.py`
| GET `/profile` | - | own full profile: `{id,name,email,initials,course,location,bio,github_url,linkedin_url,portfolio_url,experience_level,exp_yrs,achievements,preferred_events,availability,is_discoverable,show_email,skills:[{name,proficiency}],interests:[str],projects:[{id,title,description,project_url}]}` |
|---|---|---|
| PUT `/profile` | any subset of the editable fields above incl. `skills:[{name,proficiency}]`, `interests:[str]` | updated profile |
| PATCH `/profile/availability` | `{availability:"available|busy"}` | `{availability}` |
| GET / PUT `/profile/privacy` | `{is_discoverable,show_email}` | same |
| GET / PUT `/profile/notification-preferences` | `{applications,invitations,tasks,polls,announcements}` booleans | same |
| POST `/profile/projects` | `{title,description?,project_url?}` | 201 project |
| PUT / DELETE `/profile/projects/<id>` | same / - | project / 200 |
| GET `/users/<id>` | - | public profile (honours `is_discoverable` unless viewer shares a team; email only if `show_email`) |
| GET `/skills` | `?q=` | `[{id,name}]` (autocomplete) |

### Notifications (Worker 6) - `routes/notifications.py`
| GET `/notifications` | `?unread=1&limit=30` | `{items:[Notification], unread_count}` |
|---|---|---|
| GET `/notifications/unread-count` | - | `{unread_count}` |
| POST `/notifications/<id>/read` | - | Notification (own only, else 404) |
| POST `/notifications/read-all` | - | `{updated}` |
| DELETE `/notifications/<id>` | - | 200 |

### Discover (Worker 3) - `routes/discover.py`
| GET `/discover/teams` | `?q=&skills=a,b&event_type=&availability=open|full&role=&sort=match|new` | `[Team]` with `match_score` (excludes teams the viewer belongs to) |
|---|---|---|
| GET `/discover/members` | `?q=&skills=a,b&interest=&experience=&available=1&sort=match|name` | `[Person]` (only `is_discoverable=1`, never self) |
| GET `/discover/recommendations` | `?limit=5` | `{teams:[Team], members:[Person]}` ranked by compatibility |
| GET `/discover/emergency` | `?q=&skills=` | `[Emergency]` open and not past deadline |
| POST `/teams/<id>/applications` | `{message?, requirement_id?, emergency_id?}` | 201 Application. 409 if already member / pending application / team full / not recruiting. Notifies owner + admins (`type=application`). Re-applying after rejected/withdrawn resets the same row to pending |
| POST `/teams/<id>/invitations` | `{user_id, message?, requirement_id?}` (owner/admin) | 201 Invitation. 409 if already member / pending invitation. Notifies invitee (`type=invitation`) |
| POST `/teams/<id>/emergency` | `{title, role_needed, skills?, slots?, description?, deadline}` (owner/admin) | 201 Emergency. Logs activity; notifies up to 20 available discoverable users whose skills overlap (`type=team`) |
| GET `/emergency/mine` | - | emergency requests of teams the viewer manages |
| POST `/emergency/<id>/close` | - | Emergency (owner/admin) |

Compatibility `match_score` = rounded `100 * |user skills ∩ needed skills| / |needed skills|` (needed = team skills + open requirement/emergency skills; case-insensitive), +10 bonus if the user's `preferred_events`/interests mention the event type, +5 if available; capped 100; 0 when nothing to match.

### Teams (Worker 4) - `routes/teams.py`, `routes/requests.py`
| POST `/teams` | `{name, event_type, event_name?, description, capacity(2-50), skills:[str], is_recruiting?}` | 201 Team detail; creator becomes owner member; activity `team_created` |
|---|---|---|
| GET `/teams/mine` | `?scope=joined|created|all` | `[Team]` with `viewer.role` |
| GET `/teams/<id>` | - | Team detail (public view; extra fields for members) |
| PUT `/teams/<id>` | editable team fields (owner/admin) | Team detail; shrinking capacity below member_count -> 400 |
| DELETE `/teams/<id>` | - (owner) | 200 (cascades all team data) |
| POST `/teams/<id>/leave` | - | 200; owner gets 409 |
| POST `/teams/<id>/transfer` | `{user_id}` (owner; target must be member) | Team detail |
| GET `/teams/<id>/members` | - | `[Member]` |
| PATCH `/teams/<id>/members/<user_id>` | `{role?:"admin|member", title?}` | Member |
| DELETE `/teams/<id>/members/<user_id>` | - | 200; notifies removed user |
| GET / POST `/teams/<id>/requirements` | `{role_title, skills:[str]|csv, slots, is_open}` | `[Requirement]` / 201 Requirement |
| PUT / DELETE `/teams/<id>/requirements/<rid>` | same | Requirement / 200 |
| GET `/teams/<id>/applications` | `?status=pending` (owner/admin) | `[Application]` |
| POST `/applications/<id>/accept` | - (owner/admin) | Application. In ONE transaction: lock team row, verify capacity, insert member, decrement requirement/emergency slots (close at 0), notify applicant (`application`), notify team + activity `member_joined`. 409 if team full |
| POST `/applications/<id>/reject` | - | Application; notifies applicant |
| GET `/applications/mine` | - | `[Application]` (sent by me, incl. status) |
| POST `/applications/<id>/withdraw` | - (applicant, pending only) | Application |
| GET `/invitations/mine` | `?status=pending` | `[Invitation]` received |
| GET `/teams/<id>/invitations` | (owner/admin) | `[Invitation]` sent |
| POST `/invitations/<id>/accept` / `/decline` | (invitee) | Invitation; accept joins the team transactionally with the same capacity rule; notifies inviter |
| POST `/invitations/<id>/revoke` | (owner/admin) | Invitation |

### Collaboration (Worker 5) - `routes/collaboration.py`
| GET `/teams/<id>/tasks` | `?status=&assignee_id=me|<id>&priority=` | `[Task]` (open first, then by due_date) |
|---|---|---|
| POST `/teams/<id>/tasks` | `{title, description?, assignee_id?, priority?, due_date?}` | 201 Task; notifies assignee (`task`); activity `task_created` |
| PUT `/tasks/<id>` | editable fields | Task (permission per matrix) |
| PATCH `/tasks/<id>/status` | `{status}` | Task; sets/clears `completed_at`; activity `task_status`; notifies creator when done |
| DELETE `/tasks/<id>` | - | 200 |
| GET `/teams/<id>/dashboard` | - | `{counts:{todo,in_progress,done,total,overdue}, completion_percent, by_member:[{user,assigned,done}], upcoming:[Task], open_polls:int, member_count}` |
| GET / POST `/teams/<id>/polls` | `{question, options:[str] (2-8 unique), closes_at?}` | `[Poll]` / 201 Poll; notifies team (`poll`) |
| POST `/polls/<id>/vote` | `{option_id}` | Poll (409 if closed/expired; revoting changes the vote) |
| POST `/polls/<id>/close` | - | Poll |
| GET / POST `/teams/<id>/announcements` | `{title, body}` | `[Announcement]` newest first / 201; notifies team (`announcement`) |
| DELETE `/announcements/<id>` | - | 200 |
| GET `/teams/<id>/activity` | `?limit=50` | `[Activity]` newest first |
| GET `/workspace/summary` | - | `{my_tasks:[Task+team], upcoming_deadlines:[Task+team], open_polls:[Poll+team], recent_activity:[Activity+team]}` across all my teams |

### Misc
GET `/health` -> `{status:"up", database:"up"}`.

## Frontend conventions
- All HTTP goes through `frontend/src/api/client.js` (`api.get/post/put/patch/del`, throws `ApiError{status,code,message,fields}`).
- Routes: `/login`, `/register`, `/discover`, `/my-teams`, `/workspace`, `/profile`. Cross-tab links use query params: `/workspace?team=<id>`, `/my-teams?team=<id>&tab=requests`, `/discover?q=<text>&mode=teams|members|urgent`.
- Feedback via `useToast()` (`success`/`error`); lists via `StateBox` + `useLoad`.
- Page CSS goes in the page's own file (`src/pages/<Name>.css`, imported by the page). `App.css` is read-only (design source of truth) - reuse its classes; add new classes elsewhere.
