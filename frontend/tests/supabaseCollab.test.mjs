// Contract/validation smoke tests for supabaseCollab.js with an in-memory mock Supabase client.
// These DO NOT prove RLS/RPC security (poll closing, one-vote-per-user are enforced in SQL).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const me = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const team = "44444444-4444-4444-8444-444444444444";
const foreign = "55555555-5555-4555-8555-555555555555";
const poll = "66666666-6666-4666-8666-666666666666";
const closedPoll = "66666666-6666-4666-8666-777777777777";
const optA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const optB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const now = "2026-01-01T00:00:00Z";
const tables = {
  users: [{ user_id: me, name: "Me Example" }, { user_id: other, name: "Alice Example" }],
  teams: [{ id: team, name: "My Project" }],
  team_members: [{ team_id: team, user_id: me, role: "member" }, { team_id: team, user_id: other, role: "owner" }],
  tasks: [{ id: "t1", team_id: team, title: "Late", description: null, assignee_id: me, created_by: other,
    priority: "high", status: "todo", due_date: "2000-01-01", completed_at: null, created_at: now },
  { id: "t2", team_id: team, title: "Done", description: null, assignee_id: null, created_by: me,
    priority: "low", status: "done", due_date: null, completed_at: now, created_at: now }],
  polls: [
    { id: poll, team_id: team, question: "Lunch?", status: "open", closes_at: null, created_by: other, created_at: now },
    { id: closedPoll, team_id: team, question: "Old?", status: "closed", closes_at: null, created_by: other, created_at: now },
  ],
  poll_options: [
    { id: optA, poll_id: poll, label: "Pizza", position: 1 },
    { id: optB, poll_id: poll, label: "Sushi", position: 2 },
  ],
  poll_votes: [{ poll_id: poll, user_id: me, option_id: optB }, { poll_id: poll, user_id: other, option_id: optB }],
  announcements: [], activity_log: [],
};
class Query {
  constructor(table) { this.data = [...(tables[table] || [])]; this.ordering = []; }
  select() { return this; }
  eq(k, v) { this.data = this.data.filter(x => x[k] === v); return this; }
  in(k, v) { this.data = this.data.filter(x => v.includes(x[k])); return this; }
  order(k, o = {}) { this.ordering.push([k, o.ascending !== false]); return this; }
  range(a, b) {
    this.data.sort((x, y) => {
      for (const [key, asc] of this.ordering) { const d = String(x[key]).localeCompare(String(y[key])); if (d) return asc ? d : -d; }
      return 0;
    });
    return Promise.resolve({ data: this.data.slice(a, b + 1), error: null });
  }
  maybeSingle() { return Promise.resolve({ data: this.data[0] || null, error: null }); }
}
const calls = [];
globalThis.__teamforgeTestClient = {
  auth: { getUser: async () => ({ data: { user: { id: me } }, error: null }) },
  from: table => new Query(table),
  rpc: async (name, args) => {
    calls.push({ name, args });
    if (name === "poll_results") {
      const votes = tables.poll_votes.filter(v => v.poll_id === args.p_poll_id);
      return { data: tables.poll_options.filter(o => o.poll_id === args.p_poll_id)
        .map(o => ({ option_id: o.id, votes: votes.filter(v => v.option_id === o.id).length })), error: null };
    }
    if (name === "cast_vote") return { data: {}, error: null };
    if (name === "create_poll") return { data: tables.polls[0], error: null };
    return { data: null, error: { code: "P0001", message: "unexpected " + name } };
  },
};
const src = (await readFile(new URL("../src/api/supabaseCollab.js", import.meta.url), "utf8"))
  .replace('import { supabase, unwrap } from "./supabase.js";',
    'const supabase = globalThis.__teamforgeTestClient; const unwrap = ({data,error}) => { if(error) throw error;return data; };');
const { collabApi } = await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"));

const reject = async (promise, status, field) => {
  await assert.rejects(promise, e => e.status === status && (!field || field in (e.fields || {})));
};

test("non-members are rejected from every team-scoped read", async () => {
  await reject(collabApi("GET", `/teams/${foreign}/tasks`), 403);
  await reject(collabApi("GET", `/teams/${foreign}/polls`), 403);
  await reject(collabApi("GET", `/teams/${foreign}/dashboard`), 403);
});

test("tasks keep the contract shape and sort open work first", async () => {
  const tasks = await collabApi("GET", `/teams/${team}/tasks`);
  assert.deepEqual(tasks.map(t => t.id), ["t1", "t2"]);
  assert.equal(tasks[0].is_overdue, true);
  assert.equal(tasks[0].assignee.id, me);
  assert.equal(tasks[0].created_by.name, "Alice Example");
  assert.equal(tasks[1].assignee, null);
  assert.equal("assignee_id" in tasks[0], false);
});

test("task input validation fails before any RPC", async () => {
  const before = calls.length;
  await reject(collabApi("POST", `/teams/${team}/tasks`, { title: "  " }), 400, "title");
  await reject(collabApi("POST", `/teams/${team}/tasks`, { title: "x", priority: "urgent" }), 400, "priority");
  await reject(collabApi("POST", `/teams/${team}/tasks`, { title: "x", due_date: "2026-02-31" }), 400, "due_date");
  await reject(collabApi("PATCH", "/tasks/t1/status", { status: "bogus" }), 400, "status");
  await reject(collabApi("PUT", "/tasks/t1", {}), 400);
  assert.equal(calls.length, before);
});

test("dashboard counts, overdue and completion", async () => {
  const d = await collabApi("GET", `/teams/${team}/dashboard`);
  assert.deepEqual(d.counts, { todo: 1, in_progress: 0, done: 1, total: 2, overdue: 1 });
  assert.equal(d.completion_percent, 50);
  assert.equal(d.member_count, 2);
  assert.equal(d.open_polls, 1);
});

test("polls expose aggregated votes and only my own ballot", async () => {
  const polls = await collabApi("GET", `/teams/${team}/polls`);
  const open = polls.find(p => p.id === poll), closed = polls.find(p => p.id === closedPoll);
  assert.equal(open.total_votes, 2);
  assert.equal(open.my_vote_option_id, optB);
  assert.deepEqual(open.options.map(o => [o.label, o.votes, o.percent]), [["Pizza", 0, 0], ["Sushi", 2, 100]]);
  assert.equal(closed.status, "closed");
});

test("poll creation validates options and deadline client-side", async () => {
  const bad = body => reject(collabApi("POST", `/teams/${team}/polls`, body), 400);
  await bad({ question: "Q", options: ["a"] });
  await bad({ question: "Q", options: ["a", "A"] });
  await bad({ question: "Q", options: ["a", "b"], closes_at: "2000-01-01T00:00" });
  await bad({ question: "", options: ["a", "b"] });
  const ok = await collabApi("POST", `/teams/${team}/polls`, { question: "Q", options: ["a", "b"] });
  assert.equal(calls.at(-2).name, "create_poll");
  assert.equal(ok.question, "Lunch?");
});

test("voting requires an option and routes through cast_vote", async () => {
  await reject(collabApi("POST", `/polls/${poll}/vote`, {}), 400, "option_id");
  const result = await collabApi("POST", `/polls/${poll}/vote`, { option_id: optA });
  assert.ok(calls.some(c => c.name === "cast_vote" && c.args.p_option_id === optA && c.args.p_poll_id === poll));
  assert.equal(result.id, poll);
});

test("unrelated paths fall through", async () => {
  assert.equal(await collabApi("GET", "/discover/teams"), undefined);
});
