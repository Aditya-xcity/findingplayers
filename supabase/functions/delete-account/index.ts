// Requires a valid Supabase session AND fresh verification of the caller's password.
// The service-role key is injected into the Edge Function environment, never shipped to Vite.
import { createClient } from "npm:@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed." });
  try {
    const bearer = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!bearer) return reply(401, { error: "Log in first." });
    const url = Deno.env.get("SUPABASE_URL");
    const anon = Deno.env.get("SUPABASE_ANON_KEY");
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anon || !service) return reply(503, { error: "Account deletion is not configured." });
    const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
    const verifier = createClient(url, anon, options);
    const identity = await verifier.auth.getUser(bearer);
    const user = identity.data.user;
    if (identity.error || !user?.email) return reply(401, { error: "Log in first." });
    const body = await req.json().catch(() => ({}));
    if (typeof body.password !== "string" || !body.password || body.password.length > 128)
      return reply(400, { error: "Enter your current password." });
    const proof = await verifier.auth.signInWithPassword({ email: user.email, password: body.password });
    if (proof.error || proof.data.user?.id !== user.id) return reply(401, { error: "Incorrect current password." });
    const admin = createClient(url, service, options);
    const owned = await admin.from("teams").select("id", { count: "exact", head: true }).eq("owner_id", user.id);
    if (owned.error) return reply(503, { error: "Could not verify team ownership." });
    if ((owned.count ?? 0) > 0) return reply(409, { error: "Transfer or delete your owned teams before deleting your account." });
    // Supabase cannot delete a user who owns Storage objects. Only their own UUID folder is listed.
    const bucket = admin.storage.from("profile-pictures");
    for (;;) {
      const files = await bucket.list(user.id, { limit: 100 });
      if (files.error) return reply(503, { error: "Could not check your profile images." });
      if (!files.data.length) break;
      const removal = await bucket.remove(files.data.filter(f => f.id).map(f => `${user.id}/${f.name}`));
      if (removal.error || !removal.data.length) return reply(503, { error: "Could not remove your profile images." });
    }
    const deleted = await admin.auth.admin.deleteUser(user.id);
    if (deleted.error) return reply(409, { error: "Account deletion could not complete. Make sure you no longer own a team." });
    return reply(200, { success: true });
  } catch {
    return reply(500, { error: "Account deletion could not complete." });
  }
});
