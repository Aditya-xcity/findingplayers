// PostgreSQL WASM smoke test, NOT a hosted Supabase test. Requires @electric-sql/pglite.
// Install in a separate temp folder, then set PGLITE_MODULE to its dist/index.js path.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const moduleSpec = process.env.PGLITE_MODULE;
const { PGlite } = await import(moduleSpec ? pathToFileURL(resolve(moduleSpec)).href : '@electric-sql/pglite');
const db = new PGlite();
try {
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, aud text, role text, email text UNIQUE, raw_app_meta_data jsonb, raw_user_meta_data jsonb);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claim.sub', true),''), nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
    $$;
    GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon,authenticated,service_role;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text NOT NULL,public boolean DEFAULT false,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id),name text NOT NULL);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE FUNCTION storage.foldername(path text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
      SELECT (string_to_array(path, '/'))[1:cardinality(string_to_array(path, '/'))-1]
    $$;
    GRANT USAGE ON SCHEMA storage TO anon,authenticated,service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon,authenticated,service_role;
    CREATE PUBLICATION supabase_realtime;
  `);
  if (process.env.TEAMFORGE_CONSOLIDATED === '1') {
    await db.exec(await readFile(new URL('../setup.sql',import.meta.url),'utf8'));
    console.log('PASS consolidated SQL Editor setup');
  } else {
    for (const migration of ['202612170001_schema.sql','202612170002_security.sql']) {
      await db.exec(await readFile(new URL('../migrations/'+migration,import.meta.url),'utf8'));
      console.log('PASS migration:',migration);
    }
  }
  const result = await db.exec(await readFile(new URL('./rls_smoke.sql',import.meta.url),'utf8'));
  console.log('PASS RLS smoke:',result.at(-1)?.rows?.[0]?.result);
  // Fictional accounts in an ephemeral local database (not GoTrue-authenticated).
  const owner = 'af000000-0000-4000-8000-000000000001';
  const candidate = 'af000000-0000-4000-8000-000000000002';
  const outsider = 'af000000-0000-4000-8000-000000000003';
  const optedOut = 'af000000-0000-4000-8000-000000000004';
  const belowCgpa = 'af000000-0000-4000-8000-000000000005';
  for (const [id, name] of [[owner, 'Smoke Owner'],[candidate,'Smoke Candidate'],[outsider,'Smoke Outsider'],[optedOut,'Smoke Opted Out'],[belowCgpa,'Smoke Below CGPA']])
    await db.query('INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES($1,$2,$3::jsonb)',[id,id+'@example.invalid',JSON.stringify({name})]);
  const as = async id => {
    await db.exec('RESET ROLE; SET ROLE authenticated');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[id,JSON.stringify({sub:id,role:'authenticated'})]);
  };
  const one = async (sql,params=[]) => (await db.query(sql,params)).rows[0];
  const call = async (sql,params=[]) => one('SELECT * FROM '+sql,params);
  const denied = async (sql,params=[],code) => {
    await assert.rejects(() => db.query(sql,params),err => err.code === code,sql);
  };
  const json = JSON.stringify;
  // Auto-profile trigger and atomic profile update, normalized skill rows, preferences.
  await as(candidate);
  assert.equal((await one('SELECT name FROM public.users WHERE user_id=$1',[candidate])).name,'Smoke Candidate');
  await call('public.update_my_profile($1::jsonb)',[json({cgpa:8.5,college:'Smoke College',skills:[{name:'Swift',proficiency:'advanced'}],interests:['iOS']})]);
  assert.equal(Number((await one('SELECT cgpa FROM public.users WHERE user_id=$1',[candidate])).cgpa),8.5);
  assert.equal((await one('SELECT proficiency FROM public.user_skills WHERE user_id=$1',[candidate])).proficiency,'advanced');
  assert.equal((await one('SELECT interest FROM public.user_interests WHERE user_id=$1',[candidate])).interest,'iOS');
  await as(optedOut);
  await call('public.update_my_profile($1::jsonb)',[json({cgpa:9,skills:[{name:'Swift',proficiency:'intermediate'}]})]);
  await db.query('UPDATE public.notification_prefs SET urgent=false WHERE user_id=$1',[optedOut]);
  await as(belowCgpa);
  await call('public.update_my_profile($1::jsonb)',[json({cgpa:5,skills:[{name:'Swift',proficiency:'advanced'}]})]);
  console.log('PASS auth-profile trigger, profile RPC and preferences');
  // Owner creates two teams, recruitment requirements and emergency with eligibility checks.
  await as(owner);
  const team = await call('public.create_team($1::jsonb)',[json({name:'Smoke Team',capacity:2,skills:['Swift'],event_type:'Hackathon'})]);
  const otherTeam = await call('public.create_team($1::jsonb)',[json({name:'Other Team',capacity:2})]);
  const requirement = await call('public.create_requirement($1,$2::jsonb)',[team.id,json({role_title:'Developer',slots:1,minimum_cgpa:7,skills:['Swift']})]);
  const emergency = await call('public.create_emergency($1,$2::jsonb)',[otherTeam.id,json({title:'Need Swift',role_needed:'iOS developer',slots:1,skills:['Swift'],minimum_cgpa:7,deadline:new Date(Date.now()+3600000).toISOString()})]);
  await as(candidate);
  assert.equal((await one("SELECT count(*)::int AS n FROM public.notifications WHERE team_id=$1 AND link_tab='discover'",[otherTeam.id])).n,1);
  await as(optedOut);
  assert.equal((await one("SELECT count(*)::int AS n FROM public.notifications WHERE team_id=$1 AND link_tab='discover'",[otherTeam.id])).n,0);
  await as(belowCgpa);
  assert.equal((await one("SELECT count(*)::int AS n FROM public.notifications WHERE team_id=$1 AND link_tab='discover'",[otherTeam.id])).n,0);
  await denied('SELECT * FROM public.request_to_join($1,$2::jsonb)',[team.id,json({requirement_id:requirement.id})],'23514');
  await denied('SELECT * FROM public.request_to_join($1,$2::jsonb)',[otherTeam.id,json({emergency_id:emergency.id})],'23514');
  console.log('PASS urgent notification matching, opt-out, minimum CGPA constraints');
  // Create competing pending applications, then accept one and reject over-capacity.
  await as(candidate);
  const app = await call('public.request_to_join($1,$2::jsonb)',[team.id,json({requirement_id:requirement.id,message:'Available'})]);
  await denied('SELECT * FROM public.request_to_join($1,$2::jsonb)',[team.id,json({requirement_id:requirement.id})],'23505');
  const emergencyApp = await call('public.request_to_join($1,$2::jsonb)',[otherTeam.id,json({emergency_id:emergency.id})]);
  await as(outsider);
  const competing = await call('public.request_to_join($1,$2::jsonb)',[team.id,json({message:'Apply before full'})]);
  await denied('SELECT * FROM public.respond_to_join_request($1,true)',[app.id],'42501');
  await as(owner);
  assert.equal((await call('public.respond_to_join_request($1,true)',[app.id])).status,'accepted');
  await denied('SELECT * FROM public.respond_to_join_request($1,true)',[competing.id],'23514');
  assert.equal((await one('SELECT status FROM public.applications WHERE id=$1',[competing.id])).status,'pending');
  assert.equal((await call('public.respond_to_join_request($1,false)',[competing.id])).status,'rejected');
  assert.equal((await one('SELECT slots FROM public.team_requirements WHERE id=$1',[requirement.id])).slots,0);
  assert.equal((await call('public.respond_to_join_request($1,true)',[emergencyApp.id])).status,'accepted');
  assert.equal((await one('SELECT status FROM public.emergency_requests WHERE id=$1',[emergency.id])).status,'filled');
  console.log('PASS duplicate application rejection, atomic approval/slot decrement, team capacity, competing request status, multiple teams');
  // Task and poll permissions. Re-voting replaces, rather than duplicates, the ballot.
  await as(owner);
  const task = await call('public.create_task($1,$2::jsonb)',[team.id,json({title:'Smoke task',assignee_id:candidate,priority:'high'})]);
  const poll = await call('public.create_poll($1,$2,$3::text[])',[team.id,'Choose?', ['A','B']]);
  const options = (await db.query('SELECT id FROM public.poll_options WHERE poll_id=$1 ORDER BY position',[poll.id])).rows;
  const poll2 = await call('public.create_poll($1,$2,$3::text[])',[otherTeam.id,'Other?', ['Yes','No']]);
  const optionFromOtherPoll = await one('SELECT id FROM public.poll_options WHERE poll_id=$1 LIMIT 1',[poll2.id]);
  await as(candidate);
  await denied('SELECT * FROM public.update_task($1,$2::jsonb)',[task.id,json({title:'Tamper'})],'42501');
  assert.equal((await call('public.update_task($1,$2::jsonb)',[task.id,json({status:'done'})])).status,'done');
  await denied('SELECT * FROM public.cast_vote($1,$2)',[poll.id,optionFromOtherPoll.id],'22023');
  await call('public.cast_vote($1,$2)',[poll.id,options[0].id]);
  await call('public.cast_vote($1,$2)',[poll.id,options[1].id]);
  assert.equal((await one('SELECT count(*)::int AS n FROM public.poll_votes WHERE poll_id=$1',[poll.id])).n,1);
  assert.equal((await one('SELECT option_id FROM public.poll_votes WHERE poll_id=$1',[poll.id])).option_id,options[1].id);
  await denied('SELECT * FROM public.close_poll($1)',[poll.id],'42501');
  await denied('SELECT * FROM public.update_team_member($1,$2,$3::jsonb)',[team.id,candidate,json({role:'admin'})],'42501');
  await as(outsider);
  await denied('SELECT * FROM public.cast_vote($1,$2)',[poll.id,options[0].id],'42501');
  await denied('SELECT * FROM public.create_task($1,$2::jsonb)',[team.id,json({title:'Intrusion'})],'42501');
  await as(owner);
  await call('public.cast_vote($1,$2)',[poll.id,options[1].id]);
  const totals = (await db.query('SELECT * FROM public.poll_results($1)',[poll.id])).rows;
  assert.equal(Number(totals.find(x=>x.option_id===options[1].id).votes),2);
  await call('public.close_poll($1)',[poll.id]);
  await denied('SELECT * FROM public.cast_vote($1,$2)',[poll.id,options[0].id],'23514');
  console.log('PASS task-level privileges, member-only collaboration, ballot integrity and no double counting, closed poll rejection');
  // Owner transfer and departure preserve both pointer and role.
  await denied('SELECT public.leave_team($1)',[team.id],'23514');
  await call('public.transfer_team_leadership($1,$2)',[team.id,candidate]);
  assert.equal((await one('SELECT owner_id FROM public.teams WHERE id=$1',[team.id])).owner_id,candidate);
  await call('public.leave_team($1)',[team.id]);
  await denied('SELECT * FROM public.update_team($1,$2::jsonb)',[team.id,json({name:'Former owner'})],'42501');
  await as(candidate);
  assert.equal((await one('SELECT role FROM public.team_members WHERE team_id=$1 AND user_id=$2',[team.id,candidate])).role,'owner');
  console.log('PASS ownership transfer, owner departure restrictions and lost privileges');
  // Invitation acceptance, notification read isolation and directory access.
  const invite = await call('public.invite_team_member($1,$2::jsonb)',[team.id,json({user_id:outsider,message:'Invite'})]);
  await as(optedOut);
  await denied('SELECT * FROM public.respond_to_invitation($1,true)',[invite.id],'P0002');
  await as(outsider);
  assert.equal((await call('public.respond_to_invitation($1,true)',[invite.id])).status,'accepted');
  await as(candidate);
  const ann = await call('public.create_announcement($1,$2,$3)',[team.id,'Smoke announcement','Welcome!']);
  await as(outsider);
  assert.equal((await one('SELECT title FROM public.announcements WHERE id=$1',[ann.id])).title,'Smoke announcement');
  await denied('SELECT * FROM public.create_announcement($1,$2,$3)',[team.id,'Tamper','Bad'],'42501');
  assert.ok((await one('SELECT count(*)::int AS n FROM public.notifications WHERE NOT is_read')).n>0);
  await call('public.mark_all_notifications_read()');
  assert.equal((await one('SELECT count(*)::int AS n FROM public.notifications WHERE NOT is_read')).n,0);
  // Account-owned Storage path plus public profile constraints.
  await denied('SELECT * FROM public.update_my_profile($1::jsonb)',[json({github_url:'javascript:alert(1)'})],'23514');
  await denied('SELECT * FROM public.update_my_profile($1::jsonb)',[json({profile_photo:candidate+'/stolen.png'})],'23514');
  await db.query("INSERT INTO storage.objects(bucket_id,name) VALUES ('profile-pictures',$1)",[outsider+'/own.png']);
  await denied("INSERT INTO storage.objects(bucket_id,name) VALUES ('profile-pictures',$1)",[candidate+'/stolen.png'],'42501');
  await as(candidate);
  assert.equal((await one("SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id='profile-pictures' AND name=$1",[outsider+'/own.png'])).n,1);
  assert.equal((await db.query("DELETE FROM storage.objects WHERE name=$1 RETURNING name",[outsider+'/own.png'])).rows.length,0);
  // Create an already-expired privileged fixture to test the deadline check, not simply closing the poll.
  await db.exec('RESET ROLE');
  await db.query("UPDATE public.polls SET closes_at=clock_timestamp()-interval '1 second' WHERE id=$1",[poll2.id]);
  await as(candidate);
  await denied('SELECT * FROM public.cast_vote($1,$2)',[poll2.id,optionFromOtherPoll.id],'23514');
  // Explicit service_role grants are required by the seed script and verified as the actual role.
  await db.exec('RESET ROLE; SET ROLE service_role');
  assert.equal((await one('SELECT count(*)::int AS n FROM public.users')).n,5);
  await db.query("UPDATE public.users SET bio='Server seed fixture' WHERE user_id=$1",[owner]);
  await db.exec('RESET ROLE');
  console.log('PASS invitation participant isolation, announcement permissions, notification read, link/photo constraints, Storage ownership, expired poll and service role grants');
  const version=await db.query("SELECT version() AS version");
  console.log('PASS PostgreSQL runtime:',version.rows[0]?.version);
} finally { await db.close(); }
