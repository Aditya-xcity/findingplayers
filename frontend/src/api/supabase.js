import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
export const configured = Boolean(url && key);
export const supabase = configured ? createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
}) : null;

export function unwrap(result) {
  if (result.error) throw result.error;
  return result.data;
}

export function requireConfigured() {
  if (!supabase) throw Object.assign(new Error("Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in frontend/.env.local."), { status: 503, code: "configuration_error" });
}
export const initials = name => (name || "?").trim().split(/\s+/).slice(0, 2).map(x => x[0]?.toUpperCase()).join("");
