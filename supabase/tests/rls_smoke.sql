-- TeamForge RLS smoke test. Requires all migrations and a DISPOSABLE dev DB.
-- Run as the migration owner from the SQL Editor or via psql -v ON_ERROR_STOP=1.
-- Fixtures are created inside a transaction and always rolled back on success.
-- Tests exercise anon/authenticated by SET LOCAL ROLE + controlled JWT claims.
-- This checks database authorization, not GoTrue email delivery or HTTP auth.
BEGIN;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users','skills','user_skills','user_interests','user_projects',
    'notification_prefs','teams','team_skills','team_members','team_requirements',
    'emergency_requests','applications','invitations','tasks','polls',
    'poll_options','poll_votes','announcements','activity_log','notifications'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=t AND c.relrowsecurity
    ) THEN
      RAISE EXCEPTION 'RLS missing on %',t;
    END IF;
    IF has_table_privilege('anon',format('public.%I',t),'SELECT') THEN
      RAISE EXCEPTION 'Anonymous direct read granted on %',t;
    END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
    AND table_name='users' AND column_name IN('password','password_hash','email','mail_id'))
  THEN
    RAISE EXCEPTION 'Private credentials/email unexpectedly stored in profiles';
  END IF;
  IF has_table_privilege('authenticated','public.team_members','INSERT')
    OR has_table_privilege('authenticated','public.team_members','UPDATE')
    OR has_table_privilege('authenticated','public.applications','UPDATE')
    OR has_table_privilege('authenticated','public.poll_votes','INSERT')
    OR has_table_privilege('authenticated','public.notifications','INSERT')
    OR has_column_privilege('authenticated','public.notifications','title','UPDATE')
    OR has_column_privilege('authenticated','public.users','role','UPDATE')
    OR NOT has_column_privilege('authenticated','public.notifications','is_read','UPDATE')
  THEN
    RAISE EXCEPTION 'Unexpected direct privilege on protected columns/tables';
  END IF;
  IF has_function_privilege('anon','public.ensure_skills(text[])','EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous execution granted on ensure_skills';
  END IF;
END;
$$;

-- Create five fictional auth accounts with no passwords/sessions. The auth
-- trigger creates the public user + preference rows. These are not loginable
-- seed accounts, are not persistent, and must never be used in production.
INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
VALUES
  ('0f000000-0000-4000-8000-00000000a001','authenticated','authenticated','rls-owner@example.invalid','{}','{"name":"RLS Owner"}'),
  ('0f000000-0000-4000-8000-00000000a002','authenticated','authenticated','rls-member@example.invalid','{}','{"name":"RLS Member"}'),
  ('0f000000-0000-4000-8000-00000000a003','authenticated','authenticated','rls-outside@example.invalid','{}','{"name":"RLS Outsider"}'),
  ('0f000000-0000-4000-8000-00000000a004','authenticated','authenticated','rls-applicant@example.invalid','{}','{"name":"RLS Applicant"}'),
  ('0f000000-0000-4000-8000-00000000a005','authenticated','authenticated','rls-discover@example.invalid','{}','{"name":"RLS Discoverable"}');

UPDATE public.users SET is_discoverable=false WHERE user_id IN (
  '0f000000-0000-4000-8000-00000000a001','0f000000-0000-4000-8000-00000000a002',
  '0f000000-0000-4000-8000-00000000a003','0f000000-0000-4000-8000-00000000a004'
);
INSERT INTO public.teams (id,name,owner_id,capacity) VALUES
 ('0f000000-0000-4000-8000-00000000b001','RLS test team','0f000000-0000-4000-8000-00000000a001',2);
INSERT INTO public.team_members (team_id,user_id,role) VALUES
 ('0f000000-0000-4000-8000-00000000b001','0f000000-0000-4000-8000-00000000a001','owner'),
 ('0f000000-0000-4000-8000-00000000b001','0f000000-0000-4000-8000-00000000a002','member');
INSERT INTO public.applications (team_id,user_id,message) VALUES
 ('0f000000-0000-4000-8000-00000000b001','0f000000-0000-4000-8000-00000000a004','Private application');
INSERT INTO public.tasks (id,team_id,title,created_by,assignee_id) VALUES
 ('0f000000-0000-4000-8000-00000000c001','0f000000-0000-4000-8000-00000000b001','Private task',
  '0f000000-0000-4000-8000-00000000a001','0f000000-0000-4000-8000-00000000a002');
INSERT INTO public.polls (id,team_id,question,created_by) VALUES
 ('0f000000-0000-4000-8000-00000000d001','0f000000-0000-4000-8000-00000000b001','RLS private poll?',
  '0f000000-0000-4000-8000-00000000a001');
INSERT INTO public.poll_options (id,poll_id,label) VALUES
 ('0f000000-0000-4000-8000-00000000e001','0f000000-0000-4000-8000-00000000d001','Yes'),
 ('0f000000-0000-4000-8000-00000000e002','0f000000-0000-4000-8000-00000000d001','No');
INSERT INTO public.poll_votes(poll_id,user_id,option_id) VALUES
 ('0f000000-0000-4000-8000-00000000d001','0f000000-0000-4000-8000-00000000a001','0f000000-0000-4000-8000-00000000e001'),
 ('0f000000-0000-4000-8000-00000000d001','0f000000-0000-4000-8000-00000000a002','0f000000-0000-4000-8000-00000000e002');
INSERT INTO public.notifications(id,user_id,type,title) VALUES
 ('0f000000-0000-4000-8000-00000000f001','0f000000-0000-4000-8000-00000000a001','system','Private owner notification'),
 ('0f000000-0000-4000-8000-00000000f002','0f000000-0000-4000-8000-00000000a003','system','Private outsider notification');

-- Anonymous: no directory reads.
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub','',true);
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
DO $$
BEGIN
  BEGIN
    PERFORM 1 FROM public.teams;
    RAISE EXCEPTION 'Anonymous team directory read succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END; $$;
RESET ROLE;

-- Outsider: directory is accessible, hidden profiles + workspace impossible.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0f000000-0000-4000-8000-00000000a003',true);
SELECT set_config('request.jwt.claims','{"sub":"0f000000-0000-4000-8000-00000000a003","role":"authenticated"}',true);
DO $$
DECLARE affected int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.teams WHERE id='0f000000-0000-4000-8000-00000000b001') THEN
    RAISE EXCEPTION 'Authenticated directory read failed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE user_id='0f000000-0000-4000-8000-00000000a005')
    OR EXISTS (SELECT 1 FROM public.users WHERE user_id='0f000000-0000-4000-8000-00000000a001')
    OR NOT EXISTS (SELECT 1 FROM public.users WHERE user_id='0f000000-0000-4000-8000-00000000a003')
  THEN RAISE EXCEPTION 'Profile discoverability failed'; END IF;
  IF EXISTS(SELECT 1 FROM public.tasks WHERE id='0f000000-0000-4000-8000-00000000c001')
    OR EXISTS(SELECT 1 FROM public.polls WHERE id='0f000000-0000-4000-8000-00000000d001')
    OR EXISTS(SELECT 1 FROM public.poll_options WHERE poll_id='0f000000-0000-4000-8000-00000000d001')
    OR EXISTS(SELECT 1 FROM public.applications WHERE team_id='0f000000-0000-4000-8000-00000000b001')
  THEN RAISE EXCEPTION 'Private workspace or applications exposed to outsider'; END IF;
  IF private.rls_can_view_avatar('0f000000-0000-4000-8000-00000000a001/image.png')
    OR NOT private.rls_can_view_avatar('0f000000-0000-4000-8000-00000000a003/image.png')
  THEN RAISE EXCEPTION 'Avatar visibility mismatch'; END IF;
  UPDATE public.users SET bio='Own edit' WHERE user_id='0f000000-0000-4000-8000-00000000a003';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Own profile edit failed'; END IF;
  UPDATE public.users SET bio='Tamper' WHERE user_id='0f000000-0000-4000-8000-00000000a005';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Other profile write was allowed'; END IF;
  BEGIN
    UPDATE public.users SET profile_photo='0f000000-0000-4000-8000-00000000a001/image.png'
    WHERE user_id='0f000000-0000-4000-8000-00000000a003';
    RAISE EXCEPTION 'Avatar path spoofing succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.users SET role='student' WHERE user_id='0f000000-0000-4000-8000-00000000a003';
    RAISE EXCEPTION 'Role column write succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.team_members(team_id,user_id,role)
    VALUES('0f000000-0000-4000-8000-00000000b001','0f000000-0000-4000-8000-00000000a003','admin');
    RAISE EXCEPTION 'Direct membership insertion succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.notifications SET is_read=true WHERE id='0f000000-0000-4000-8000-00000000f001';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Foreign notification update succeeded'; END IF;
  UPDATE public.notifications SET is_read=true WHERE id='0f000000-0000-4000-8000-00000000f002';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Own notification update failed'; END IF;
  BEGIN
    UPDATE public.notifications SET title='Tampered' WHERE id='0f000000-0000-4000-8000-00000000f002';
    RAISE EXCEPTION 'Notification content update succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.poll_results('0f000000-0000-4000-8000-00000000d001');
    RAISE EXCEPTION 'Outsider poll results access succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END; $$;
RESET ROLE;

-- Ordinary team member: sees collaboration and hidden teammate, not pending
-- applicant details or other users' ballots.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0f000000-0000-4000-8000-00000000a002',true);
SELECT set_config('request.jwt.claims','{"sub":"0f000000-0000-4000-8000-00000000a002","role":"authenticated"}',true);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.tasks WHERE id='0f000000-0000-4000-8000-00000000c001')
    OR NOT EXISTS (SELECT 1 FROM public.users WHERE user_id='0f000000-0000-4000-8000-00000000a001')
    OR EXISTS (SELECT 1 FROM public.users WHERE user_id='0f000000-0000-4000-8000-00000000a004')
    OR EXISTS (SELECT 1 FROM public.applications WHERE team_id='0f000000-0000-4000-8000-00000000b001')
  THEN RAISE EXCEPTION 'Member data visibility mismatch'; END IF;
  IF (SELECT count(*) FROM public.poll_votes WHERE poll_id='0f000000-0000-4000-8000-00000000d001') <> 1
    OR EXISTS (SELECT 1 FROM public.poll_votes WHERE user_id='0f000000-0000-4000-8000-00000000a001')
  THEN RAISE EXCEPTION 'Other ballots exposed or own ballot missing'; END IF;
  IF (SELECT sum(votes) FROM public.poll_results('0f000000-0000-4000-8000-00000000d001')) <> 2 THEN
    RAISE EXCEPTION 'Member poll totals incorrect';
  END IF;
  BEGIN
    UPDATE public.team_members SET role='admin'
    WHERE user_id='0f000000-0000-4000-8000-00000000a002';
    RAISE EXCEPTION 'Direct role escalation succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END; $$;
RESET ROLE;

-- Team owner: sees the private application (not its applicant's email).
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','0f000000-0000-4000-8000-00000000a001',true);
SELECT set_config('request.jwt.claims','{"sub":"0f000000-0000-4000-8000-00000000a001","role":"authenticated"}',true);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.applications WHERE team_id='0f000000-0000-4000-8000-00000000b001')
    OR NOT EXISTS (SELECT 1 FROM public.users WHERE user_id='0f000000-0000-4000-8000-00000000a004')
    OR EXISTS (SELECT 1 FROM public.notifications WHERE id='0f000000-0000-4000-8000-00000000f002')
  THEN RAISE EXCEPTION 'Owner participant visibility mismatch'; END IF;
END; $$;
RESET ROLE;

-- Test never persists accounts or fixtures.
ROLLBACK;
SELECT 'TeamForge RLS smoke assertions passed (fixtures rolled back).' AS result;
