// Contract adapter for team discovery and membership. Existing pages retain their API shapes;
// all privileged writes use database RPCs, never client-side authorization as a trust boundary.
import { supabase, unwrap } from "./supabase.js";

const USERS = "user_id,name,course,location,bio,availability,experience_level,preferred_events,github_url,college,semester,cgpa,username,profile_photo,is_discoverable";
const CAP = 5000; // matches the previous discovery backend's scoring candidate cap
const PAGE = 500;
const uid = async () => {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session) throw Object.assign(new Error("Please sign in."), { status: 401, code: "unauthorized" });
  return data.session.user.id;
};
const select = (table, fields = "*") => supabase.from(table).select(fields);
const cleanList = value => [...new Set((Array.isArray(value) ? value : String(value || "").split(",")).map(v => String(v).trim()).filter(Boolean))];
const lower = value => String(value ?? "").toLowerCase();
const contains = (value, query) => lower(value).includes(lower(query));
const initial = name => String(name || "?").trim().split(/\s+/).slice(0, 2).map(w => w[0] || "").join("").toUpperCase();
const unique = values => [...new Set(values.filter(Boolean))];
const group = (rows, key) => rows.reduce((out, row) => ((out[row[key]] ||= []).push(row), out), Object.create(null));
const keyed = (rows, key = "id") => new Map(rows.map(row => [row[key], row]));
const userBrief = (id, users) => {
  const u = users.get(id);
  const name = u?.name || "Team member";
  return { id, name, initials: initial(name), profile_photo: u?.profile_photo || null };
};
const teamBrief = t => ({ id: t.id, name: t.name, initials: initial(t.name), event_name: t.event_name, event_type: t.event_type });
const roleOrder = { owner: 0, admin: 1, member: 2 };
const managed = r => r === "owner" || r === "admin";
const recent = (a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")) || String(a.id).localeCompare(String(b.id));
const future = d => d == null || new Date(d).getTime() > Date.now();
const openReq = r => r.is_open && r.slots > 0 && future(r.deadline);
const openEmergency = e => e.status === "open" && e.slots > 0 && future(e.deadline);
const requestLimit = p => Math.min(300, Math.max(1, Number(p.get("limit")) || 300));
const requestOffset = p => Math.max(0, Number(p.get("offset")) || 0);
const finish = (rows, p) => rows.slice(requestOffset(p), requestOffset(p) + requestLimit(p));
const requireFound = (data, name) => {
  if (!data) throw Object.assign(new Error(name + " not found."), { status: 404, code: "not_found" });
  return data;
};

// Cursor size is below the PostgREST row limit. Stable key ordering avoids arbitrary order
// across pages, and batched IN queries avoid large URLs. All reads are constrained by RLS.
async function rows(make, order = ["id"], cap = Infinity) {
  const result = [];
  while (result.length < cap) {
    let query = make();
    for (const item of order) {
      const key = item.startsWith("-") ? item.slice(1) : item;
      query = query.order(key, { ascending: !item.startsWith("-") });
    }
    const amount = Math.min(PAGE, cap - result.length);
    const data = await unwrap(await query.range(result.length, result.length + amount - 1));
    if (!data?.length) break;
    result.push(...data);
    if (data.length < amount) break;
  }
  return result;
}
async function byIds(table, column, values, fields = "*", order = ["id"], filter = q => q) {
  const ids = unique(values);
  const batches = [];
  for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
  const result = [];
  for (let i = 0; i < batches.length; i += 5) {
    const part = await Promise.all(batches.slice(i, i + 5).map(batch =>
      rows(() => filter(select(table, fields).in(column, batch)), order)
    ));
    result.push(...part.flat());
  }
  return result;
}
async function rpc(name, args = {}) {
  const data = await unwrap(await supabase.rpc(name, args));
  // PostgreSQL composite-return RPCs can be encoded as a row or an array of one row.
  return Array.isArray(data) ? (data[0] ?? null) : data;
}
async function one(table, column, value, fields = "*") {
  return await unwrap(await select(table, fields).eq(column, value).maybeSingle());
}
async function userData(ids) {
  const [users, skills, interests] = await Promise.all([
    byIds("users", "user_id", ids, USERS, ["user_id"]),
    byIds("user_skills", "user_id", ids, "user_id,skill_id,proficiency", ["user_id", "skill_id"]),
    byIds("user_interests", "user_id", ids, "user_id,interest", ["user_id", "interest"]),
  ]);
  const names = keyed(await byIds("skills", "id", skills.map(r => r.skill_id), "id,name"));
  return {
    users: keyed(users, "user_id"),
    skills: group(skills.filter(r => names.has(r.skill_id)).map(r => ({ ...r, name: names.get(r.skill_id).name })), "user_id"),
    interests: group(interests, "user_id")
  };
}
function profile(id, info) {
  return {
    ...(info.users.get(id) || {}),
    skills: (info.skills[id] || []).map(r => r.name).sort(),
    proficiency: Object.fromEntries((info.skills[id] || []).map(r => [lower(r.name), r.proficiency])),
    interests: (info.interests[id] || []).map(r => r.interest).sort()
  };
}
async function myMemberships(me) {
  return rows(() => select("team_members").eq("user_id", me), ["team_id", "user_id"]);
}
async function context(teams, me, includeRoster = false) {
  const ids = teams.map(t => t.id);
  const [members, links, requirements, emergency, apps, invitations] = await Promise.all([
    byIds("team_members", "team_id", ids, "*", ["team_id", "user_id"]),
    byIds("team_skills", "team_id", ids, "*", ["team_id", "skill_id"]),
    byIds("team_requirements", "team_id", ids),
    byIds("emergency_requests", "team_id", ids),
    byIds("applications", "team_id", ids, "*", ["id"], q => q.eq("user_id", me)),
    byIds("invitations", "team_id", ids, "*", ["id"], q => q.eq("user_id", me)),
  ]);
  const [users, names] = await Promise.all([
    byIds("users", "user_id", [...teams.map(t => t.owner_id), ...(includeRoster ? members.map(m => m.user_id) : []), ...emergency.map(e => e.created_by)], USERS, ["user_id"]),
    byIds("skills", "id", links.map(r => r.skill_id), "id,name"),
  ]);
  const skillMap = keyed(names);
  return {
    users: keyed(users, "user_id"),
    members: group(members, "team_id"),
    skills: group(links.filter(r => skillMap.has(r.skill_id)).map(r => ({ ...r, name: skillMap.get(r.skill_id).name })), "team_id"),
    requirements: group(requirements, "team_id"), emergency: group(emergency, "team_id"),
    apps: group(apps, "team_id"), invitations: group(invitations, "team_id")
  };
}
const requirement = r => ({ ...r, skills: cleanList(r.skills), is_open: openReq(r) });
function requirementsFor(teamId, c) { return (c.requirements[teamId] || []).filter(openReq); }
function emergenciesFor(teamId, c) { return (c.emergency[teamId] || []).filter(openEmergency); }
function needs(teamId, c) {
  return unique([
    ...(c.skills[teamId] || []).map(r => lower(r.name)),
    ...requirementsFor(teamId, c).flatMap(r => cleanList(r.skills).map(lower)),
    ...emergenciesFor(teamId, c).flatMap(r => cleanList(r.skills).map(lower))
  ]);
}
function cgpaThreshold(teamId, c) {
  const open = [...requirementsFor(teamId, c), ...emergenciesFor(teamId, c)];
  if (!open.length || open.some(r => r.minimum_cgpa == null)) return null;
  return Math.min(...open.map(r => Number(r.minimum_cgpa)));
}

// Transparent score from 0 to 100. Skill overlap 70, matched proficiency 10,
// availability 5, event interest 5, minimum CGPA 5 (optional), education affinity
// 5 (same college 3, same semester 2; optional). Unspecified CGPA/affinity weights
// are excluded from the denominator, not penalized. No stated skill need = 0.
export function compatibility(person, required, eventTypes = [], minimumCgpa = null, counterpart = {}) {
  const needed = unique(required.map(lower));
  if (!needed.length) return { score: 0, reason: "No required skills have been specified." };
  const have = new Set((person.skills || []).map(lower));
  const matched = needed.filter(s => have.has(s));
  const proficiency = { beginner: 1 / 3, intermediate: 2 / 3, advanced: 1 };
  let points = 70 * matched.length / needed.length;
  points += 10 * matched.reduce((sum, name) => sum + (proficiency[lower(person.proficiency?.[name])] || 1 / 3), 0) / needed.length;
  if (person.availability === "available") points += 5;
  const eventText = [person.preferred_events, ...(person.interests || [])].join(" ");
  if (eventTypes.some(e => e && contains(eventText, e))) points += 5;
  let max = 90;
  if (minimumCgpa != null) {
    max += 5;
    if (person.cgpa != null && Number(person.cgpa) >= Number(minimumCgpa)) points += 5;
  }
  if (counterpart.college && person.college) {
    max += 3;
    if (lower(person.college.trim()) === lower(counterpart.college.trim())) points += 3;
  }
  if (counterpart.semester != null && person.semester != null) {
    max += 2;
    if (Number(person.semester) === Number(counterpart.semester)) points += 2;
  }
  return {
    score: Math.max(0, Math.min(100, Math.round(100 * points / max))),
    reason: `${matched.length} of ${needed.length} required skills; skill proficiency, availability and event interests${minimumCgpa != null ? ", minimum CGPA" : ""}${counterpart.college || counterpart.semester != null ? ", college/semester similarity where known" : ""}. Score is a heuristic, not an admission decision.`
  };
}
function summarize(t, c, me, viewerProfile) {
  const memberRows = c.members[t.id] || [];
  const member = memberRows.find(m => m.user_id === me);
  const active = requirementsFor(t.id, c);
  const match = compatibility(viewerProfile || {}, needs(t.id, c), [t.event_type], cgpaThreshold(t.id, c), c.users.get(t.owner_id) || {});
  return {
    ...teamBrief(t), description: t.description, capacity: t.capacity, member_count: memberRows.length,
    open_slots: Math.max(t.capacity - memberRows.length, 0), is_recruiting: t.is_recruiting,
    open_roles: active.reduce((total, r) => total + r.slots, 0),
    skills: (c.skills[t.id] || []).map(r => r.name).sort(), owner: userBrief(t.owner_id, c.users),
    created_at: t.created_at, match_score: match.score, match_reason: match.reason,
    viewer: { is_member: !!member, role: member?.role || null,
      application_status: c.apps[t.id]?.[0]?.status || null, invitation_status: c.invitations[t.id]?.[0]?.status || null }
  };
}
function emergencyShape(e, t, users, apps) {
  return { id: e.id, team: teamBrief(t), title: e.title, role_needed: e.role_needed, skills: cleanList(e.skills),
    slots: e.slots, description: e.description, deadline: e.deadline, status: e.status,
    minimum_cgpa: e.minimum_cgpa, created_by: userBrief(e.created_by, users), created_at: e.created_at,
    viewer: { application_status: apps?.find(r => r.team_id === e.team_id)?.status || null } };
}
function detail(t, c, me) {
  const card = summarize(t, c, me);
  const role = card.viewer.role;
  const members = (c.members[t.id] || []).map(m => ({
    ...userBrief(m.user_id, c.users), role: m.role,
    title: role ? m.title : null, joined_at: role ? m.joined_at : null,
    availability: role ? c.users.get(m.user_id)?.availability || null : null,
  })).sort((a,b) => roleOrder[a.role] - roleOrder[b.role] || String(a.joined_at).localeCompare(String(b.joined_at)));
  return {
    ...card, members, requirements: (c.requirements[t.id] || []).map(requirement),
    emergency: emergenciesFor(t.id, c).map(e => emergencyShape(e,t,c.users,c.apps[t.id])),
    my_role: role, permissions: { can_edit: managed(role), can_manage_members: managed(role), can_delete: role === "owner" }
  };
}
async function teamDetails(teamId, me) {
  const t = requireFound(await one("teams", "id", teamId), "Team");
  return detail(t, await context([t], me, true), me);
}
async function myTeams(me, scope = "all") {
  const memberships = (await myMemberships(me)).filter(m => scope === "all" || (scope === "created" ? m.role === "owner" : m.role !== "owner"));
  const teams = await byIds("teams", "id", memberships.map(m => m.team_id));
  const c = await context(teams, me);
  return teams.map(t => summarize(t,c,me)).sort(recent);
}
function skillFilter(p, skills) {
  const requested = cleanList(p.get("skills")).map(lower);
  return !requested.length || requested.some(s => skills.map(lower).includes(s));
}
async function discoverTeams(me, p) {
  const [mine, ownInfo, candidates] = await Promise.all([
    myMemberships(me), userData([me]),
    rows(() => {
      let q = select("teams");
      if (p.get("event_type")) q = q.eq("event_type", p.get("event_type"));
      if (p.get("availability") === "open") q = q.eq("is_recruiting", true);
      return q;
    }, ["-created_at","id"], CAP)
  ]);
  const joined = new Set(mine.map(m => m.team_id));
  const teams = candidates.filter(t => !joined.has(t.id));
  const c = await context(teams, me);
  const search = p.get("q") || "";
  const role = p.get("role");
  const people = profile(me, ownInfo);
  const cards = teams.map(t => summarize(t, c, me, people)).filter(t =>
    (!search || [t.name,t.event_name,t.description,...needs(t.id,c)].some(value => contains(value,search))) &&
    skillFilter(p, needs(t.id,c)) &&
    (!role || requirementsFor(t.id,c).some(r => contains(r.role_title,role))) &&
    (p.get("availability") !== "open" || t.open_slots > 0) &&
    (p.get("availability") !== "full" || t.open_slots === 0)
  );
  cards.sort((a,b) => (p.get("sort") === "new" ? 0 : b.match_score-a.match_score) || recent(a,b));
  return finish(cards,p);
}
async function discoverMembers(me, p) {
  const [ownInfo, mine, candidates] = await Promise.all([
    userData([me]), myMemberships(me),
    rows(() => {
      let q = select("users", USERS).eq("is_discoverable",true).neq("user_id",me);
      if (p.get("experience")) q = q.eq("experience_level",p.get("experience"));
      if (["1","true"].includes(p.get("available"))) q = q.eq("availability","available");
      if (p.get("min_cgpa") && Number.isFinite(Number(p.get("min_cgpa")))) q = q.gte("cgpa", Number(p.get("min_cgpa")));
      if (p.get("semester") && Number.isInteger(Number(p.get("semester")))) q = q.eq("semester", Number(p.get("semester")));
      return q;
    }, ["name","user_id"], CAP)
  ]);
  const managedTeams = await byIds("teams","id",mine.filter(m=>managed(m.role)).map(m=>m.team_id));
  const [teamContext, info] = await Promise.all([context(managedTeams,me),userData(candidates.map(x=>x.user_id))]);
  const need = unique(managedTeams.flatMap(t=>needs(t.id,teamContext)));
  const events = unique(managedTeams.map(t=>t.event_type));
  const thresholds = managedTeams.map(t=>cgpaThreshold(t.id,teamContext));
  const threshold = thresholds.length && thresholds.every(v=>v!=null) ? Math.min(...thresholds) : null;
  const meProfile = profile(me,ownInfo);
  const result = candidates.map(r => {
    const person = profile(r.user_id, info);
    const match = compatibility(person,need,events,threshold,meProfile);
    return { ...r, id:r.user_id, initials:initial(r.name), skills:person.skills, interests:person.interests, proficiency:person.proficiency,
      match_score: match.score, match_reason:match.reason };
  }).filter(r => (
    (!p.get("q") || [r.name,r.username,r.course,r.bio,r.college,...r.skills,...r.interests].some(x=>contains(x,p.get("q")))) &&
    skillFilter(p,r.skills) &&
    (!p.get("interest") || r.interests.some(x=>contains(x,p.get("interest")))) &&
    (!p.get("college") || contains(r.college,p.get("college"))) &&
    (!p.get("proficiency") || Object.entries(r.proficiency).some(([skill, level]) =>
      level === p.get("proficiency") && (!cleanList(p.get("skills")).length || cleanList(p.get("skills")).map(lower).includes(skill))))
  ));
  result.sort((a,b)=>(p.get("sort")==="name" ? 0 : b.match_score-a.match_score)||lower(a.name).localeCompare(lower(b.name))||a.id.localeCompare(b.id));
  return finish(result,p);
}
async function shapeEmergencies(items, me) {
  const teamIds = unique(items.map(e=>e.team_id));
  const [teams, users, apps] = await Promise.all([
    byIds("teams","id",teamIds),
    byIds("users","user_id",items.map(e=>e.created_by),USERS,["user_id"]),
    byIds("applications","team_id",teamIds,"*",["id"],q=>q.eq("user_id",me))
  ]);
  const teamsMap = keyed(teams), userMap = keyed(users,"user_id");
  return items.filter(e=>teamsMap.has(e.team_id)).map(e=>emergencyShape(e,teamsMap.get(e.team_id),userMap,apps));
}
async function discoverEmergency(me,p,mineOnly = false) {
  const mine = await myMemberships(me);
  let items;
  if (mineOnly) {
    items = await byIds("emergency_requests","team_id",mine.filter(m=>managed(m.role)).map(m=>m.team_id));
  } else {
    const joined = new Set(mine.map(m=>m.team_id));
    items = (await rows(()=>select("emergency_requests").eq("status","open").gt("deadline",new Date().toISOString()), ["deadline","id"],CAP))
      .filter(e=>!joined.has(e.team_id) && openEmergency(e));
  }
  const out = (await shapeEmergencies(items,me)).filter(e=>(
    (!p.get("q") || [e.title,e.role_needed,e.description,e.team.name,...e.skills].some(x=>contains(x,p.get("q")))) && skillFilter(p,e.skills)
  ));
  out.sort((a,b)=>mineOnly?recent(a,b):String(a.deadline).localeCompare(String(b.deadline))||a.id.localeCompare(b.id));
  return mineOnly ? out : finish(out,p);
}
async function shapeApplications(items) {
  const [teams, people, reqs, emergency] = await Promise.all([
    byIds("teams","id",items.map(r=>r.team_id)),
    userData(items.map(r=>r.user_id)),
    byIds("team_requirements","id",items.map(r=>r.requirement_id)),
    byIds("emergency_requests","id",items.map(r=>r.emergency_id))
  ]);
  const teamMap = keyed(teams), reqMap = keyed(reqs), emMap = keyed(emergency);
  return items.filter(r=>teamMap.has(r.team_id)).map(r=>({
    ...r, team:teamBrief(teamMap.get(r.team_id)), applicant:{
      ...userBrief(r.user_id,people.users),course:people.users.get(r.user_id)?.course||null,
      skills:(people.skills[r.user_id]||[]).map(s=>s.name),
      cgpa:people.users.get(r.user_id)?.cgpa ?? null
    }, requirement_title:reqMap.get(r.requirement_id)?.role_title || emMap.get(r.emergency_id)?.role_needed || null
  }));
}
async function shapeInvitations(items) {
  const [teams, users]=await Promise.all([
    byIds("teams","id",items.map(r=>r.team_id)),
    byIds("users","user_id",items.flatMap(r=>[r.user_id,r.invited_by]),USERS,["user_id"])
  ]);
  const teamMap=keyed(teams), userMap=keyed(users,"user_id");
  return items.filter(r=>teamMap.has(r.team_id)).map(r=>({
    ...r, team:teamBrief(teamMap.get(r.team_id)), invited_user:userBrief(r.user_id,userMap), invited_by:userBrief(r.invited_by,userMap)
  }));
}
async function requestRows(table,column,id,p) {
  const items=await rows(()=>{
    let q=select(table).eq(column,id);
    if (p.get("status")) q=q.eq("status",p.get("status"));
    return q;
  },["-created_at","id"]);
  return table==="applications"?shapeApplications(items):shapeInvitations(items);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const apiError = (status, code, message) => Object.assign(new Error(message), { status, code });
function prepareFields(body) {
  const fields = { ...body };
  if ("skills" in fields) fields.skills = cleanList(fields.skills);
  if (fields.deadline) {
    const when = new Date(fields.deadline);
    if (Number.isNaN(when.getTime())) throw apiError(400, "validation_error", "Deadline is not a valid date.");
    fields.deadline = when.toISOString();
  }
  return fields;
}
export async function teamsApi(method, fullPath, body = {}) {
  const [path, query = ""] = fullPath.split("?");
  const p = new URLSearchParams(query);
  // Only claim routes managed here; Workspace/auth/profile adapters handle the others.
  let m;
  // A malformed UUID can never match a row: answer 404 instead of a Postgres 22P02 error.
  const idParts = path.split("/").slice(2).filter((_, i) => i % 2 === 0);
  if (/^\/(teams|applications|invitations|emergency)\/[^/]+/.test(path) && !["mine"].includes(path.split("/")[2]) &&
      idParts.some(id => !UUID.test(id))) throw apiError(404, "not_found", "Not found.");
  if (method==="GET" && path.startsWith("/discover/")) {
    const me=await uid();
    if(path==="/discover/teams") return discoverTeams(me,p);
    if(path==="/discover/members") return discoverMembers(me,p);
    if(path==="/discover/emergency") return discoverEmergency(me,p);
    if(path==="/discover/recommendations") {
      const limit=Math.min(20,Math.max(1,Number(p.get("limit"))||5));
      const [teams,members]=await Promise.all([discoverTeams(me,new URLSearchParams("availability=open")),discoverMembers(me,new URLSearchParams())]);
      return {teams:teams.filter(t=>t.match_score>0).slice(0,limit),members:members.filter(r=>r.match_score>0).slice(0,limit)};
    }
  }
  if (path==="/teams" && method==="POST") {
    const t=await rpc("create_team",{p_fields:prepareFields(body)});
    return teamDetails(t.id,await uid());
  }
  if(path==="/teams/mine" && method==="GET") return myTeams(await uid(),p.get("scope")||"all");
  if(path==="/emergency/mine" && method==="GET") return discoverEmergency(await uid(),p,true);
  if(path==="/applications/mine"&&method==="GET") return requestRows("applications","user_id",await uid(),p);
  if(path==="/invitations/mine"&&method==="GET") return requestRows("invitations","user_id",await uid(),p);
  if((m=path.match(/^\/teams\/([^/]+)$/)) && ["GET","PUT","DELETE"].includes(method)) {
    if(method==="GET") return teamDetails(m[1],await uid());
    if(method==="PUT") { await rpc("update_team",{p_team_id:m[1],p_fields:prepareFields(body)}); return teamDetails(m[1],await uid()); }
    await rpc("delete_team",{p_team_id:m[1]}); return {deleted:true};
  }
  if((m=path.match(/^\/teams\/([^/]+)\/leave$/))&&method==="POST"){await rpc("leave_team",{p_team_id:m[1]});return {left:true};}
  if((m=path.match(/^\/teams\/([^/]+)\/transfer$/))&&method==="POST"){if(!UUID.test(String(body.user_id||"")))throw apiError(400,"validation_error","Choose a team member to transfer ownership to.");await rpc("transfer_team_leadership",{p_team_id:m[1],p_user_id:body.user_id});return teamDetails(m[1],await uid());}
  if((m=path.match(/^\/teams\/([^/]+)\/members$/))&&method==="GET") return (await teamDetails(m[1],await uid())).members;
  if((m=path.match(/^\/teams\/([^/]+)\/members\/([^/]+)$/))) {
    const args={p_team_id:m[1],p_user_id:m[2]};
    if(method==="PATCH") {await rpc("update_team_member",{...args,p_fields:body});return (await teamDetails(m[1],await uid())).members.find(r=>r.id===m[2]);}
    if(method==="DELETE"){await rpc("remove_team_member",args);return {deleted:true};}
  }
  if((m=path.match(/^\/teams\/([^/]+)\/requirements$/))) {
    if(method==="GET") return (await teamDetails(m[1],await uid())).requirements;
    if(method==="POST") return requirement(await rpc("create_requirement",{p_team_id:m[1],p_fields:prepareFields(body)}));
  }
  if((m=path.match(/^\/teams\/([^/]+)\/requirements\/([^/]+)$/))) {
    if(method==="PUT") return requirement(await rpc("update_requirement",{p_requirement_id:m[2],p_fields:prepareFields(body)}));
    if(method==="DELETE"){await rpc("delete_requirement",{p_requirement_id:m[2]});return {deleted:true};}
  }
  if((m=path.match(/^\/teams\/([^/]+)\/emergency$/))&&method==="POST") {
    const item=await rpc("create_emergency",{p_team_id:m[1],p_fields:prepareFields(body)});
    return (await shapeEmergencies([item],await uid()))[0];
  }
  if((m=path.match(/^\/emergency\/([^/]+)\/close$/))&&method==="POST") {
    const item=await rpc("close_emergency",{p_emergency_id:m[1]});
    return (await shapeEmergencies([item],await uid()))[0];
  }
  if((m=path.match(/^\/teams\/([^/]+)\/(applications|invitations)$/))) {
    if(method==="GET") return requestRows(m[2],"team_id",m[1],p);
    if(method==="POST") {
      if(m[2]==="applications") return (await shapeApplications([await rpc("request_to_join",{p_team_id:m[1],p_fields:body})]))[0];
      return (await shapeInvitations([await rpc("invite_team_member",{p_team_id:m[1],p_fields:body})]))[0];
    }
  }
  if((m=path.match(/^\/applications\/([^/]+)\/(accept|reject|withdraw)$/))&&method==="POST") {
    const item = m[2]==="withdraw" ? await rpc("withdraw_join_request",{p_request_id:m[1]}) :
      await rpc("respond_to_join_request",{p_request_id:m[1],p_accept:m[2]==="accept"});
    return (await shapeApplications([item]))[0];
  }
  if((m=path.match(/^\/invitations\/([^/]+)\/(accept|decline|revoke)$/))&&method==="POST") {
    const item=m[2]==="revoke" ? await rpc("revoke_invitation",{p_invitation_id:m[1]}) :
      await rpc("respond_to_invitation",{p_invitation_id:m[1],p_accept:m[2]==="accept"});
    return (await shapeInvitations([item]))[0];
  }
  return undefined;
}
