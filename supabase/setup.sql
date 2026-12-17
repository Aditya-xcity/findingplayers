-- TeamForge Supabase SQL Editor setup (generated from the versioned migrations).
-- Run once on a fresh, authorized Supabase project. Do not also apply migrations blindly.
-- A single transaction: failures roll back this setup.
BEGIN;

-- === 202612170001_schema.sql ===
-- TeamForge Supabase schema. Fresh, versioned PostgreSQL installation.
-- Preserve existing TeamForge API vocabulary (applications = join requests, poll_votes = votes).
-- Passwords and email live exclusively in auth.users. No application table exposes them.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name varchar(100) not null check (length(btrim(name)) > 0),
  username varchar(50) check (username is null or username ~ '^[A-Za-z0-9_.-]{2,50}$'),
  role text not null default 'student' check (role = 'student'),
  course varchar(120),
  location varchar(120),
  bio text,
  github_url varchar(255) check (github_url is null or github_url='' or github_url ~* '^https?://[^[:space:]]+$'),
  linkedin_url varchar(255) check (linkedin_url is null or linkedin_url='' or linkedin_url ~* '^https?://[^[:space:]]+$'),
  portfolio_url varchar(255) check (portfolio_url is null or portfolio_url='' or portfolio_url ~* '^https?://[^[:space:]]+$'),
  cgpa numeric(4,2) check (cgpa between 0 and 10),
  leetcode_id varchar(100),
  college varchar(150),
  semester smallint check (semester between 1 and 20),
  profile_photo text check (profile_photo is null or (split_part(profile_photo,'/',1)=user_id::text and profile_photo ~ '^[^/]+/[^/]+$' and split_part(profile_photo,'/',2) not in ('.','..'))),
  experience_level text not null default 'beginner' check (experience_level in ('beginner','intermediate','advanced')),
  exp_yrs integer not null default 0 check (exp_yrs between 0 and 100),
  achievements text,
  preferred_events varchar(255),
  availability text not null default 'available' check (availability in ('available','busy')),
  is_discoverable boolean not null default true,
  show_email boolean not null default false check (not show_email),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index users_username_unique on public.users (lower(username)) where username is not null;

create table public.skills (
  id uuid primary key default gen_random_uuid(),
  name varchar(80) not null check (length(btrim(name)) > 0),
  category varchar(100)
);
create unique index skills_name_unique on public.skills (lower(name));

create table public.user_skills (
  user_id uuid not null references public.users(user_id) on delete cascade,
  skill_id uuid not null references public.skills(id) on delete cascade,
  proficiency text not null default 'beginner' check (proficiency in ('beginner','intermediate','advanced')),
  primary key (user_id,skill_id)
);
create index user_skills_skill_idx on public.user_skills(skill_id);
create table public.user_interests (
  user_id uuid not null references public.users(user_id) on delete cascade,
  interest varchar(80) not null check (length(btrim(interest)) > 0),
  primary key(user_id,interest)
);
create table public.user_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(user_id) on delete cascade,
  title varchar(150) not null check (length(btrim(title)) > 0),
  description text,
  project_url varchar(255) check (project_url is null or project_url='' or project_url ~* '^https?://[^[:space:]]+$'),
  created_at timestamptz not null default now()
);
create index user_projects_user_idx on public.user_projects(user_id);
create table public.notification_prefs (
  user_id uuid primary key references public.users(user_id) on delete cascade,
  applications boolean not null default true,
  invitations boolean not null default true,
  tasks boolean not null default true,
  polls boolean not null default true,
  announcements boolean not null default true,
  urgent boolean not null default true
);

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  name varchar(120) not null check (length(btrim(name)) > 0),
  event_type text not null default 'Project' check (event_type in ('Hackathon','Project','Competition','Research')),
  event_name varchar(150),
  description text not null default '',
  capacity integer not null default 4 check (capacity between 2 and 50),
  is_recruiting boolean not null default true,
  owner_id uuid not null references public.users(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index teams_owner_idx on public.teams(owner_id);
create index teams_event_type_idx on public.teams(event_type);
create table public.team_skills (
  team_id uuid not null references public.teams(id) on delete cascade,
  skill_id uuid not null references public.skills(id) on delete restrict,
  primary key(team_id,skill_id)
);
create index team_skills_skill_idx on public.team_skills(skill_id);

create table public.team_members (
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid not null references public.users(user_id) on delete cascade,
  role text not null default 'member' check(role in ('owner','admin','member')),
  title varchar(80),
  joined_at timestamptz not null default now(),
  primary key(team_id,user_id)
);
create index team_members_user_idx on public.team_members(user_id);
create unique index team_one_owner on public.team_members(team_id) where role = 'owner';

create table public.team_requirements (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  role_title varchar(100) not null check (length(btrim(role_title)) > 0),
  skills text[] not null default array[]::text[],
  slots int not null default 1 check (slots between 0 and 20),
  minimum_cgpa numeric(4,2) check (minimum_cgpa between 0 and 10),
  is_open boolean not null default true check (not is_open or slots > 0),
  is_urgent boolean not null default false,
  deadline timestamptz,
  created_at timestamptz not null default now()
);
create index requirements_team_idx on public.team_requirements(team_id);

create table public.emergency_requests (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  created_by uuid references public.users(user_id) on delete set null,
  title varchar(150) not null check (length(btrim(title)) > 0),
  role_needed varchar(100) not null check (length(btrim(role_needed)) > 0),
  skills text[] not null default array[]::text[],
  slots int not null default 1 check (slots between 0 and 20),
  minimum_cgpa numeric(4,2) check (minimum_cgpa between 0 and 10),
  description text,
  deadline timestamptz not null,
  status text not null default 'open' check (status in ('open','filled','closed')),
  created_at timestamptz not null default now(),
  check (status <> 'open' or slots > 0)
);
create index emergency_status_deadline_idx on public.emergency_requests(status,deadline);
create index emergency_team_idx on public.emergency_requests(team_id);

create table public.applications (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid not null references public.users(user_id) on delete cascade,
  requirement_id uuid references public.team_requirements(id) on delete set null,
  emergency_id uuid references public.emergency_requests(id) on delete set null,
  message text,
  status text not null default 'pending' check(status in ('pending','accepted','rejected','withdrawn')),
  decided_by uuid references public.users(user_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(team_id,user_id),
  check (requirement_id is null or emergency_id is null)
);
create index applications_team_status_idx on public.applications(team_id,status);
create index applications_user_idx on public.applications(user_id);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid not null references public.users(user_id) on delete cascade,
  invited_by uuid references public.users(user_id) on delete set null,
  requirement_id uuid references public.team_requirements(id) on delete set null,
  message text,
  status text not null default 'pending' check(status in ('pending','accepted','declined','revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(team_id,user_id)
);
create index invitations_user_status_idx on public.invitations(user_id,status);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  title varchar(200) not null check (length(btrim(title)) > 0),
  description text,
  assignee_id uuid references public.users(user_id) on delete set null,
  created_by uuid references public.users(user_id) on delete set null,
  priority text not null default 'medium' check (priority in ('low','medium','high')),
  status text not null default 'todo' check (status in ('todo','in_progress','done')),
  due_date date,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tasks_team_status_idx on public.tasks(team_id,status);
create index tasks_assignee_idx on public.tasks(assignee_id);

create table public.polls (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  question varchar(255) not null check (length(btrim(question)) > 0),
  created_by uuid references public.users(user_id) on delete set null,
  status text not null default 'open' check(status in ('open','closed')),
  closes_at timestamptz,
  created_at timestamptz not null default now()
);
create index polls_team_status_idx on public.polls(team_id,status);
create table public.poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  label varchar(150) not null check (length(btrim(label)) > 0),
  unique(poll_id,id)
);
create unique index options_unique_label_idx on public.poll_options(poll_id,lower(label));
create table public.poll_votes (
  poll_id uuid not null,
  user_id uuid not null references public.users(user_id) on delete cascade,
  option_id uuid not null,
  voted_at timestamptz not null default now(),
  primary key(poll_id,user_id),
  foreign key(poll_id,option_id) references public.poll_options(poll_id,id) on delete cascade
);
create index votes_poll_option_idx on public.poll_votes(poll_id,option_id);
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  author_id uuid references public.users(user_id) on delete set null,
  title varchar(200) not null check(length(btrim(title)) > 0),
  body text not null check(length(btrim(body)) > 0),
  created_at timestamptz not null default now()
);
create index announcements_team_time_idx on public.announcements(team_id,created_at);
create table public.activity_log (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid references public.users(user_id) on delete set null,
  action varchar(50) not null,
  detail varchar(255),
  created_at timestamptz not null default now()
);
create index activity_team_time_idx on public.activity_log(team_id,created_at);
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(user_id) on delete cascade,
  type varchar(30) not null,
  title varchar(200) not null,
  body varchar(500),
  team_id uuid references public.teams(id) on delete set null,
  link_tab varchar(30) check(link_tab in ('discover','my-teams','workspace','profile')),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications(user_id,is_read,created_at desc);

create function private.touch_updated_at() returns trigger language plpgsql set search_path='' as $$
begin new.updated_at := now(); return new; end; $$;
create trigger users_touch before update on public.users for each row execute function private.touch_updated_at();
create trigger teams_touch before update on public.teams for each row execute function private.touch_updated_at();
create trigger applications_touch before update on public.applications for each row execute function private.touch_updated_at();
create trigger invitations_touch before update on public.invitations for each row execute function private.touch_updated_at();
create trigger tasks_touch before update on public.tasks for each row execute function private.touch_updated_at();

create function private.create_profile() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.users(user_id,name) values(new.id,coalesce(nullif(left(btrim(new.raw_user_meta_data->>'name'),100),''),'TeamForge member'))
  on conflict(user_id) do nothing;
  insert into public.notification_prefs(user_id) values(new.id) on conflict(user_id) do nothing;
  return new;
end; $$;
create trigger teamforge_auth_profile after insert on auth.users for each row execute function private.create_profile();
insert into public.users(user_id,name)
select id,coalesce(nullif(left(btrim(raw_user_meta_data->>'name'),100),''),'TeamForge member') from auth.users
on conflict(user_id) do nothing;
insert into public.notification_prefs(user_id) select user_id from public.users on conflict(user_id) do nothing;

-- Serialized membership/capacity checks protect even direct privileged inserts.
create function private.capacity_guard() returns trigger language plpgsql set search_path='' as $$
declare cap int;
begin
  select capacity into cap from public.teams where id=new.team_id for update;
  if not found then raise exception 'Team not found' using errcode='P0002'; end if;
  if (select count(*) from public.team_members where team_id=new.team_id) >= cap then
    raise exception 'Team is full' using errcode='23514';
  end if;
  return new;
end; $$;
create trigger team_capacity_guard before insert on public.team_members for each row execute function private.capacity_guard();
create function private.team_capacity_update_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if new.capacity < (select count(*) from public.team_members where team_id=new.id) then
    raise exception 'Capacity smaller than existing membership' using errcode='23514';
  end if;
  return new;
end; $$;
create trigger team_capacity_update_guard before update of capacity on public.teams for each row execute function private.team_capacity_update_guard();

-- Private authorization/notification helpers. No API access.
create function private.actor() returns uuid language plpgsql stable set search_path='' as $$
declare uid uuid:=auth.uid();
begin
  if uid is null or not exists(select 1 from public.users where user_id=uid) then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  return uid;
end; $$;
create function private.team_role(p_team_id uuid,p_member_id uuid) returns text language sql stable set search_path='' as $$
  select role from public.team_members where team_id=p_team_id and user_id=p_member_id
$$;
create function private.require_member(p_team_id uuid) returns text language plpgsql stable set search_path='' as $$
declare r text:=private.team_role(p_team_id,private.actor());
begin
  if r is null then raise exception 'Team membership required' using errcode='42501'; end if;
  return r;
end; $$;
create function private.require_manager(p_team_id uuid) returns text language plpgsql stable set search_path='' as $$
declare r text:=private.require_member(p_team_id);
begin
  if r not in('owner','admin') then raise exception 'Team management permission required' using errcode='42501'; end if;
  return r;
end; $$;
create function private.require_owner(p_team_id uuid) returns void language plpgsql stable set search_path='' as $$
begin
  if private.require_member(p_team_id) <> 'owner' then raise exception 'Team owner required' using errcode='42501'; end if;
end; $$;
create function private.lock_team(p_team_id uuid) returns public.teams language plpgsql set search_path='' as $$
declare t public.teams;
begin
  select * into t from public.teams where id=p_team_id for update;
  if not found then raise exception 'Team not found' using errcode='P0002'; end if;
  return t;
end; $$;
create function private.check_fields(p_fields jsonb,p_allowed text[]) returns void language plpgsql immutable set search_path='' as $$
begin
  if p_fields is null or jsonb_typeof(p_fields)<>'object' then raise exception 'Expected JSON object' using errcode='22023'; end if;
  if exists(select 1 from jsonb_object_keys(p_fields) as key where key<>all(p_allowed)) then
    raise exception 'Unsupported input field' using errcode='22023';
  end if;
end; $$;
create function private.names(p_value jsonb) returns text[] language plpgsql immutable set search_path='' as $$
declare out_names text[];
begin
  if p_value is null or p_value='null'::jsonb then return array[]::text[]; end if;
  if jsonb_typeof(p_value)='string' then
    p_value:=to_jsonb(string_to_array(p_value #>> '{}',','));
  end if;
  if jsonb_typeof(p_value)<>'array' then raise exception 'Expected array of strings' using errcode='22023'; end if;
  if jsonb_array_length(p_value)>100 or exists(select 1 from jsonb_array_elements(p_value) j where jsonb_typeof(j)<>'string') then
    raise exception 'Invalid string array' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements_text(p_value) s where length(btrim(s))>80) then raise exception 'String exceeds 80 characters' using errcode='22023'; end if;
  select coalesce(array_agg(v order by v),array[]::text[]) into out_names
  from (select distinct on (lower(btrim(s))) btrim(s) v from jsonb_array_elements_text(p_value) s where length(btrim(s))>0 order by lower(btrim(s)),btrim(s)) q;
  return out_names;
end; $$;

create function private.notify(p_user_id uuid,p_type text,p_title text,p_body text,p_team_id uuid,p_link text,p_urgent boolean default false) returns void
language plpgsql set search_path='' as $$
declare allowed boolean:=true; prefs public.notification_prefs;
begin
  if p_user_id is null or not exists (select 1 from public.users where user_id=p_user_id) then return; end if;
  select * into prefs from public.notification_prefs where user_id=p_user_id;
  if found then
    allowed := case
      when p_urgent then prefs.urgent
      when p_type='application' then prefs.applications
      when p_type='invitation' then prefs.invitations
      when p_type='task' then prefs.tasks
      when p_type='poll' then prefs.polls
      when p_type='announcement' then prefs.announcements
      else true end;
  end if;
  if allowed then insert into public.notifications(user_id,type,title,body,team_id,link_tab)
    values(p_user_id,p_type,left(p_title,200),left(p_body,500),p_team_id,p_link);
  end if;
end; $$;
create function private.notify_team(p_team_id uuid,p_type text,p_title text,p_body text,p_link text,p_managers_only boolean default false) returns void
language plpgsql set search_path='' as $$
declare member_id uuid;
begin
  for member_id in select user_id from public.team_members where team_id=p_team_id and user_id<>private.actor()
    and (not p_managers_only or role in ('owner','admin'))
  loop perform private.notify(member_id,p_type,p_title,p_body,p_team_id,p_link); end loop;
end; $$;
create function private.activity(p_team_id uuid,p_action text,p_detail text) returns void language sql set search_path='' as $$
  insert into public.activity_log(team_id,user_id,action,detail) values(p_team_id,auth.uid(),left(p_action,50),left(p_detail,255));
$$;

create function public.ensure_skills(p_names text[]) returns setof public.skills language plpgsql security definer set search_path='' as $$
declare n text; names text[]:=private.names(to_jsonb(p_names));
begin
  perform private.actor();
  foreach n in array names loop
    insert into public.skills(name) values(n) on conflict(lower(name)) do nothing;
  end loop;
  return query select s.* from public.skills s where lower(s.name) in (select lower(unnest(names))) order by s.name;
end; $$;

create function private.replace_team_skills(p_team_id uuid,p_names text[]) returns void language plpgsql set search_path='' as $$
begin
  delete from public.team_skills where team_id=p_team_id;
  insert into public.team_skills(team_id,skill_id) select p_team_id,id from public.ensure_skills(p_names);
end; $$;

-- Profile update, skills, and interests are one transaction.
create function public.update_my_profile(p_fields jsonb,p_skills jsonb default null,p_interests text[] default null)
returns public.users language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.actor(); result public.users; s jsonb; sid uuid; n text; names text[];
begin
  perform private.check_fields(p_fields,array['name','username','course','location','bio','github_url','linkedin_url','portfolio_url','cgpa','leetcode_id','college','semester','profile_photo','experience_level','exp_yrs','achievements','preferred_events','availability','is_discoverable','show_email','skills','interests']);
  select * into result from public.users where user_id=uid for update;
  if p_fields ? 'name' and nullif(btrim(p_fields->>'name'),'') is null then
    raise exception 'Name required' using errcode='22023';
  end if;
  if coalesce((p_fields->>'show_email')::boolean,false) then
    raise exception 'Email addresses are private' using errcode='22023';
  end if;
  update public.users u set
    name=case when p_fields?'name' then btrim(p_fields->>'name') else u.name end,
    username=case when p_fields?'username' then nullif(btrim(p_fields->>'username'),'') else u.username end,
    course=case when p_fields?'course' then p_fields->>'course' else u.course end,
    location=case when p_fields?'location' then p_fields->>'location' else u.location end,
    bio=case when p_fields?'bio' then p_fields->>'bio' else u.bio end,
    github_url=case when p_fields?'github_url' then p_fields->>'github_url' else u.github_url end,
    linkedin_url=case when p_fields?'linkedin_url' then p_fields->>'linkedin_url' else u.linkedin_url end,
    portfolio_url=case when p_fields?'portfolio_url' then p_fields->>'portfolio_url' else u.portfolio_url end,
    cgpa=case when p_fields?'cgpa' then nullif(p_fields->>'cgpa','')::numeric else u.cgpa end,
    leetcode_id=case when p_fields?'leetcode_id' then p_fields->>'leetcode_id' else u.leetcode_id end,
    college=case when p_fields?'college' then p_fields->>'college' else u.college end,
    semester=case when p_fields?'semester' then nullif(p_fields->>'semester','')::smallint else u.semester end,
    profile_photo=case when p_fields?'profile_photo' then p_fields->>'profile_photo' else u.profile_photo end,
    experience_level=case when p_fields?'experience_level' then p_fields->>'experience_level' else u.experience_level end,
    exp_yrs=case when p_fields?'exp_yrs' then (p_fields->>'exp_yrs')::int else u.exp_yrs end,
    achievements=case when p_fields?'achievements' then p_fields->>'achievements' else u.achievements end,
    preferred_events=case when p_fields?'preferred_events' then p_fields->>'preferred_events' else u.preferred_events end,
    availability=case when p_fields?'availability' then p_fields->>'availability' else u.availability end,
    is_discoverable=case when p_fields?'is_discoverable' then (p_fields->>'is_discoverable')::boolean else u.is_discoverable end,
    show_email=false
  where u.user_id=uid returning u.* into result;
  p_skills:=coalesce(p_skills,p_fields->'skills');
  if p_skills is not null and p_skills<>'null'::jsonb then
    if jsonb_typeof(p_skills)<>'array' or jsonb_array_length(p_skills)>100 then raise exception 'Invalid skills' using errcode='22023'; end if;
    delete from public.user_skills where user_id=uid;
    for s in select jsonb_array_elements(p_skills) loop
      perform private.check_fields(s,array['name','proficiency']);
      n:=btrim(s->>'name');
      if n is null or length(n) not between 1 and 80 then raise exception 'Invalid skill name' using errcode='22023'; end if;
      select id into sid from public.ensure_skills(array[n]);
      insert into public.user_skills(user_id,skill_id,proficiency) values(uid,sid,coalesce(s->>'proficiency','beginner'))
        on conflict(user_id,skill_id) do update set proficiency=excluded.proficiency;
    end loop;
  end if;
  if p_interests is not null or p_fields?'interests' then
    names:=private.names(coalesce(to_jsonb(p_interests),p_fields->'interests'));
    delete from public.user_interests where user_id=uid;
    insert into public.user_interests(user_id,interest) select uid,unnest(names);
  end if;
  return result;
end; $$;

create function public.create_team(p_fields jsonb) returns public.teams language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.actor(); result public.teams;
begin
  perform private.check_fields(p_fields,array['name','description','event_type','event_name','capacity','is_recruiting','skills']);
  insert into public.teams(name,description,event_type,event_name,capacity,is_recruiting,owner_id)
  values (btrim(p_fields->>'name'),coalesce(p_fields->>'description',''),coalesce(p_fields->>'event_type','Project'),
    nullif(p_fields->>'event_name',''),coalesce((p_fields->>'capacity')::int,4),coalesce((p_fields->>'is_recruiting')::boolean,true),uid)
  returning * into result;
  insert into public.team_members(team_id,user_id,role) values(result.id,uid,'owner');
  perform private.replace_team_skills(result.id,private.names(p_fields->'skills'));
  perform private.activity(result.id,'team_created',result.name);
  return result;
end; $$;
create function public.update_team(p_team_id uuid,p_fields jsonb) returns public.teams language plpgsql security definer set search_path='' as $$
declare result public.teams;
begin
  perform private.lock_team(p_team_id); perform private.require_manager(p_team_id);
  perform private.check_fields(p_fields,array['name','description','event_type','event_name','capacity','is_recruiting','skills']);
  update public.teams t set
    name=case when p_fields?'name' then btrim(p_fields->>'name') else t.name end,
    description=case when p_fields?'description' then coalesce(p_fields->>'description','') else t.description end,
    event_type=case when p_fields?'event_type' then p_fields->>'event_type' else t.event_type end,
    event_name=case when p_fields?'event_name' then nullif(p_fields->>'event_name','') else t.event_name end,
    capacity=case when p_fields?'capacity' then (p_fields->>'capacity')::int else t.capacity end,
    is_recruiting=case when p_fields?'is_recruiting' then (p_fields->>'is_recruiting')::boolean else t.is_recruiting end
  where id=p_team_id returning * into result;
  if p_fields?'skills' then perform private.replace_team_skills(p_team_id,private.names(p_fields->'skills')); end if;
  perform private.activity(p_team_id,'team_updated',result.name);
  return result;
end; $$;
create function public.delete_team(p_team_id uuid) returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.lock_team(p_team_id); perform private.require_owner(p_team_id);
  perform private.notify_team(p_team_id,'team','Team deleted','The team has been deleted.','my-teams');
  delete from public.teams where id=p_team_id;
end; $$;

create function private.drop_member(p_team_id uuid,p_user_id uuid) returns void language plpgsql set search_path='' as $$
begin
  update public.tasks set assignee_id=null where team_id=p_team_id and assignee_id=p_user_id;
  delete from public.team_members where team_id=p_team_id and user_id=p_user_id;
end; $$;
create function public.leave_team(p_team_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.actor(); t public.teams;
begin
  t:=private.lock_team(p_team_id);
  if private.require_member(p_team_id)='owner' then raise exception 'Transfer ownership before leaving' using errcode='23514'; end if;
  perform private.drop_member(p_team_id,uid);
  perform private.activity(p_team_id,'member_left','A member left');
  perform private.notify_team(p_team_id,'team','Member left','A member has left '||t.name,'my-teams');
end; $$;
create function public.transfer_team_leadership(p_team_id uuid,p_user_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.actor(); t public.teams;
begin
  t:=private.lock_team(p_team_id); perform private.require_owner(p_team_id);
  if p_user_id=uid or private.team_role(p_team_id,p_user_id) is null then raise exception 'Choose another team member' using errcode='22023'; end if;
  update public.team_members set role='admin' where team_id=p_team_id and user_id=uid;
  update public.team_members set role='owner' where team_id=p_team_id and user_id=p_user_id;
  update public.teams set owner_id=p_user_id where id=p_team_id;
  perform private.activity(p_team_id,'ownership_transferred','Ownership transferred');
  perform private.notify(p_user_id,'team','You are the new team owner',t.name,p_team_id,'my-teams');
end; $$;
create function public.update_team_member(p_team_id uuid,p_user_id uuid,p_fields jsonb) returns public.team_members language plpgsql security definer set search_path='' as $$
declare actor_role text; target_role text; result public.team_members;
begin
  perform private.lock_team(p_team_id); actor_role:=private.require_manager(p_team_id);
  target_role:=private.team_role(p_team_id,p_user_id);
  perform private.check_fields(p_fields,array['role','title']);
  if target_role is null then raise exception 'Member not found' using errcode='P0002'; end if;
  if actor_role='admin' and (target_role<>'member' or p_fields?'role') then raise exception 'Only owner can change permissions' using errcode='42501'; end if;
  if p_fields?'role' and (actor_role<>'owner' or target_role='owner' or coalesce(p_fields->>'role','') not in('admin','member')) then
    raise exception 'Invalid role change' using errcode='42501';
  end if;
  update public.team_members m set
    role=case when p_fields?'role' then p_fields->>'role' else m.role end,
    title=case when p_fields?'title' then nullif(p_fields->>'title','') else m.title end
  where team_id=p_team_id and user_id=p_user_id returning * into result;
  perform private.activity(p_team_id,'member_updated','Member role or title changed');
  return result;
end; $$;
create function public.remove_team_member(p_team_id uuid,p_user_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare role_actor text; role_target text; t public.teams;
begin
  t:=private.lock_team(p_team_id); role_actor:=private.require_manager(p_team_id);
  role_target:=private.team_role(p_team_id,p_user_id);
  if role_target is null then raise exception 'Member not found' using errcode='P0002'; end if;
  if role_target='owner' or (role_actor='admin' and role_target<>'member') then raise exception 'Cannot remove this role' using errcode='42501'; end if;
  perform private.drop_member(p_team_id,p_user_id);
  perform private.notify(p_user_id,'team','Removed from team',t.name,p_team_id,'my-teams');
  perform private.activity(p_team_id,'member_removed','A member was removed');
  perform private.notify_team(p_team_id,'team','Member removed','A member was removed from '||t.name,'my-teams');
end; $$;

create function public.create_requirement(p_team_id uuid,p_fields jsonb) returns public.team_requirements language plpgsql security definer set search_path='' as $$
declare result public.team_requirements;
begin
  perform private.lock_team(p_team_id); perform private.require_manager(p_team_id);
  perform private.check_fields(p_fields,array['role_title','skills','slots','is_open','minimum_cgpa','is_urgent','deadline']);
  insert into public.team_requirements(team_id,role_title,skills,slots,is_open,minimum_cgpa,is_urgent,deadline)
  values(p_team_id,btrim(p_fields->>'role_title'),private.names(p_fields->'skills'),coalesce((p_fields->>'slots')::int,1),
    coalesce((p_fields->>'is_open')::bool,true),nullif(p_fields->>'minimum_cgpa','')::numeric,
    coalesce((p_fields->>'is_urgent')::bool,false),nullif(p_fields->>'deadline','')::timestamptz) returning * into result;
  perform private.activity(p_team_id,'requirement_created',result.role_title);
  return result;
end; $$;
create function public.update_requirement(p_requirement_id uuid,p_fields jsonb) returns public.team_requirements language plpgsql security definer set search_path='' as $$
declare result public.team_requirements; tid uuid;
begin
  select team_id into tid from public.team_requirements where id=p_requirement_id;
  if not found then raise exception 'Requirement not found' using errcode='P0002'; end if;
  perform private.lock_team(tid); perform private.require_manager(tid);
  perform private.check_fields(p_fields,array['role_title','skills','slots','is_open','minimum_cgpa','is_urgent','deadline']);
  update public.team_requirements r set
    role_title=case when p_fields?'role_title' then btrim(p_fields->>'role_title') else r.role_title end,
    skills=case when p_fields?'skills' then private.names(p_fields->'skills') else r.skills end,
    slots=case when p_fields?'slots' then (p_fields->>'slots')::int else r.slots end,
    is_open=case when p_fields?'is_open' then (p_fields->>'is_open')::bool else r.is_open end,
    minimum_cgpa=case when p_fields?'minimum_cgpa' then nullif(p_fields->>'minimum_cgpa','')::numeric else r.minimum_cgpa end,
    is_urgent=case when p_fields?'is_urgent' then (p_fields->>'is_urgent')::bool else r.is_urgent end,
    deadline=case when p_fields?'deadline' then nullif(p_fields->>'deadline','')::timestamptz else r.deadline end
  where id=p_requirement_id returning * into result;
  if not found then raise exception 'Requirement not found' using errcode='P0002'; end if;
  return result;
end; $$;
create function public.delete_requirement(p_requirement_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare tid uuid;
begin
  select team_id into tid from public.team_requirements where id=p_requirement_id;
  if not found then raise exception 'Requirement not found' using errcode='P0002'; end if;
  perform private.lock_team(tid); perform private.require_manager(tid);
  delete from public.team_requirements where id=p_requirement_id;
end; $$;

create function public.create_emergency(p_team_id uuid,p_fields jsonb) returns public.emergency_requests language plpgsql security definer set search_path='' as $$
declare result public.emergency_requests; uid uuid:=private.actor(); t public.teams; candidate uuid;
begin
  t:=private.lock_team(p_team_id); perform private.require_manager(p_team_id);
  perform private.check_fields(p_fields,array['title','role_needed','skills','slots','description','deadline','minimum_cgpa']);
  if (p_fields->>'deadline')::timestamptz<=now() then raise exception 'Deadline must be in the future' using errcode='22023'; end if;
  insert into public.emergency_requests(team_id,created_by,title,role_needed,skills,slots,description,deadline,minimum_cgpa)
  values(p_team_id,uid,btrim(p_fields->>'title'),btrim(p_fields->>'role_needed'),private.names(p_fields->'skills'),
    coalesce((p_fields->>'slots')::int,1),p_fields->>'description',(p_fields->>'deadline')::timestamptz,nullif(p_fields->>'minimum_cgpa','')::numeric)
  returning * into result;
  perform private.activity(p_team_id,'emergency_created',result.title);
  for candidate in select u.user_id from public.users u
  left join public.notification_prefs np using(user_id)
  where u.is_discoverable and u.availability='available' and u.user_id<>uid and coalesce(np.urgent,true)
  and (result.minimum_cgpa is null or u.cgpa>=result.minimum_cgpa)
  and not exists(select 1 from public.team_members m where m.team_id=p_team_id and m.user_id=u.user_id)
  and (select count(*) from public.team_members m where m.team_id=p_team_id)<t.capacity
  and (cardinality(result.skills)=0 or exists (
    select 1 from public.user_skills us join public.skills s on s.id=us.skill_id where us.user_id=u.user_id
      and lower(s.name) in (select lower(unnest(result.skills)))))
  order by u.user_id limit 20
  loop perform private.notify(candidate,'team','Urgent recruitment: '||t.name,result.title,p_team_id,'discover',true); end loop;
  return result;
end; $$;
create function public.close_emergency(p_emergency_id uuid) returns public.emergency_requests language plpgsql security definer set search_path='' as $$
declare result public.emergency_requests; tid uuid;
begin
  select team_id into tid from public.emergency_requests where id=p_emergency_id;
  if not found then raise exception 'Emergency request not found' using errcode='P0002'; end if;
  perform private.lock_team(tid); perform private.require_manager(tid);
  update public.emergency_requests set status='closed' where id=p_emergency_id returning * into result;
  return result;
end; $$;

-- All recruitment and membership transitions take the same team-row lock.
create function private.check_recruitment(p_team_id uuid,p_user_id uuid,p_requirement_id uuid,p_emergency_id uuid) returns void
language plpgsql set search_path='' as $$
declare minimum numeric; candidate_cgpa numeric;
begin
  if p_requirement_id is not null and p_emergency_id is not null then
    raise exception 'Choose a requirement OR emergency request' using errcode='22023';
  end if;
  if p_requirement_id is not null then
    select minimum_cgpa into minimum from public.team_requirements
      where id=p_requirement_id and team_id=p_team_id and is_open and slots>0 and (deadline is null or deadline>now()) for update;
    if not found then raise exception 'Requirement is closed or does not belong to this team' using errcode='23514'; end if;
  elsif p_emergency_id is not null then
    select minimum_cgpa into minimum from public.emergency_requests
      where id=p_emergency_id and team_id=p_team_id and status='open' and slots>0 and deadline>now() for update;
    if not found then raise exception 'Emergency request is closed or does not belong to this team' using errcode='23514'; end if;
  end if;
  if minimum is not null then
    select cgpa into candidate_cgpa from public.users where user_id=p_user_id;
    if candidate_cgpa is null or candidate_cgpa<minimum then
      raise exception 'Candidate does not satisfy minimum CGPA' using errcode='23514';
    end if;
  end if;
end; $$;
create function private.add_member(p_team_id uuid,p_user_id uuid,p_requirement_id uuid,p_emergency_id uuid) returns void language plpgsql set search_path='' as $$
begin
  perform private.check_recruitment(p_team_id,p_user_id,p_requirement_id,p_emergency_id);
  insert into public.team_members(team_id,user_id,role) values(p_team_id,p_user_id,'member');
  if p_requirement_id is not null then
    update public.team_requirements set slots=slots-1,is_open=slots>1 where id=p_requirement_id;
  elsif p_emergency_id is not null then
    update public.emergency_requests set slots=slots-1,status=case when slots=1 then 'filled' else status end where id=p_emergency_id;
  end if;
  perform private.activity(p_team_id,'member_joined','New member joined');
  perform private.notify_team(p_team_id,'team','New member joined','A new member joined the team.','my-teams');
end; $$;

create function public.request_to_join(p_team_id uuid,p_fields jsonb default '{}'::jsonb) returns public.applications language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.actor(); t public.teams; result public.applications; rid uuid; eid uuid;
begin
  t:=private.lock_team(p_team_id);
  perform private.check_fields(p_fields,array['message','requirement_id','emergency_id']);
  rid:=nullif(p_fields->>'requirement_id','')::uuid;
  eid:=nullif(p_fields->>'emergency_id','')::uuid;
  if private.team_role(p_team_id,uid) is not null then raise exception 'Already a member' using errcode='23505'; end if;
  if not t.is_recruiting then raise exception 'Team is not recruiting' using errcode='23514'; end if;
  if (select count(*) from public.team_members where team_id=p_team_id)>=t.capacity then raise exception 'Team is full' using errcode='23514'; end if;
  perform private.check_recruitment(p_team_id,uid,rid,eid);
  if exists(select 1 from public.applications where team_id=p_team_id and user_id=uid and status='pending') then
    raise exception 'Already have a pending application' using errcode='23505';
  end if;
  if length(p_fields->>'message')>1000 then raise exception 'Message exceeds 1000 characters' using errcode='22023'; end if;
  insert into public.applications(team_id,user_id,requirement_id,emergency_id,message)
  values(p_team_id,uid,rid,eid,p_fields->>'message')
  on conflict(team_id,user_id) do update set requirement_id=excluded.requirement_id,emergency_id=excluded.emergency_id,
    message=excluded.message,status='pending',decided_by=null,created_at=now()
  returning * into result;
  perform private.notify_team(p_team_id,'application','New join request','A candidate wants to join '||t.name,'my-teams',true);
  return result;
end; $$;
create function public.respond_to_join_request(p_request_id uuid,p_accept boolean) returns public.applications language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.actor(); result public.applications; tid uuid; t public.teams;
begin
  select team_id into tid from public.applications where id=p_request_id;
  if not found then raise exception 'Application not found' using errcode='P0002'; end if;
  t:=private.lock_team(tid); perform private.require_manager(tid);
  select * into result from public.applications where id=p_request_id for update;
  if not found then raise exception 'Application not found' using errcode='P0002'; end if;
  if result.status<>'pending' or p_accept is null then raise exception 'Application is not pending' using errcode='23514'; end if;
  if p_accept then
    perform private.add_member(tid,result.user_id,result.requirement_id,result.emergency_id);
    update public.invitations set status='revoked' where team_id=tid and user_id=result.user_id and status='pending';
  end if;
  update public.applications set status=case when p_accept then 'accepted' else 'rejected' end,decided_by=uid where id=p_request_id returning * into result;
  perform private.notify(result.user_id,'application',case when p_accept then 'Join request accepted' else 'Join request rejected' end,t.name,tid,'my-teams');
  return result;
end; $$;
create function public.withdraw_join_request(p_request_id uuid) returns public.applications language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.actor(); result public.applications; tid uuid;
begin
  select team_id into tid from public.applications where id=p_request_id and user_id=uid;
  if not found then raise exception 'Application not found' using errcode='P0002'; end if;
  perform private.lock_team(tid);
  update public.applications set status='withdrawn' where id=p_request_id and user_id=uid and status='pending' returning * into result;
  if not found then raise exception 'Application is not pending' using errcode='23514'; end if;
  return result;
end; $$;

create function public.invite_team_member(p_team_id uuid,p_fields jsonb) returns public.invitations language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.actor(); t public.teams; result public.invitations; target uuid; rid uuid;
begin
  t:=private.lock_team(p_team_id); perform private.require_manager(p_team_id);
  perform private.check_fields(p_fields,array['user_id','message','requirement_id']);
  target:=(p_fields->>'user_id')::uuid;
  rid:=nullif(p_fields->>'requirement_id','')::uuid;
  if target is null or target=uid then raise exception 'Choose another candidate' using errcode='22023'; end if;
  if not exists(select 1 from public.users u where u.user_id=target and (u.is_discoverable or exists (
    select 1 from public.applications a where a.team_id=p_team_id and a.user_id=target and a.status='pending'))) then
    raise exception 'Candidate unavailable' using errcode='P0002';
  end if;
  if private.team_role(p_team_id,target) is not null then raise exception 'Already a member' using errcode='23505'; end if;
  if (select count(*) from public.team_members where team_id=p_team_id)>=t.capacity then raise exception 'Team is full' using errcode='23514'; end if;
  perform private.check_recruitment(p_team_id,target,rid,null);
  if exists(select 1 from public.invitations where team_id=p_team_id and user_id=target and status='pending') then raise exception 'Already invited' using errcode='23505'; end if;
  if length(p_fields->>'message')>1000 then raise exception 'Message exceeds 1000 characters' using errcode='22023'; end if;
  insert into public.invitations(team_id,user_id,invited_by,requirement_id,message) values(p_team_id,target,uid,rid,p_fields->>'message')
  on conflict(team_id,user_id) do update set invited_by=uid,requirement_id=excluded.requirement_id,message=excluded.message,status='pending',created_at=now()
  returning * into result;
  perform private.notify(target,'invitation','You were invited to a team',t.name,p_team_id,'my-teams');
  return result;
end; $$;
create function public.respond_to_invitation(p_invitation_id uuid,p_accept boolean) returns public.invitations language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.actor(); result public.invitations; tid uuid; t public.teams;
begin
  select team_id into tid from public.invitations where id=p_invitation_id and user_id=uid;
  if not found then raise exception 'Invitation not found' using errcode='P0002'; end if;
  t:=private.lock_team(tid);
  select * into result from public.invitations where id=p_invitation_id and user_id=uid for update;
  if not found or result.status<>'pending' or p_accept is null then raise exception 'Invitation is not pending' using errcode='23514'; end if;
  if p_accept then
    perform private.add_member(tid,uid,result.requirement_id,null);
    update public.applications set status='withdrawn' where team_id=tid and user_id=uid and status='pending';
  end if;
  update public.invitations set status=case when p_accept then 'accepted' else 'declined' end where id=p_invitation_id returning * into result;
  perform private.notify(result.invited_by,'invitation',case when p_accept then 'Invitation accepted' else 'Invitation declined' end,t.name,tid,'my-teams');
  return result;
end; $$;
create function public.revoke_invitation(p_invitation_id uuid) returns public.invitations language plpgsql security definer set search_path='' as $$
declare result public.invitations; tid uuid;
begin
  select team_id into tid from public.invitations where id=p_invitation_id;
  if not found then raise exception 'Invitation not found' using errcode='P0002'; end if;
  perform private.lock_team(tid); perform private.require_manager(tid);
  update public.invitations set status='revoked' where id=p_invitation_id and status='pending' returning * into result;
  if not found then raise exception 'Invitation is not pending' using errcode='23514'; end if;
  return result;
end; $$;

-- Collaboration. Assignees can only update status; creator & managers can edit.
create function public.create_task(p_team_id uuid,p_fields jsonb) returns public.tasks language plpgsql security definer set search_path='' as $$
declare result public.tasks; uid uuid:=private.actor(); assignee uuid;
begin
  perform private.lock_team(p_team_id); perform private.require_member(p_team_id);
  perform private.check_fields(p_fields,array['title','description','assignee_id','priority','due_date']);
  assignee:=nullif(p_fields->>'assignee_id','')::uuid;
  if assignee is not null and private.team_role(p_team_id,assignee) is null then raise exception 'Assignee is not a team member' using errcode='22023'; end if;
  if length(p_fields->>'description')>5000 then raise exception 'Description exceeds 5000 characters' using errcode='22023'; end if;
  insert into public.tasks(team_id,title,description,assignee_id,created_by,priority,due_date)
  values(p_team_id,btrim(p_fields->>'title'),p_fields->>'description',assignee,uid,coalesce(p_fields->>'priority','medium'),nullif(p_fields->>'due_date','')::date)
  returning * into result;
  if assignee is distinct from uid then perform private.notify(assignee,'task','Task assigned',result.title,p_team_id,'workspace'); end if;
  perform private.activity(p_team_id,'task_created',result.title);
  return result;
end; $$;

create function public.update_task(p_task_id uuid,p_fields jsonb) returns public.tasks language plpgsql security definer set search_path='' as $$
declare result public.tasks; previous public.tasks; uid uuid:=private.actor(); tid uuid; actor_role text; assignee uuid;
begin
  select team_id into tid from public.tasks where id=p_task_id;
  if not found then raise exception 'Task not found' using errcode='P0002'; end if;
  perform private.lock_team(tid); actor_role:=private.require_member(tid);
  select * into previous from public.tasks where id=p_task_id for update;
  if not found then raise exception 'Task not found' using errcode='P0002'; end if;
  perform private.check_fields(p_fields,array['title','description','assignee_id','priority','due_date','status']);
  if actor_role not in('owner','admin') and previous.created_by is distinct from uid then
    if previous.assignee_id is distinct from uid or p_fields-array['status']<>'{}'::jsonb then
      raise exception 'Only task creator or manager may edit; assignees may update status' using errcode='42501';
    end if;
  end if;
  assignee:=case when p_fields?'assignee_id' then nullif(p_fields->>'assignee_id','')::uuid else previous.assignee_id end;
  if assignee is not null and private.team_role(tid,assignee) is null then raise exception 'Assignee is not a member' using errcode='22023'; end if;
  if length(p_fields->>'description')>5000 then raise exception 'Description exceeds 5000 characters' using errcode='22023'; end if;
  update public.tasks t set
    title=case when p_fields?'title' then btrim(p_fields->>'title') else t.title end,
    description=case when p_fields?'description' then p_fields->>'description' else t.description end,
    assignee_id=assignee,
    priority=case when p_fields?'priority' then p_fields->>'priority' else t.priority end,
    due_date=case when p_fields?'due_date' then nullif(p_fields->>'due_date','')::date else t.due_date end,
    status=case when p_fields?'status' then p_fields->>'status' else t.status end,
    completed_at=case when p_fields?'status' then case when p_fields->>'status'='done' then coalesce(t.completed_at,now()) else null end else t.completed_at end
  where id=p_task_id returning * into result;
  if result.assignee_id is distinct from previous.assignee_id and result.assignee_id is distinct from uid then
    perform private.notify(result.assignee_id,'task','Task assigned',result.title,tid,'workspace');
  end if;
  if result.status is distinct from previous.status then
    perform private.activity(tid,'task_status',result.title||': '||result.status);
    if result.created_by is distinct from uid then perform private.notify(result.created_by,'task','Task status changed',result.title||': '||result.status,tid,'workspace'); end if;
    if result.assignee_id is distinct from uid and result.assignee_id is distinct from result.created_by then
      perform private.notify(result.assignee_id,'task','Task status changed',result.title||': '||result.status,tid,'workspace'); end if;
  else
    perform private.activity(tid,'task_updated',result.title);
  end if;
  return result;
end; $$;
create function public.delete_task(p_task_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare result public.tasks; uid uuid:=private.actor(); tid uuid; actor_role text;
begin
  select team_id into tid from public.tasks where id=p_task_id;
  if not found then raise exception 'Task not found' using errcode='P0002'; end if;
  perform private.lock_team(tid); actor_role:=private.require_member(tid);
  select * into result from public.tasks where id=p_task_id for update;
  if not found then raise exception 'Task not found' using errcode='P0002'; end if;
  if actor_role not in('owner','admin') and result.created_by is distinct from uid then raise exception 'Only task creator or manager may delete' using errcode='42501'; end if;
  delete from public.tasks where id=p_task_id;
  perform private.activity(tid,'task_deleted',result.title);
end; $$;

alter table public.poll_options add column position int not null default 0 check(position>=0);
create function public.create_poll(p_team_id uuid,p_question text,p_options text[],p_deadline timestamptz default null)
returns public.polls language plpgsql security definer set search_path='' as $$
declare result public.polls; uid uuid:=private.actor();
begin
  perform private.lock_team(p_team_id); perform private.require_member(p_team_id);
  if p_options is null or cardinality(p_options) not between 2 and 8
    or exists(select 1 from unnest(p_options) x where x is null or length(btrim(x)) not between 1 and 150)
    or (select count(distinct lower(btrim(x))) from unnest(p_options) x)<>cardinality(p_options)
  then raise exception 'Provide 2–8 unique options of 1–150 characters' using errcode='22023'; end if;
  if p_deadline is not null and p_deadline<=now() then raise exception 'Choose a future deadline' using errcode='22023'; end if;
  insert into public.polls(team_id,question,created_by,closes_at) values(p_team_id,btrim(p_question),uid,p_deadline) returning * into result;
  insert into public.poll_options(poll_id,label,position)
    select result.id,btrim(o),ord::int from unnest(p_options) with ordinality as x(o,ord);
  perform private.activity(p_team_id,'poll_created',result.question);
  perform private.notify_team(p_team_id,'poll','New team poll',result.question,'workspace');
  return result;
end; $$;
create function public.cast_vote(p_poll_id uuid,p_option_id uuid) returns public.poll_votes language plpgsql security definer set search_path='' as $$
declare result public.poll_votes; p public.polls; uid uuid:=private.actor(); tid uuid;
begin
  select team_id into tid from public.polls where id=p_poll_id;
  if not found then raise exception 'Poll not found' using errcode='P0002'; end if;
  perform private.lock_team(tid); perform private.require_member(tid);
  select * into p from public.polls where id=p_poll_id for update;
  if not found then raise exception 'Poll not found' using errcode='P0002'; end if;
  if p.status<>'open' or (p.closes_at is not null and p.closes_at<=clock_timestamp()) then raise exception 'Poll is closed' using errcode='23514'; end if;
  if not exists(select 1 from public.poll_options where id=p_option_id and poll_id=p_poll_id) then raise exception 'Option not in this poll' using errcode='22023'; end if;
  insert into public.poll_votes(poll_id,user_id,option_id) values(p_poll_id,uid,p_option_id)
  on conflict(poll_id,user_id) do update set option_id=excluded.option_id,voted_at=clock_timestamp()
  returning * into result;
  return result;
end; $$;
create function public.poll_results(p_poll_id uuid) returns table(option_id uuid,votes bigint) language plpgsql stable security definer set search_path='' as $$
declare tid uuid;
begin
  select team_id into tid from public.polls where id=p_poll_id;
  if not found then raise exception 'Poll not found' using errcode='P0002'; end if;
  perform private.require_member(tid);
  return query select o.id,count(v.user_id) from public.poll_options o
    left join public.poll_votes v on v.option_id=o.id and v.poll_id=o.poll_id where o.poll_id=p_poll_id group by o.id,o.position order by o.position,o.id;
end; $$;
create function public.close_poll(p_poll_id uuid) returns public.polls language plpgsql security definer set search_path='' as $$
declare result public.polls; uid uuid:=private.actor(); tid uuid; actor_role text;
begin
  select team_id into tid from public.polls where id=p_poll_id;
  if not found then raise exception 'Poll not found' using errcode='P0002'; end if;
  perform private.lock_team(tid); actor_role:=private.require_member(tid);
  select * into result from public.polls where id=p_poll_id;
  if not found then raise exception 'Poll not found' using errcode='P0002'; end if;
  if actor_role not in('owner','admin') and result.created_by is distinct from uid then raise exception 'Only poll creator or manager may close' using errcode='42501'; end if;
  update public.polls set status='closed' where id=p_poll_id returning * into result;
  perform private.activity(tid,'poll_closed',result.question);
  return result;
end; $$;

create function public.create_announcement(p_team_id uuid,p_title text,p_body text) returns public.announcements
language plpgsql security definer set search_path='' as $$
declare result public.announcements; uid uuid:=private.actor();
begin
  perform private.lock_team(p_team_id); perform private.require_manager(p_team_id);
  if length(p_body)>5000 then raise exception 'Announcement exceeds 5000 characters' using errcode='22023'; end if;
  insert into public.announcements(team_id,author_id,title,body) values(p_team_id,uid,btrim(p_title),btrim(p_body)) returning * into result;
  perform private.activity(p_team_id,'announcement_created',result.title);
  perform private.notify_team(p_team_id,'announcement','Team announcement',result.title,'workspace');
  return result;
end; $$;
create function public.delete_announcement(p_announcement_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare tid uuid;
begin
  select team_id into tid from public.announcements where id=p_announcement_id;
  if not found then raise exception 'Announcement not found' using errcode='P0002'; end if;
  perform private.lock_team(tid); perform private.require_manager(tid);
  delete from public.announcements where id=p_announcement_id;
  perform private.activity(tid,'announcement_deleted','Announcement deleted');
end; $$;
create function public.mark_all_notifications_read() returns int language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.actor(); changed int;
begin
  update public.notifications set is_read=true where user_id=uid and not is_read;
  get diagnostics changed=row_count;
  return changed;
end; $$;

-- Fail closed before the next migration grants table access; only named public RPCs are exposed.
do $schema_acl$
declare t text; f record;
begin
  foreach t in array array['users','skills','user_skills','user_interests','user_projects','notification_prefs','teams','team_skills','team_members','team_requirements','emergency_requests','applications','invitations','tasks','polls','poll_options','poll_votes','announcements','activity_log','notifications'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
  end loop;
  for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname=any(array['ensure_skills','update_my_profile','create_team','update_team','delete_team',
      'leave_team','transfer_team_leadership','update_team_member','remove_team_member','create_requirement','update_requirement','delete_requirement',
      'create_emergency','close_emergency','request_to_join','respond_to_join_request','withdraw_join_request','invite_team_member','respond_to_invitation',
      'revoke_invitation','create_task','update_task','delete_task','create_poll','cast_vote','poll_results','close_poll','create_announcement','delete_announcement','mark_all_notifications_read'])
  loop
    execute format('revoke all on function %s from public, anon, authenticated',f.signature);
    execute format('grant execute on function %s to authenticated',f.signature);
  end loop;
end
$schema_acl$;
revoke all on all functions in schema private from public,anon,authenticated;

-- === 202612170002_security.sql ===
-- TeamForge: authorization boundary. Apply after 202612170001_schema.sql.
-- The UI uses the authenticated/anon Supabase roles, never service_role.
-- All state-changing team/collaboration operations go through the checked RPCs
-- in the schema migration; this file intentionally grants no direct writes
-- to those tables.

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

-- SECURITY DEFINER predicates avoid circular RLS (team_members referring to
-- itself, profiles referring to applicants, etc.).  Every predicate binds
-- its actor to the JWT, never accepts a caller-supplied acting user id.
-- Keep private out of the exposed schema list in the Supabase API settings.
CREATE FUNCTION private.rls_is_member(p_team_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.team_members AS m
    WHERE m.team_id = p_team_id AND m.user_id = (SELECT auth.uid())
  );
$$;

CREATE FUNCTION private.rls_is_manager(p_team_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.team_members AS m
    WHERE m.team_id = p_team_id
      AND m.user_id = (SELECT auth.uid())
      AND m.role IN ('owner', 'admin')
  );
$$;

-- A private (non-discoverable) profile can be viewed by its owner, teammates
-- and managers of a team with a pending application/invitation involving
-- that person. Recruiters must be able to review applications they receive.
-- Request participants can also view the relevant manager/inviter identity.
-- There is no email/password in these public profile tables.
CREATE FUNCTION private.rls_can_read_profile(p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (SELECT auth.uid()) IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.users AS u
    WHERE u.user_id = p_user_id AND (
      u.user_id = (SELECT auth.uid())
      OR u.is_discoverable
      OR EXISTS (
        SELECT 1 FROM public.team_members AS mine
        JOIN public.team_members AS theirs ON theirs.team_id = mine.team_id
        WHERE mine.user_id = (SELECT auth.uid())
          AND theirs.user_id = u.user_id
      )
      OR EXISTS (
        SELECT 1 FROM public.applications AS a
        JOIN public.team_members AS manager ON manager.team_id = a.team_id
        WHERE manager.role IN ('owner','admin') AND a.status = 'pending'
          AND (
            (a.user_id = u.user_id AND manager.user_id = (SELECT auth.uid()))
            OR (a.user_id = (SELECT auth.uid()) AND manager.user_id = u.user_id)
          )
      )
      OR EXISTS (
        SELECT 1 FROM public.invitations AS i
        JOIN public.team_members AS manager ON manager.team_id = i.team_id
        WHERE manager.role IN ('owner','admin') AND i.status = 'pending'
          AND (
            (i.user_id = u.user_id AND manager.user_id = (SELECT auth.uid()))
            OR (i.user_id = (SELECT auth.uid()) AND manager.user_id = u.user_id)
          )
      )
    )
  );
$$;

CREATE FUNCTION private.rls_can_view_avatar(p_path text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users AS u
    WHERE p_path ~ '^[^/]+/[^/]+$'
      AND split_part(p_path,'/',2) NOT IN ('.','..')
      AND u.user_id::text = (storage.foldername(p_path))[1]
      AND private.rls_can_read_profile(u.user_id)
  );
$$;

REVOKE ALL ON FUNCTION private.rls_is_member(uuid),
  private.rls_is_manager(uuid), private.rls_can_read_profile(uuid),
  private.rls_can_view_avatar(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.rls_is_member(uuid),
  private.rls_is_manager(uuid), private.rls_can_read_profile(uuid),
  private.rls_can_view_avatar(text) TO authenticated;

-- Explicit grants: Supabase can automatically grant broad table access when
-- creating public tables. Revoke those defaults for all TeamForge tables.
REVOKE ALL PRIVILEGES ON TABLE public.users, public.skills,
  public.user_skills, public.user_interests, public.user_projects,
  public.notification_prefs, public.teams, public.team_skills,
  public.team_members, public.team_requirements, public.emergency_requests,
  public.applications, public.invitations, public.tasks, public.polls,
  public.poll_options, public.poll_votes, public.announcements,
  public.activity_log, public.notifications FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.users, public.skills,
  public.user_skills, public.user_interests, public.user_projects,
  public.notification_prefs, public.teams, public.team_skills,
  public.team_members, public.team_requirements, public.emergency_requests,
  public.applications, public.invitations, public.tasks, public.polls,
  public.poll_options, public.poll_votes, public.announcements,
  public.activity_log, public.notifications TO authenticated;

-- No direct profile insert/delete: profiles are created/removed alongside
-- auth.users. Never allow a client to UPDATE a primary key, role, or timestamp.
-- Trusted server-only service_role is needed by the explicit development seed
-- and the account-deletion Edge Function. It BYPASSES RLS by design; its key
-- must never reach Vite or another client.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.users, public.skills,
  public.user_skills, public.user_interests, public.user_projects,
  public.notification_prefs, public.teams, public.team_skills,
  public.team_members, public.team_requirements, public.emergency_requests,
  public.applications, public.invitations, public.tasks, public.polls,
  public.poll_options, public.poll_votes, public.announcements,
  public.activity_log, public.notifications TO service_role;

GRANT UPDATE (name, username, course, location, bio, github_url, linkedin_url,
  portfolio_url, experience_level, exp_yrs, achievements, preferred_events,
  availability, is_discoverable, cgpa, leetcode_id, college,
  semester, profile_photo) ON TABLE public.users TO authenticated;
-- The following rows are self-managed. Explicit grants also permit an upsert
-- of an owned row; RLS checks both the old and new ownership.
GRANT INSERT, UPDATE, DELETE ON TABLE public.user_skills, public.user_interests,
  public.notification_prefs TO authenticated;
GRANT INSERT (user_id, title, description, project_url),
  UPDATE (title, description, project_url), DELETE ON TABLE public.user_projects TO authenticated;
GRANT UPDATE (is_read), DELETE ON TABLE public.notifications TO authenticated;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_interests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emergency_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.poll_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.poll_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- Profile discovery (authenticated only).
CREATE POLICY users_read_visible ON public.users FOR SELECT TO authenticated
  USING (private.rls_can_read_profile(user_id));
CREATE POLICY users_update_self ON public.users FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (
      profile_photo IS NULL
      OR (
        position('/' in profile_photo) > 0
        AND split_part(profile_photo, '/', 1) = (SELECT auth.uid())::text
      )
    )
  );

CREATE POLICY skills_read ON public.skills FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);

CREATE POLICY user_skills_read_visible ON public.user_skills FOR SELECT TO authenticated
  USING (private.rls_can_read_profile(user_id));
CREATE POLICY user_skills_insert_self ON public.user_skills FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY user_skills_update_self ON public.user_skills FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY user_skills_delete_self ON public.user_skills FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY user_interests_read_visible ON public.user_interests FOR SELECT TO authenticated
  USING (private.rls_can_read_profile(user_id));
CREATE POLICY user_interests_insert_self ON public.user_interests FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY user_interests_update_self ON public.user_interests FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY user_interests_delete_self ON public.user_interests FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY user_projects_read_visible ON public.user_projects FOR SELECT TO authenticated
  USING (private.rls_can_read_profile(user_id));
CREATE POLICY user_projects_insert_self ON public.user_projects FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY user_projects_update_self ON public.user_projects FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY user_projects_delete_self ON public.user_projects FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY prefs_self ON public.notification_prefs FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));

-- Team directory, requirements and roster are intentionally visible to
-- signed-in users, preserving team discovery. Personal hidden profiles stay
-- hidden under users_read_visible even if the directory roster lists IDs.
CREATE POLICY teams_directory ON public.teams FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY team_skills_directory ON public.team_skills FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY team_members_directory ON public.team_members FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY team_requirements_directory ON public.team_requirements FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY emergencies_directory ON public.emergency_requests FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);

-- Applications/invitations are private to the affected individual and the
-- current team managers (owners/admins). No other team members see messages.
CREATE POLICY applications_participants ON public.applications FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR private.rls_is_manager(team_id));
CREATE POLICY invitations_participants ON public.invitations FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR private.rls_is_manager(team_id));

-- Workspace and activity data never appear in the public team directory.
CREATE POLICY tasks_member ON public.tasks FOR SELECT TO authenticated
  USING (private.rls_is_member(team_id));
CREATE POLICY polls_member ON public.polls FOR SELECT TO authenticated
  USING (private.rls_is_member(team_id));
CREATE POLICY poll_options_member ON public.poll_options FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.polls AS p WHERE p.id = poll_options.poll_id
  ));
-- Only see one's own ballot. Poll totals are returned by a checked aggregate
-- RPC rather than exposing the individual votes of other members.
CREATE POLICY poll_votes_self ON public.poll_votes FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.polls AS p WHERE p.id = poll_votes.poll_id)
  );
CREATE POLICY announcements_member ON public.announcements FOR SELECT TO authenticated
  USING (private.rls_is_member(team_id));
CREATE POLICY activity_member ON public.activity_log FOR SELECT TO authenticated
  USING (private.rls_is_member(team_id));

-- A user cannot create fake notifications, change content, or reassign
-- recipients. Only the read flag and delete are allowed; the DB writes them.
CREATE POLICY notifications_self_select ON public.notifications FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY notifications_self_update ON public.notifications FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY notifications_self_delete ON public.notifications FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- Private profile picture bucket. The prefix is the authenticated account
-- UUID, never a mutable username. Verify pre-existing bucket config rather
-- than silently altering a potentially unrelated bucket.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('profile-pictures', 'profile-pictures', false, 5242880,
        ARRAY['image/jpeg','image/png','image/webp','image/gif'])
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id='profile-pictures' AND name='profile-pictures' AND NOT public
      AND file_size_limit=5242880
      AND allowed_mime_types @> ARRAY['image/jpeg','image/png','image/webp','image/gif']::text[]
      AND allowed_mime_types <@ ARRAY['image/jpeg','image/png','image/webp','image/gif']::text[]
  ) THEN
    RAISE EXCEPTION 'Existing profile-pictures bucket has incompatible access, size, or MIME settings; review before importing.';
  END IF;
END;
$$;

CREATE POLICY teamforge_avatar_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'profile-pictures' AND private.rls_can_view_avatar(name));
CREATE POLICY teamforge_avatar_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'profile-pictures'
    AND name ~ '^[^/]+/[^/]+$'
    AND split_part(name,'/',2) NOT IN ('.','..')
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
CREATE POLICY teamforge_avatar_update ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'profile-pictures'
    AND name ~ '^[^/]+/[^/]+$'
    AND split_part(name,'/',2) NOT IN ('.','..')
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'profile-pictures'
    AND name ~ '^[^/]+/[^/]+$'
    AND split_part(name,'/',2) NOT IN ('.','..')
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
CREATE POLICY teamforge_avatar_delete ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'profile-pictures'
    AND name ~ '^[^/]+/[^/]+$'
    AND split_part(name,'/',2) NOT IN ('.','..')
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

-- Guard against unrelated broad storage policies in an existing project.
-- Restrictive policies AND with the project's permissive policies; other
-- buckets remain unaffected. The owner-only restriction cannot be bypassed
-- by a generic permissive policy.
CREATE POLICY teamforge_avatar_anon_guard ON storage.objects AS RESTRICTIVE
  FOR ALL TO anon
  USING (bucket_id <> 'profile-pictures')
  WITH CHECK (bucket_id <> 'profile-pictures');
CREATE POLICY teamforge_avatar_read_guard ON storage.objects AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING (bucket_id <> 'profile-pictures' OR private.rls_can_view_avatar(name));
CREATE POLICY teamforge_avatar_insert_guard ON storage.objects AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id <> 'profile-pictures'
    OR (name ~ '^[^/]+/[^/]+$'
      AND split_part(name,'/',2) NOT IN ('.','..')
      AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)
  );
CREATE POLICY teamforge_avatar_update_guard ON storage.objects AS RESTRICTIVE
  FOR UPDATE TO authenticated
  USING (
    bucket_id <> 'profile-pictures'
    OR (name ~ '^[^/]+/[^/]+$'
      AND split_part(name,'/',2) NOT IN ('.','..')
      AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)
  )
  WITH CHECK (
    bucket_id <> 'profile-pictures'
    OR (name ~ '^[^/]+/[^/]+$'
      AND split_part(name,'/',2) NOT IN ('.','..')
      AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)
  );
CREATE POLICY teamforge_avatar_delete_guard ON storage.objects AS RESTRICTIVE
  FOR DELETE TO authenticated
  USING (
    bucket_id <> 'profile-pictures'
    OR (name ~ '^[^/]+/[^/]+$'
      AND split_part(name,'/',2) NOT IN ('.','..')
      AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)
  );

-- Postgres Changes for the notification bell and private workspace.
-- Subscribe to INSERT/UPDATE events only, filtered by recipient or team.
-- SELECT policies remain the authorization boundary. Keep the default replica
-- identity (never FULL, which could expose old private records). Poll ballots
-- and options are not published; aggregate totals are read on refresh.
DO $$
DECLARE
  target text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN
    FOREACH target IN ARRAY ARRAY['notifications','tasks','polls','announcements','activity_log']
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname='supabase_realtime' AND schemaname='public'
          AND tablename=target
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', target);
      END IF;
    END LOOP;
  END IF;
END;
$$;


COMMIT;
