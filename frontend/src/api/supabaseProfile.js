import { supabase, unwrap, initials } from "./supabase.js";

const fail = (status, code, message, fields) => { throw Object.assign(new Error(message), { status, code, fields }); };
const validPassword = password => typeof password === "string" && password.length >= 8 && password.length <= 128 && /[A-Za-z]/.test(password) && /\d/.test(password);
const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const authUser = async () => {
  const { user } = unwrap(await supabase.auth.getUser());
  if (!user) fail(401, "unauthorized", "Please log in.");
  return user;
};
const brief = (p, email) => ({ ...p, id: p.user_id, initials: initials(p.name), ...(email ? { email } : {}) });
const profileRow = async id => {
  const p = unwrap(await supabase.from("users").select("*").eq("user_id", id).maybeSingle());
  if (!p) fail(404, "not_found", "Profile is unavailable.");
  return p;
};
export async function signedPhoto(path) {
  if (!path) return null;
  const r = await supabase.storage.from("profile-pictures").createSignedUrl(path, 600);
  return r.error ? null : r.data.signedUrl;
}
async function fullProfile(id, email) {
  const p = await profileRow(id);
  const [links, interests, projects, photo] = await Promise.all([
    supabase.from("user_skills").select("proficiency,skills(name)").eq("user_id", id).then(unwrap),
    supabase.from("user_interests").select("interest").eq("user_id", id).then(unwrap),
    supabase.from("user_projects").select("*").eq("user_id", id).order("created_at").then(unwrap),
    signedPhoto(p.profile_photo),
  ]);
  return { ...brief(p, email), photo_url: photo, skills: links.filter(x => x.skills).map(x => ({ name: x.skills.name, proficiency: x.proficiency })), interests: interests.map(x => x.interest), projects };
}
async function me() {
  const u = await authUser();
  const p = await profileRow(u.id);
  return { ...brief(p, u.email), photo_url: await signedPhoto(p.profile_photo) };
}
const prefs = ["applications", "invitations", "tasks", "polls", "announcements", "urgent"];
const defaults = Object.fromEntries(prefs.map(k => [k, true]));
const only = (body, keys) => Object.fromEntries(keys.filter(k => Object.hasOwn(body, k)).map(k => [k, body[k]]));
function validateLink(value, field) {
  if (!value) return;
  let parsed;
  try { parsed = new URL(value); } catch { fail(400, "validation_error", "Enter a valid web address.", { [field]: "Enter a URL beginning with https:// or http://." }); }
  if (!["https:", "http:"].includes(parsed.protocol)) fail(400, "validation_error", "Only web links are supported.", { [field]: "Use https:// or http://." });
}
function validateTitle(title) {
  if (typeof title !== "string" || !title.trim() || title.length > 150) fail(400, "validation_error", "Enter a project title (up to 150 characters).", { title: "Enter a project title (up to 150 characters)." });
}
export async function uploadProfilePhoto(file) {
  if (!file || !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type) || file.size > 5 * 1024 * 1024) fail(400, "validation_error", "Choose a JPG, PNG, WebP or GIF image up to 5 MB.");
  const u = await authUser(), p = await profileRow(u.id);
  const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" }[file.type];
  const path = `${u.id}/${crypto.randomUUID()}.${ext}`;
  unwrap(await supabase.storage.from("profile-pictures").upload(path, file, { contentType: file.type, upsert: false }));
  try {
    unwrap(await supabase.from("users").update({ profile_photo: path }).eq("user_id", u.id).select("user_id").single());
  } catch (error) {
    await supabase.storage.from("profile-pictures").remove([path]);
    throw error;
  }
  if (p.profile_photo) await supabase.storage.from("profile-pictures").remove([p.profile_photo]);
  return fullProfile(u.id, u.email);
}
export async function profileApi(method, rawPath, body = {}) {
  const url = new URL(rawPath, "https://teamforge.local");
  const path = url.pathname;
  if (method === "GET" && path === "/health") return { status: "up", database: await (async () => { const { error } = await supabase.from("skills").select("id").limit(1); return !error || error.code === "42501" ? "up" : "unavailable"; })() };
  if (method === "POST" && path === "/auth/register") {
    if (!validPassword(body.password)) fail(400, "validation_error", "Use at least 8 characters with letters and numbers.", { password: "Password must contain a letter and a number." });
    const name = typeof body.name === "string" ? body.name.trim() : "", email = typeof body.email === "string" ? body.email.trim() : "";
    if (name.length < 2 || name.length > 100) fail(400, "validation_error", "Enter your name (2-100 characters).", { name: "Enter your name (2-100 characters)." });
    if (!emailPattern.test(email)) fail(400, "validation_error", "Enter a valid email address.", { email: "Enter a valid email address." });
    const signUp = await supabase.auth.signUp({ email, password: body.password, options: { data: { name }, emailRedirectTo: `${window.location.origin}/login` } });
    if (signUp.error) {
      const code = signUp.error.code;
      if (code === "user_already_exists" || code === "email_exists") fail(409, "conflict", "An account with this email already exists.", { email: "An account with this email already exists." });
      if (code === "weak_password") fail(400, "validation_error", "Choose a stronger password.", { password: signUp.error.message });
      throw signUp.error;
    }
    const result = signUp.data;
    // With email confirmation on, GoTrue answers a duplicate address with an obfuscated user that has no identities.
    if (Array.isArray(result.user?.identities) && result.user.identities.length === 0) fail(409, "conflict", "An account with this email already exists.", { email: "An account with this email already exists." });
    return { user: result.session ? await me() : null, needsVerification: !result.session };
  }
  if (method === "POST" && path === "/auth/login") {
    unwrap(await supabase.auth.signInWithPassword({ email: body.email, password: body.password }));
    return { user: await me() };
  }
  if (method === "POST" && path === "/auth/logout") { unwrap(await supabase.auth.signOut()); return { success: true }; }
  if (method === "POST" && path === "/auth/forgot-password") {
    if (typeof body.email !== "string" || !emailPattern.test(body.email.trim())) fail(400, "validation_error", "Enter a valid email address.", { email: "Enter a valid email address." });
    unwrap(await supabase.auth.resetPasswordForEmail(body.email.trim(), { redirectTo: `${window.location.origin}/reset-password` }));
    return { success: true };
  }
  if (method === "POST" && path === "/auth/reset-password") {
    if (!validPassword(body.password)) fail(400, "validation_error", "Use at least 8 characters with letters and numbers.");
    unwrap(await supabase.auth.updateUser({ password: body.password }));
    await supabase.auth.signOut({ scope: "local" });
    return { success: true };
  }
  if (method === "GET" && path === "/auth/me") return me();
  if (method === "POST" && path === "/auth/change-password") {
    const u = await authUser();
    if (!body.current_password) fail(400, "validation_error", "Enter your current password.", { current_password: "Enter your current password." });
    if (!validPassword(body.new_password)) fail(400, "validation_error", "Use at least 8 characters with letters and numbers.", { new_password: "Password must contain a letter and a number." });
    const reauth = unwrap(await supabase.auth.signInWithPassword({ email: u.email, password: body.current_password }));
    if (reauth.user?.id !== u.id) fail(401, "unauthorized", "Could not verify your identity.");
    unwrap(await supabase.auth.updateUser({ password: body.new_password }));
    return { success: true };
  }
  if (method === "DELETE" && path === "/auth/account") {
    const result = await supabase.functions.invoke("delete-account", { body: { password: body.password } });
    if (result.error) {
      let details = null;
      try { details = await result.error.context?.json(); } catch { /* no response body */ }
      fail(result.error.context?.status || 503, "account_delete_failed", details?.error || "Account deletion could not be completed. Ensure the delete-account function is deployed.");
    }
    await supabase.auth.signOut({ scope: "local" });
    return { success: true };
  }
  if (path === "/skills" && method === "GET") {
    let query = supabase.from("skills").select("id,name").order("name").limit(100);
    const q = url.searchParams.get("q");
    if (q) query = query.ilike("name", "%" + q.replace(/[%_]/g, "") + "%");
    return unwrap(await query);
  }
  const publicMatch = path.match(/^\/users\/([^/]+)$/);
  if (publicMatch && method === "GET") return fullProfile(publicMatch[1]);
  if (!path.startsWith("/profile")) return undefined;
  const u = await authUser(), id = u.id;
  if (path === "/profile") {
    if (method === "GET") return fullProfile(id, u.email);
    if (method === "PUT") {
      const values = only(body, ["name","username","course","location","bio","github_url","linkedin_url","portfolio_url","experience_level","exp_yrs","achievements","preferred_events","availability","is_discoverable","cgpa","leetcode_id","college","semester","skills","interests"]);
      for (const k of ["github_url","linkedin_url","portfolio_url"]) validateLink(values[k], k);
      unwrap(await supabase.rpc("update_my_profile", { p_fields: values }));
      return fullProfile(id, u.email);
    }
  }
  if (path === "/profile/availability" && method === "PATCH") return unwrap(await supabase.from("users").update({ availability: body.availability }).eq("user_id", id).select("availability").single());
  if (path === "/profile/privacy") {
    if (method === "GET") return unwrap(await supabase.from("users").select("is_discoverable").eq("user_id", id).single());
    if (method === "PUT") return unwrap(await supabase.from("users").update(only(body, ["is_discoverable"])).eq("user_id", id).select("is_discoverable").single());
  }
  if (path === "/profile/notification-preferences") {
    if (method === "GET") return { ...defaults, ...unwrap(await supabase.from("notification_prefs").select("*").eq("user_id", id).maybeSingle()) };
    if (method === "PUT") return unwrap(await supabase.from("notification_prefs").upsert({ user_id: id, ...only(body, prefs) }).select("*").single());
  }
  if (path === "/profile/photo" && method === "POST") return uploadProfilePhoto(body.file);
  if (path === "/profile/projects" && method === "POST") {
    validateLink(body.project_url, "project_url");
    validateTitle(body.title);
    return unwrap(await supabase.from("user_projects").insert({ user_id: id, ...only(body, ["title","description","project_url"]) }).select("*").single());
  }
  const projectMatch = path.match(/^\/profile\/projects\/([^/]+)$/);
  if (projectMatch) {
    const pid = projectMatch[1];
    if (method === "PUT") {
      validateLink(body.project_url, "project_url");
      if (Object.hasOwn(body, "title")) validateTitle(body.title);
      return unwrap(await supabase.from("user_projects").update(only(body, ["title","description","project_url"])).eq("id", pid).eq("user_id", id).select("*").single());
    }
    if (method === "DELETE") return unwrap(await supabase.from("user_projects").delete().eq("id", pid).eq("user_id", id).select("id").single());
  }
  return undefined;
}
