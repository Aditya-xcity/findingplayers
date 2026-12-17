// Live smoke check against the hosted Supabase project. NOT part of `npm test`.
//   node tests/live-smoke.mjs                 read-only: connectivity + anon probes
//   LIVE_WRITE=1 node tests/live-smoke.mjs    ALSO registers ONE labelled test account,
//                                             signs in, edits profile, creates a team.
// Reads VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY from frontend/.env.local at runtime.
// Never prints the key or any token. Write mode leaves rows behind: ids are printed for cleanup.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

function loadEnv() {
  const env = {};
  const file = fileURLToPath(new URL("../.env.local", import.meta.url));
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

const env = loadEnv();
const url = env.VITE_SUPABASE_URL;
const key = env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY;
if (!url || !key) { console.error("Missing VITE_SUPABASE_URL / publishable key in frontend/.env.local"); process.exit(2); }
if (/service_role|sb_secret_/.test(key)) { console.error("Refusing: a secret-type key is configured. Use the publishable key."); process.exit(2); }

const WRITE = process.env.LIVE_WRITE === "1";
let failed = 0;
const ok = (name, detail = "") => console.log(`PASS  ${name}${detail ? " - " + detail : ""}`);
const bad = (name, detail = "") => { failed++; console.log(`FAIL  ${name}${detail ? " - " + detail : ""}`); };
const msg = e => String(e?.message || e).replaceAll(key, "[redacted]");

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const anon = createClient(url, key, opts);
console.log(`Target: ${new URL(url).host}  mode: ${WRITE ? "READ+WRITE (LIVE_WRITE=1)" : "read-only"}`);

// (a) read-only probes. Anon access is expected to be limited by RLS: an empty array or
// a permission error is acceptable; a transport/5xx failure is not.
async function probe(table, { expectRows = false } = {}) {
  const r = await anon.from(table).select("*", { count: "exact" }).limit(1);
  if (r.error) {
    const denied = r.status === 401 || r.status === 403 || ["42501", "PGRST301"].includes(r.error.code);
    if (denied) return ok(`anon select ${table}`, "denied by RLS/grants (expected for private data)");
    if (r.error.code === "42P01" || r.error.code === "PGRST205") return bad(`anon select ${table}`, "table missing from API schema");
    return bad(`anon select ${table}`, `${r.error.code || r.status}: ${msg(r.error)}`);
  }
  if (expectRows && !r.data.length) return ok(`anon select ${table}`, "reachable, 0 rows visible");
  ok(`anon select ${table}`, `reachable, ${r.data.length} row(s) visible to anon`);
}

try {
  const h = await fetch(`${url}/auth/v1/health`, { headers: { apikey: key } });
  h.ok ? ok("auth health", `HTTP ${h.status}`) : bad("auth health", `HTTP ${h.status}`);
} catch (e) { bad("auth health", msg(e)); }

const tables = ["skills", "users", "teams", "team_members", "team_requirements", "tasks", "polls", "notifications", "applications", "invitations", "notification_prefs"];
for (const t of tables) { try { await probe(t); } catch (e) { bad(`anon select ${t}`, msg(e)); } }

// Anonymous callers must not execute authenticated-only RPCs.
{
  const r = await anon.rpc("create_team", { p_fields: { name: "tf-smoke-anon-should-fail" } });
  r.error ? ok("anon rpc create_team rejected", r.error.code || `HTTP ${r.status}`) : bad("anon rpc create_team rejected", "anonymous call SUCCEEDED - security defect");
}
{
  const s = await anon.auth.getSession();
  s.data.session ? bad("anon has no session") : ok("anon has no session");
}

// (b) opt-in write mode.
if (WRITE) {
  const stamp = Date.now();
  const email = `tf-smoke+${stamp}@example.com`;
  const password = `Tf!${stamp}-${Math.random().toString(36).slice(2, 10)}Aa1`;
  const created = { email, user_id: null, team_id: null };
  console.log(`\nWRITE MODE: test account ${email} (example.com; email confirmation may block sign-in)`);
  const client = createClient(url, key, opts);
  try {
    const su = await client.auth.signUp({ email, password, options: { data: { name: `TF Smoke ${stamp}` } } });
    if (su.error) throw new Error(`signUp: ${msg(su.error)}`);
    created.user_id = su.data.user?.id ?? null;
    ok("signUp", `user ${created.user_id}${su.data.session ? " (session issued)" : " (verification required)"}`);

    let session = su.data.session;
    if (!session) {
      const si = await client.auth.signInWithPassword({ email, password });
      if (si.error) {
        bad("signIn", `${msg(si.error)} - email confirmation is likely enforced; profile/team steps skipped`);
        throw new Error("stop");
      }
      session = si.data.session;
    } else {
      const si = await client.auth.signInWithPassword({ email, password });
      si.error ? bad("signIn", msg(si.error)) : ok("signIn");
    }
    const uid = created.user_id || session.user.id;

    const prof = await client.from("users").select("user_id,name,show_email").eq("user_id", uid).maybeSingle();
    prof.error || !prof.data ? bad("read own profile (trigger-created row)", msg(prof.error) || "no row") : ok("read own profile", `name="${prof.data.name}"`);

    const up = await client.rpc("update_my_profile", { p_fields: { bio: "tf-smoke test account", college: "SMOKE-TEST" } });
    up.error ? bad("rpc update_my_profile", msg(up.error)) : ok("rpc update_my_profile");

    const tm = await client.rpc("create_team", { p_fields: { name: `tf-smoke-team-${stamp}`, description: "Automated smoke test - safe to delete", event_type: "Project", capacity: 2, skills: ["Smoke"] } });
    if (tm.error) bad("rpc create_team", msg(tm.error));
    else {
      created.team_id = tm.data?.id ?? null;
      ok("rpc create_team", `team ${created.team_id}`);
      const mem = await client.from("team_members").select("role").eq("team_id", created.team_id).eq("user_id", uid);
      mem.data?.[0]?.role === "owner" ? ok("creator is owner member") : bad("creator is owner member", msg(mem.error) || JSON.stringify(mem.data));
    }
    await client.auth.signOut();
  } catch (e) {
    if (e.message !== "stop") bad("write flow", msg(e));
  }
  console.log("\nCLEANUP IDS (delete manually via dashboard/service role; this script cannot):");
  console.log(JSON.stringify(created, null, 2));
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
