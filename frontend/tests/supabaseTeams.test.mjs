// Contract and ranking smoke tests with a deterministic in-memory mock of the
// Supabase client. These DO NOT prove RLS/RPC security; the SQL tests cover that.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const me="11111111-1111-4111-8111-111111111111";
const other="22222222-2222-4222-8222-222222222222";
const third="33333333-3333-4333-8333-333333333333";
const mine="44444444-4444-4444-8444-444444444444";
const external="55555555-5555-4555-8555-555555555555";
const req="66666666-6666-4666-8666-666666666666";
const urgent="77777777-7777-4777-8777-777777777777";
const skill="88888888-8888-4888-8888-888888888888";
const now="2026-01-01T00:00:00Z";
const tables = {
  users: [
    {user_id:me,name:"Me Example",cgpa:8,college:"Campus",semester:5,availability:"available",experience_level:"advanced",is_discoverable:true},
    {user_id:other,name:"Alice Example",cgpa:9,college:"Campus",semester:5,availability:"available",experience_level:"advanced",is_discoverable:true},
    {user_id:third,name:"Bob Example",cgpa:6,college:"Other",semester:2,availability:"busy",experience_level:"beginner",is_discoverable:true}
  ],
  teams: [
    {id:mine,name:"My Project",event_type:"Project",description:"My project",owner_id:me,capacity:4,is_recruiting:true,created_at:now},
    {id:external,name:"External Hackathon",event_type:"Hackathon",description:"Help build",owner_id:other,capacity:3,is_recruiting:true,created_at:now}
  ],
  skills:[{id:skill,name:"React"}],
  user_skills:[{user_id:me,skill_id:skill,proficiency:"advanced"},{user_id:other,skill_id:skill,proficiency:"advanced"}],
  user_interests:[],
  team_members:[{team_id:mine,user_id:me,role:"owner",joined_at:now},{team_id:external,user_id:other,role:"owner",joined_at:now}],
  team_skills:[{team_id:mine,skill_id:skill},{team_id:external,skill_id:skill}],
  team_requirements:[{id:req,team_id:external,role_title:"Frontend",skills:["React"],slots:2,is_open:true,minimum_cgpa:7}],
  emergency_requests:[{id:urgent,team_id:external,created_by:other,title:"Need React partner",role_needed:"Frontend",skills:["React"],slots:1,status:"open",deadline:"2099-01-01T00:00:00Z",minimum_cgpa:7}],
  applications:[], invitations:[]
};
class Query {
  constructor(table) { this.data=[...(tables[table]||[])];this.ordering=[]; }
  select(){return this;}
  eq(k,v){this.data=this.data.filter(x=>x[k]===v);return this;}
  neq(k,v){this.data=this.data.filter(x=>x[k]!==v);return this;}
  gt(k,v){this.data=this.data.filter(x=>x[k]>v);return this;}
  gte(k,v){this.data=this.data.filter(x=>x[k]>=v);return this;}
  in(k,v){this.data=this.data.filter(x=>v.includes(x[k]));return this;}
  order(k,{ascending}){this.ordering.push([k,ascending]);return this;}
  range(a,b){this.data.sort((x,y)=>{
    for(const [key,asc] of this.ordering){const diff=String(x[key]).localeCompare(String(y[key]));if(diff)return asc?diff:-diff;}return 0;
  });return Promise.resolve({data:this.data.slice(a,b+1),error:null});}
  maybeSingle(){return Promise.resolve({data:this.data[0]||null,error:null});}
}
const calls=[];
const supabase = {
  auth:{getSession:async()=>({data:{session:{user:{id:me}}},error:null})},
  from: table=>new Query(table),
  rpc: async(name,args)=>{
    calls.push({name,args});
    if(name==="request_to_join"){
      const row={id:"99999999-9999-4999-8999-999999999999",team_id:args.p_team_id,user_id:me,message:args.p_fields.message,status:"pending",requirement_id:args.p_fields.requirement_id,created_at:now};
      tables.applications.push(row);return {data:row,error:null};
    }
    throw Error("Unexpected RPC: "+name);
  }
};
// The source is a Vite module; replace only the client import to inject the mock.
globalThis.__teamforgeTestClient = supabase;
const src = (await readFile(new URL("../src/api/supabaseTeams.js", import.meta.url),"utf8"))
  .replace('import { supabase, unwrap } from "./supabase.js";',
    'const supabase = globalThis.__teamforgeTestClient; const unwrap = ({data,error}) => { if(error) throw error;return data; };');
const {teamsApi,compatibility} = await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"));

test("compatibility ranks matched and proficient profiles and handles empty needs",()=>{
  const qualified = {skills:["React"],proficiency:{react:"advanced"},availability:"available",cgpa:8,interests:["Hackathon"],college:"Campus",semester:5};
  const notQualified = {skills:["Python"],availability:"busy",cgpa:5};
  assert.equal(compatibility(qualified,["React"],["Hackathon"],7,{college:"Campus",semester:5}).score,100);
  assert.ok(compatibility(qualified,["React"],["Hackathon"],7).score > compatibility(notQualified,["React"],["Hackathon"],7).score);
  assert.equal(compatibility(qualified,[]).score,0);
});

test("team discovery excludes joined teams and honors skills and role filters",async()=>{
  const teams=await teamsApi("GET","/discover/teams?skills=react&role=front");
  assert.equal(teams.length,1);
  assert.equal(teams[0].id,external);
  assert.equal(teams[0].member_count,1);
  assert.equal(teams[0].open_slots,2);
  assert.equal(teams[0].open_roles,2);
  assert.equal(teams[0].owner.name,"Alice Example");
  assert.ok(teams[0].match_score>0);
  assert.equal((await teamsApi("GET","/discover/teams?skills=python")).length,0);
});

test("member discovery filters CGPA, college, semester and proficiency",async()=>{
  const people=await teamsApi("GET","/discover/members?skills=React&college=campus&semester=5&min_cgpa=8&proficiency=advanced");
  assert.equal(people.length,1);
  assert.equal(people[0].id,other);
  assert.deepEqual(people[0].skills,["React"]);
  assert.equal((await teamsApi("GET","/discover/members?min_cgpa=10")).length,0);
});

test("my teams and detail preserve UUIDs and original API shape",async()=>{
  const teams=await teamsApi("GET","/teams/mine?scope=created");
  assert.equal(teams.length,1);
  assert.equal(teams[0].id,mine);
  const detail=await teamsApi("GET","/teams/"+mine);
  assert.equal(detail.my_role,"owner");
  assert.equal(detail.permissions.can_delete,true);
  assert.equal(detail.members[0].id,me);
});

test("urgent results retain team and CGPA metadata",async()=>{
  const result=await teamsApi("GET","/discover/emergency?q=React");
  assert.equal(result.length,1);
  assert.equal(result[0].id,urgent);
  assert.equal(result[0].team.id,external);
  assert.equal(result[0].minimum_cgpa,7);
});

test("joining routes through checked RPC and preserves requirement UUID",async()=>{
  const result=await teamsApi("POST",`/teams/${external}/applications`,{requirement_id:req,message:"I'd like to join."});
  assert.deepEqual(calls.at(-1),{name:"request_to_join",args:{p_team_id:external,p_fields:{requirement_id:req,message:"I'd like to join."}}});
  assert.equal(result.applicant.id,me);
  assert.equal(result.requirement_title,"Frontend");
  assert.equal(result.status,"pending");
  assert.equal((await teamsApi("GET","/applications/mine")).length,1);
});

test("unmatched workspace route can continue to collaboration adapter",async()=>{
  assert.equal(await teamsApi("GET",`/teams/${mine}/tasks`),undefined);
});

test("malformed ids, bad deadlines and missing transfer target fail fast with contract errors",async()=>{
  await assert.rejects(teamsApi("GET","/teams/not-a-uuid"),{status:404,code:"not_found"});
  await assert.rejects(teamsApi("POST",`/applications/${mine}x/accept`),{status:404});
  await assert.rejects(teamsApi("POST",`/teams/${mine}/emergency`,{deadline:"nope"}),{status:400});
  await assert.rejects(teamsApi("POST",`/teams/${mine}/transfer`,{}),{status:400});
  assert.equal((await teamsApi("GET","/teams/mine")).length,1);
});
