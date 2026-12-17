// Supabase compatibility layer: retain the existing API contract and page components.
import { requireConfigured } from "./supabase.js";
import { profileApi } from "./supabaseProfile.js";
import { teamsApi } from "./supabaseTeams.js";
import { collabApi } from "./supabaseCollab.js";

export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields || null;
  }
}
function normalizeError(error) {
  if (error instanceof ApiError) return error;
  const status = error.status || ({ "42501": 403, "PGRST116": 404, "23505": 409, "23503": 409, "23514": 400, "22P02": 400, "P0001": 400, "P0002": 404, "22023": 400, "28000": 401, "PT401": 401, "PT403": 403, "PT404": 404, "PT409": 409 }[error.code]) || 500;
  return new ApiError(status, error.code || "error", error.message || "Something went wrong. Please try again.", error.fields);
}
async function request(method, path, { body, params } = {}) {
  try {
    requireConfigured();
    if (params) {
      const qs = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "") qs.append(k, v); });
      const s = qs.toString();
      if (s) path += (path.includes("?") ? "&" : "?") + s;
    }
    for (const handle of [profileApi, teamsApi, collabApi]) {
      const result = await handle(method, path, body ?? {});
      if (result !== undefined) return result;
    }
    throw new ApiError(404, "not_found", "This operation has not been implemented.");
  } catch (error) { throw normalizeError(error); }
}
export const api = {
  get: (path, params) => request("GET", path, { params }),
  post: (path, body) => request("POST", path, { body }),
  put: (path, body) => request("PUT", path, { body }),
  patch: (path, body) => request("PATCH", path, { body }),
  del: (path, body) => request("DELETE", path, { body }),
};
