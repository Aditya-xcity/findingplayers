// Test the API shape and auth/recovery requests with a deterministic mock.
// This doesn't exercise GoTrue, the email provider, Storage API or live HTTP.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
const uid = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const identity = { id: uid, email: "test@example.invalid" };
const records = { users: [{ user_id: uid, name: "Test Student", profile_photo: null }, { user_id: other, name: "Other Student", profile_photo: null }],
  user_skills: [{ user_id: uid, proficiency: "advanced", skills: { name: "Swift" } }], user_interests: [{ user_id: uid, interest: "Hackathons" }], user_projects: [], notification_prefs: [] };
const calls = [];
class Query {
  constructor(table) { this.rows = records[table] || []; }
  select() { return this; }
  eq(k, v) { this.rows = this.rows.filter(row => row[k] === v); return this; }
  order() { return this; }
  maybeSingle() { return Promise.resolve({ data: this.rows[0] || null, error: null }); }
  then(resolve, reject) { return Promise.resolve({ data: this.rows, error: null }).then(resolve, reject); }
}
const valid = data => ({ data, error: null });
globalThis.__tfProfileMock = {
  from: name => new Query(name),
  rpc: async (name,args) => { calls.push([name,args]); return valid({}); },
  auth: {
    getUser: async () => valid({ user: identity }),
    signUp: async options => {
      calls.push(["signUp",options]);
      if (options.email === "dup@example.invalid") return { data: { user: { ...identity, identities: [] }, session: null }, error: null };
      if (options.email === "exists@example.invalid") return { data: null, error: Object.assign(new Error("exists"), { code: "user_already_exists", status: 422 }) };
      return valid({ user: identity, session: null });
    },
    signInWithPassword: async options => { calls.push(["signIn",options]); return valid({ user: identity, session: {} }); },
    resetPasswordForEmail: async (email, options) => { calls.push(["recover",email,options]); return valid({}); },
    updateUser: async options => { calls.push(["update",options]); return valid({ user: identity }); },
    signOut: async options => { calls.push(["signOut",options]); return valid({}); },
  },
  storage: { from() { throw new Error("Unexpected storage request for profile without photo"); } },
};
globalThis.window = { location: { origin: "https://test.example.invalid" } };
const src = (await readFile(new URL("../src/api/supabaseProfile.js", import.meta.url),"utf8"))
  .replace('import { supabase, unwrap, initials } from "./supabase.js";',
  'const supabase=globalThis.__tfProfileMock; const unwrap=({data,error})=>{if(error)throw error;return data}; const initials=name=>name.split(" ").map(x=>x[0]).join("");');
const { profileApi } = await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"));
test("registration returns verification-required without inventing a session", async () => {
  const r = await profileApi("POST","/auth/register",{ name:"Test Student",email:identity.email,password:"Testing123" });
  assert.deepEqual(r, {user:null, needsVerification:true});
  assert.equal(calls.at(-1)[1].options.emailRedirectTo,"https://test.example.invalid/login");
  await assert.rejects(profileApi("POST","/auth/register",{password:"short"}), e=>e.status===400);
});
test("registration maps duplicate email to 409 and validates name/email", async () => {
  const pw = "Testing123";
  await assert.rejects(profileApi("POST","/auth/register",{name:"Dup User",email:"dup@example.invalid",password:pw}), e=>e.status===409&&!!e.fields.email);
  await assert.rejects(profileApi("POST","/auth/register",{name:"Dup User",email:"exists@example.invalid",password:pw}), e=>e.status===409);
  await assert.rejects(profileApi("POST","/auth/register",{name:"A",email:"a@example.invalid",password:pw}), e=>e.status===400&&!!e.fields.name);
  await assert.rejects(profileApi("POST","/auth/register",{name:"Good Name",email:"not-an-email",password:pw}), e=>e.status===400&&!!e.fields.email);
});
test("change-password, forgot-password, photo and project inputs are validated", async () => {
  await assert.rejects(profileApi("POST","/auth/change-password",{new_password:"Changed123"}), e=>e.status===400&&!!e.fields.current_password);
  await assert.rejects(profileApi("POST","/auth/forgot-password",{email:"bad"}), e=>e.status===400);
  await assert.rejects(profileApi("POST","/profile/photo",{}), e=>e.status===400);
  await assert.rejects(profileApi("POST","/profile/projects",{title:"  "}), e=>e.status===400&&!!e.fields.title);
});
test("login resolves existing profile and private self email", async () => {
  const { user } = await profileApi("POST","/auth/login",{email:identity.email,password:"Testing123"});
  assert.equal(user.id,uid);
  assert.equal(user.email,identity.email);
  assert.equal(user.initials,"TS");
});
test("own profile has normalized skills while another profile excludes private email", async () => {
  const me=await profileApi("GET","/profile");
  assert.deepEqual(me.skills,[{name:"Swift",proficiency:"advanced"}]);
  assert.deepEqual(me.interests,["Hackathons"]);
  assert.equal(me.email,identity.email);
  const p=await profileApi("GET","/users/"+other);
  assert.equal(p.id,other);
  assert.ok(!Object.hasOwn(p,"email"));
});
test("profile editing invokes the single atomic RPC and rejects unsafe URLs", async () => {
  await profileApi("PUT","/profile",{name:"New Name",cgpa:8.5,skills:[{name:"Swift",proficiency:"advanced"}],role:"admin"});
  assert.deepEqual(calls.at(-1),["update_my_profile",{p_fields:{name:"New Name",cgpa:8.5,skills:[{name:"Swift",proficiency:"advanced"}]}}]);
  await assert.rejects(profileApi("PUT","/profile",{github_url:"javascript:alert(1)"}),e=>e.status===400);
});
test("recovery requests route to reset-password and resetting signs out locally", async () => {
  await profileApi("POST","/auth/forgot-password",{email:identity.email});
  assert.equal(calls.at(-1)[2].redirectTo,"https://test.example.invalid/reset-password");
  await profileApi("POST","/auth/reset-password",{password:"Changed123"});
  assert.deepEqual(calls.at(-2),["update",{password:"Changed123"}]);
  assert.deepEqual(calls.at(-1),["signOut",{scope:"local"}]);
});
test("profile photo refuses unsupported type or size without storage requests", async () => {
  await assert.rejects(profileApi("POST","/profile/photo",{file:{type:"text/plain",size:10}}),e=>e.status===400);
  await assert.rejects(profileApi("POST","/profile/photo",{file:{type:"image/png",size:6*1024*1024}}),e=>e.status===400);
});
