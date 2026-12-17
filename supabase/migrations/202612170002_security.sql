-- TeamForge: authorization boundary. Apply after 202612170001_schema.sql.
-- The UI uses the authenticated/anon Supabase roles, never service_role.
-- All state-changing team/collaboration operations go through the checked RPCs
-- in the schema migration; this file intentionally grants no direct writes
-- to those tables.
BEGIN;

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
