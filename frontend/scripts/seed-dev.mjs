// Development-only fixture generator. Run from the frontend directory.
// Never bundle this file or its server-side credentials into frontend code.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const skills = [
  ["JavaScript", "Web"], ["TypeScript", "Web"], ["React", "Web"],
  ["HTML", "Web"], ["CSS", "Web"], ["Node.js", "Backend"], ["Python", "Backend"],
  ["Flask", "Backend"], ["Java", "Programming"], ["C", "Programming"],
  ["C++", "Programming"], ["Swift", "Mobile"], ["SwiftUI", "Mobile"],
  ["Kotlin", "Mobile"], ["SQL", "Database"], ["PostgreSQL", "Database"],
  ["Supabase", "Database"], ["Git", "Tools"], ["Docker", "DevOps"],
  ["Figma", "Design"], ["UI/UX", "Design"], ["Data Analysis", "Data"],
  ["Machine Learning", "Data"], ["Testing", "Engineering"], ["Technical Writing", "Other"],
];
const eventTypes = ["Hackathon", "Project", "Competition", "Research"];
const proficiencies = ["beginner", "intermediate", "advanced"];
const teamThemes = [
  "Campus Maps", "Study Circle", "Accessible Web", "Library Lab", "Open Data",
  "Pocket Planner", "Swift Makers", "Code Relay", "Design Studio", "Green Campus",
];
const run = randomBytes(4).toString("hex");
const namespace = `tfseed-${run}`;
const env = process.env;

function guard() {
  if (!process.argv.includes("--confirm-dev-seed") || env.NODE_ENV === "production") {
    throw new Error("Refused. Only run in an isolated development project with --confirm-dev-seed; NODE_ENV cannot be production.");
  }
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY && !env.SUPABASE_SECRET_KEY) {
    throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) in this terminal only.");
  }
  const url = new URL(env.SUPABASE_URL);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      !(local ? ["http:", "https:"].includes(url.protocol) : url.protocol === "https:" && /^[a-z0-9-]+\.supabase\.co$/.test(url.hostname))) {
    throw new Error("Refused. Use a local Supabase URL or a standard HTTPS Supabase project URL (no credentials, path or query).");
  }
  if (env.TEAMFORGE_DEV_TARGET !== url.origin) {
    throw new Error("Set TEAMFORGE_DEV_TARGET to the exact origin of your disposable development project. This is an explicit confirmation, not a production detector.");
  }
  if (!env.TEAMFORGE_DEV_PASSWORD || env.TEAMFORGE_DEV_PASSWORD.length < 16 || !/[a-zA-Z]/.test(env.TEAMFORGE_DEV_PASSWORD) || !/\d/.test(env.TEAMFORGE_DEV_PASSWORD)) {
    throw new Error("Set a unique development-only TEAMFORGE_DEV_PASSWORD of 16+ characters, including a letter and a number.");
  }
  return url.origin;
}
const one = (items, i) => items[i % items.length];
const future = days => new Date(Date.now() + days * 86_400_000).toISOString();
function unwrap(result, action) {
  if (result.error) throw new Error(`${action}: ${result.error.message}`);
  return result.data;
}
async function main() {
  const target = guard();
  const client = createClient(target, env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const insert = async (table, rows, returning = false) => {
    let query = client.from(table).insert(rows);
    if (returning) query = query.select("*");
    return unwrap(await query, `Insert ${table}`);
  };
  // Detect prior/partial seed; no destructive cleanup or overwrite is performed.
  const prior = unwrap(await client.from("users").select("user_id").like("username", "tfseed-%").limit(1), "Check for existing fixture");
  if (prior.length) throw new Error("Fixture profiles already exist. Use a fresh disposable dev project; this script never overwrites or deletes existing accounts.");
  const catalog = unwrap(await client.from("skills").select("id,name").in("name", skills.map(([name]) => name)), "Read skill catalog");
  const byName = new Map(catalog.map(s => [s.name.toLowerCase(), s.id]));
  // Search case-insensitively for missing matches (case-insensitive database uniqueness).
  for (const [name, category] of skills) {
    if (byName.has(name.toLowerCase())) continue;
    const match = unwrap(await client.from("skills").select("id,name").ilike("name", name).limit(1), "Find skill");
    if (match.length) byName.set(name.toLowerCase(), match[0].id);
    else {
      const created = await insert("skills", { name, category }, true);
      byName.set(name.toLowerCase(), created[0].id);
    }
  }
  const userIds = [];
  for (let i = 0; i < 30; i++) {
    const n = String(i + 1).padStart(2, "0");
    const email = `${namespace}-${n}@example.test`;
    const name = `Fictional Student ${n}`;
    const { user } = unwrap(await client.auth.admin.createUser({
      email, password: env.TEAMFORGE_DEV_PASSWORD, email_confirm: true,
      user_metadata: { name },
    }), "Create fictional auth user");
    if (!user) throw new Error("Auth user creation returned no user.");
    userIds.push(user.id);
    // The auth.users trigger creates users and notification preferences.
    const profile = unwrap(await client.from("users").update({
      username: `${namespace}-${n}`,
      course: one(["B.Tech CSE", "B.Tech ECE", "B.Des"], i),
      college: "Fictional Campus",
      location: "Example City",
      semester: 1 + i % 8,
      cgpa: Number((6.5 + ((i * 7) % 34) / 10).toFixed(2)),
      bio: "Fictional development fixture; not a real student.",
      availability: i % 5 ? "available" : "busy",
      experience_level: one(proficiencies, i),
      exp_yrs: i % 4,
      preferred_events: one(eventTypes, i),
      github_url: null,
      leetcode_id: null,
    }).eq("user_id", user.id).select("user_id"), "Populate fictional profile");
    if (profile.length !== 1) throw new Error("Profile trigger failed; stop and inspect migrations.");
    await insert("user_skills", Array.from({ length: 4 }, (_, j) => ({
      user_id: user.id,
      skill_id: byName.get(one(skills, i + j * 5)[0].toLowerCase()),
      proficiency: one(proficiencies, i + j),
    })));
    await insert("user_interests", { user_id: user.id, interest: one(eventTypes, i) });
    await insert("user_projects", { user_id: user.id, title: `Fictional practice project ${n}`, description: "Example portfolio project." });
  }
  for (let i = 0; i < 10; i++) {
    const owner = userIds[i * 3], admin = userIds[i * 3 + 1], member = userIds[i * 3 + 2];
    const name = `[Demo] ${teamThemes[i]}`;
    const [team] = await insert("teams", {
      name, owner_id: owner, event_type: one(eventTypes, i),
      event_name: `Fictional event ${i + 1}`, description: "Development-only sample team.",
      capacity: 5, is_recruiting: true,
    }, true);
    const team_id = team.id;
    await insert("team_members", [
      { team_id, user_id: owner, role: "owner", title: "Lead" },
      { team_id, user_id: admin, role: "admin", title: "Coordinator" },
      { team_id, user_id: member, role: "member", title: "Contributor" },
    ]);
    const wanted = [one(skills, i)[0], one(skills, i + 10)[0]];
    await insert("team_skills", wanted.map(name => ({
      team_id, skill_id: byName.get(name.toLowerCase()),
    })));
    const [req] = await insert("team_requirements", {
      team_id, role_title: "Developer", skills: wanted, slots: 1,
      is_open: true, minimum_cgpa: 6, deadline: future(14),
    }, true);
    const applicant = userIds[((i + 1) % 10) * 3];
    await insert("applications", {
      team_id, user_id: applicant, requirement_id: req.id,
      message: "Fictional sample application.", status: "pending",
    });
    if (i < 4) await insert("emergency_requests", {
      team_id, created_by: owner, title: "Fictional urgent teammate request",
      role_needed: "Developer", skills: wanted, slots: 1, minimum_cgpa: 6,
      description: "Simulated time-sensitive event.", deadline: future(3),
    });
    await insert("tasks", [
      { team_id, created_by: owner, assignee_id: member, title: "Draft project outline",
        description: "Fictional task", priority: "high", status: "todo", due_date: future(5).slice(0, 10) },
      { team_id, created_by: admin, assignee_id: owner, title: "Review requirements",
        priority: "medium", status: "in_progress", due_date: future(7).slice(0, 10) },
    ]);
    const [poll] = await insert("polls", {
      team_id, created_by: owner, question: "When should the fictional team meet?",
      closes_at: future(7),
    }, true);
    const options = await insert("poll_options", [
      { poll_id: poll.id, label: "Morning" }, { poll_id: poll.id, label: "Afternoon" },
    ], true);
    await insert("poll_votes", { poll_id: poll.id, option_id: options[0].id, user_id: owner });
    await insert("announcements", { team_id, author_id: owner, title: "Demo welcome", body: "This is a fictional announcement." });
    await insert("activity_log", { team_id, user_id: owner, action: "team_created", detail: "Development fixture." });
    await insert("notifications", [
      { user_id: owner, team_id, type: "application", title: "Sample application", body: "A fictional member applied.", link_tab: "my-teams", is_read: false },
      { user_id: member, team_id, type: "task", title: "Sample task", body: "You have a fictional task.", link_tab: "workspace", is_read: false },
    ]);
  }
  console.log("Created 30 fictional auth-backed profiles, 10 teams, 25 skill catalog entries (reusing existing names), 10 requirements, 10 applications, 4 emergency requests, 20 tasks, 10 polls and 20 notifications.");
  console.log(`Example login: ${namespace}-01@example.test (your TEAMFORGE_DEV_PASSWORD; never printed by this script).`);
  console.log("Use only these account credentials in your disposable development project.");
}
main().catch(error => {
  // Never print a stack or credentials. Any partial fixture remains in its isolated dev project.
  console.error("Dev seed stopped:", error.message);
  console.error("No data was deleted. If fixture creation started, inspect its test project and fixture profiles before retrying.");
  process.exitCode = 1;
});
