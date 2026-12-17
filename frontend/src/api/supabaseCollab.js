// Supabase adapter for the existing collaboration and notification API contracts.
// Database RLS protects reads; write RPCs enforce permissions, constraints and side effects atomically.
import { supabase, unwrap } from "./supabase.js";

const PAGE_SIZE = 250;

const fail = (status, code, message, fields) => {
  throw Object.assign(new Error(message), { status, code, fields });
};
const notFound = (type) => fail(404, "not_found", `${type} not found.`);
const invalid = (field, message) => fail(400, "validation_error", message, { [field]: message });
const queryRows = async (makeQuery) => {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = unwrap(await makeQuery().range(from, from + PAGE_SIZE - 1)) || [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
};
const rpc = async (name, args = {}) => unwrap(await supabase.rpc(name, args));
const rowOf = (result) => Array.isArray(result) ? result[0] : result;
const currentUser = async () => {
  const response = await supabase.auth.getUser();
  const data = unwrap(response);
  if (!data?.user?.id) fail(401, "unauthorized", "Please sign in.");
  return data.user.id;
};
const getMember = async (teamId, userId) => {
  const member = unwrap(await supabase.from("team_members").select("team_id,user_id,role")
    .eq("team_id", teamId).eq("user_id", userId).maybeSingle());
  if (!member) fail(403, "forbidden", "Only team members can access this workspace.");
  return member;
};
const idsOf = values => [...new Set(values.filter(Boolean))];
const initials = name => String(name || "?").trim().split(/\s+/).slice(0, 2)
  .map(part => part[0]?.toUpperCase()).join("") || "?";
const chunks = (ids, size = 100) => {
  const parts = [];
  for (let i = 0; i < ids.length; i += size) parts.push(ids.slice(i, i + size));
  return parts;
};
const getUsers = async ids => {
  const groups = await Promise.all(chunks(idsOf(ids)).map(group => queryRows(
    () => supabase.from("users").select("user_id,name").in("user_id", group).order("user_id")
  )));
  return new Map(groups.flat().map(u => [u.user_id, u.name]));
};
const brief = (id, users) => {
  if (!id) return null;
  // A teammate who later left may no longer be discoverable.
  const name = users.get(id) || "Former member";
  return { id, name, initials: initials(name) };
};
const formerMember = () => ({ id: null, name: "Former member", initials: "FM" });
const getTeams = async ids => {
  const groups = await Promise.all(chunks(idsOf(ids)).map(group => queryRows(
    () => supabase.from("teams").select("id,name").in("id", group).order("id")
  )));
  return new Map(groups.flat().map(team => [team.id, team.name]));
};
const teamBrief = (id, teams) => ({ id, name: teams.get(id) || "Team" });

function localDate(value = new Date()) {
  return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, "0"), String(value.getDate()).padStart(2, "0")].join("-");
}
const weekEnd = () => {
  const date = new Date();
  date.setDate(date.getDate() + 7);
  return localDate(date);
};
const taskOrder = (a, b) =>
  Number(a.status === "done") - Number(b.status === "done") ||
  (a.due_date || "9999-12-31").localeCompare(b.due_date || "9999-12-31") ||
  String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id));
const newestFirst = (a, b) =>
  String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id));
const taskFields = "id,team_id,title,description,assignee_id,created_by,priority,status,due_date,completed_at,created_at";
const pollFields = "id,team_id,question,status,closes_at,created_by,created_at";
const announcementFields = "id,team_id,title,body,author_id,created_at";
const activityFields = "id,team_id,user_id,action,detail,created_at";
const notificationFields = "id,type,title,body,team_id,link_tab,is_read,created_at";
const pollIsClosed = poll => poll.status === "closed" || Boolean(poll.closes_at && new Date(poll.closes_at) <= new Date());

async function shapeTasks(rows, withTeam = false) {
  if (!rows.length) return [];
  const [users, teams] = await Promise.all([
    getUsers(rows.flatMap(task => [task.assignee_id, task.created_by])),
    withTeam ? getTeams(rows.map(task => task.team_id)) : new Map(),
  ]);
  const today = localDate();
  return rows.map(task => {
    const { assignee_id, created_by, ...rest } = task;
    return {
      ...rest,
      assignee: brief(assignee_id, users),
      created_by: brief(created_by, users) || formerMember(),
      is_overdue: !!(task.due_date && task.due_date < today && task.status !== "done"),
      ...(withTeam ? { team: teamBrief(task.team_id, teams) } : {}),
    };
  });
}

async function shapePolls(rows, me, withTeam = false) {
  if (!rows.length) return [];
  const [users, teams] = await Promise.all([
    getUsers(rows.map(poll => poll.created_by)),
    withTeam ? getTeams(rows.map(poll => poll.team_id)) : new Map(),
  ]);
  // Read individual ballot only for the current user. A separate RPC returns anonymous option totals.
  // Batch option and ballot queries to keep URLs and result sizes bounded.
  const ids = rows.map(poll => poll.id);
  const [optionsPages, votesPages] = await Promise.all([
    Promise.all(chunks(ids).map(group => queryRows(() =>
      supabase.from("poll_options").select("id,poll_id,label,position").in("poll_id", group).order("position").order("id")
    ))),
    Promise.all(chunks(ids).map(group => queryRows(() =>
      supabase.from("poll_votes").select("poll_id,option_id").in("poll_id", group)
        .eq("user_id", me).order("poll_id")
    ))),
  ]);
  const allOptions = optionsPages.flat();
  const ownVotes = new Map(votesPages.flat().map(vote => [vote.poll_id, vote.option_id]));
  const result = [];
  // Limit concurrent vote aggregation calls on large teams.
  for (const group of chunks(rows, 10)) {
    result.push(...await Promise.all(group.map(async poll => {
      const counts = await rpc("poll_results", { p_poll_id: poll.id });
      const voteByOption = new Map((counts || []).map(row => [row.option_id, Number(row.votes)]));
      const options = allOptions.filter(option => option.poll_id === poll.id)
        .sort((a, b) => a.position - b.position || String(a.id).localeCompare(String(b.id))).map(option => ({
        id: option.id, label: option.label, votes: voteByOption.get(option.id) || 0,
      }));
      const total = options.reduce((sum, option) => sum + option.votes, 0);
      return {
        ...poll,
        status: pollIsClosed(poll) ? "closed" : "open",
        created_by: brief(poll.created_by, users) || formerMember(),
        options: options.map(option => ({ ...option, percent: total ? Math.round(100 * option.votes / total) : 0 })),
        total_votes: total,
        my_vote_option_id: ownVotes.get(poll.id) || null,
        ...(withTeam ? { team: teamBrief(poll.team_id, teams) } : {}),
      };
    })));
  }
  return result;
}

async function shapeAnnouncements(rows) {
  const users = await getUsers(rows.map(row => row.author_id));
  return rows.map(({ author_id, ...row }) => ({ ...row, author: brief(author_id, users) || formerMember() }));
}
async function shapeActivity(rows, withTeam = false) {
  const [users, teams] = await Promise.all([
    getUsers(rows.map(row => row.user_id)),
    withTeam ? getTeams(rows.map(row => row.team_id)) : new Map(),
  ]);
  return rows.map(({ user_id, ...row }) => ({
    ...row,
    user: brief(user_id, users),
    ...(withTeam ? { team: teamBrief(row.team_id, teams) } : {}),
  }));
}
const notificationShape = row => ({ ...row, is_read: Boolean(row.is_read) });

async function unreadCount(me) {
  const response = await supabase.from("notifications").select("id", { count: "exact", head: true })
    .eq("user_id", me).eq("is_read", false);
  unwrap(response);
  return response.count ?? 0;
}

const boundedLimit = (params, fallback, max) => {
  const raw = params.get("limit");
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) invalid("limit", `Limit must be between 1 and ${max}.`);
  return n;
};

function taskInput(body, create = false, statusOnly = false) {
  const fields = {};
  const has = key => Object.prototype.hasOwnProperty.call(body, key);
  if (statusOnly) {
    if (!["todo", "in_progress", "done"].includes(body.status)) invalid("status", "Choose a valid task status.");
    return { status: body.status };
  }
  if (create || has("title")) {
    if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 200)
      invalid("title", "Enter a title of 1–200 characters.");
    fields.title = body.title.trim();
  }
  if (has("description")) {
    if (body.description != null && (typeof body.description !== "string" || body.description.length > 5000))
      invalid("description", "Description must be at most 5000 characters.");
    fields.description = body.description?.trim() || null;
  }
  if (has("assignee_id")) fields.assignee_id = body.assignee_id || null;
  if (has("priority")) {
    if (!["low", "medium", "high"].includes(body.priority)) invalid("priority", "Choose a valid priority.");
    fields.priority = body.priority;
  }
  if (has("due_date")) {
    const due = body.due_date || null;
    if (due !== null && (typeof due !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(due) ||
        Number.isNaN(new Date(`${due}T00:00:00Z`).getTime()) || new Date(`${due}T00:00:00Z`).toISOString().slice(0, 10) !== due))
      invalid("due_date", "Enter a valid date (YYYY-MM-DD).");
    fields.due_date = due;
  }
  if (!create && !Object.keys(fields).length) fail(400, "validation_error", "Nothing to update.");
  return fields;
}

async function loadTeamTasks(teamId, me, params) {
  const status = params?.get("status");
  const priority = params?.get("priority");
  const assignee = params?.get("assignee_id");
  if (status && !["todo", "in_progress", "done"].includes(status)) invalid("status", "Choose a valid task status.");
  if (priority && !["low", "medium", "high"].includes(priority)) invalid("priority", "Choose a valid priority.");
  const rows = await queryRows(() => {
    let query = supabase.from("tasks").select(taskFields).eq("team_id", teamId);
    if (status) query = query.eq("status", status);
    if (priority) query = query.eq("priority", priority);
    if (assignee) query = query.eq("assignee_id", assignee === "me" ? me : assignee);
    return query.order("id");
  });
  return (await shapeTasks(rows)).sort(taskOrder);
}

async function teamDashboard(teamId, me) {
  const [tasks, members, polls] = await Promise.all([
    loadTeamTasks(teamId, me),
    queryRows(() => supabase.from("team_members").select("user_id").eq("team_id", teamId).order("user_id")),
    queryRows(() => supabase.from("polls").select("id,status,closes_at").eq("team_id", teamId)
      .eq("status", "open").order("id")),
  ]);
  const counts = {
    todo: tasks.filter(t => t.status === "todo").length,
    in_progress: tasks.filter(t => t.status === "in_progress").length,
    done: tasks.filter(t => t.status === "done").length,
    total: tasks.length,
    overdue: tasks.filter(t => t.is_overdue).length,
  };
  const users = await getUsers(members.map(member => member.user_id));
  const by_member = members.map(member => {
    const assigned = tasks.filter(task => task.assignee?.id === member.user_id);
    return {
      user: brief(member.user_id, users),
      assigned: assigned.length,
      done: assigned.filter(task => task.status === "done").length,
    };
  }).sort((a, b) => a.user.name.localeCompare(b.user.name));
  const today = localDate(), end = weekEnd();
  return {
    counts, by_member,
    completion_percent: counts.total ? Math.round(100 * counts.done / counts.total) : 0,
    upcoming: tasks.filter(t => t.status !== "done" && t.due_date >= today && t.due_date <= end),
    open_polls: polls.filter(poll => !pollIsClosed(poll)).length,
    member_count: members.length,
  };
}

async function workspaceSummary(me) {
  const members = await queryRows(() => supabase.from("team_members").select("team_id")
    .eq("user_id", me).order("team_id"));
  const ids = idsOf(members.map(member => member.team_id));
  if (!ids.length) return { my_tasks: [], upcoming_deadlines: [], open_polls: [], recent_activity: [] };
  const today = localDate(), end = weekEnd();
  const parts = await Promise.all(chunks(ids).map(async group => {
    const [myTasks, upcoming, polls, activity] = await Promise.all([
      supabase.from("tasks").select(taskFields).in("team_id", group).eq("assignee_id", me).neq("status", "done")
        .order("due_date", { ascending: true, nullsFirst: false }).order("created_at", { ascending: false }).order("id").limit(50),
      supabase.from("tasks").select(taskFields).in("team_id", group).neq("status", "done").gte("due_date", today)
        .lte("due_date", end).order("due_date").order("created_at", { ascending: false }).order("id").limit(50),
      supabase.from("polls").select(pollFields).in("team_id", group).eq("status", "open")
        .or(`closes_at.is.null,closes_at.gt.${new Date().toISOString()}`)
        .order("created_at", { ascending: false }).order("id").limit(20),
      supabase.from("activity_log").select(activityFields).in("team_id", group)
        .order("created_at", { ascending: false }).order("id").limit(15),
    ]);
    return [unwrap(myTasks), unwrap(upcoming), unwrap(polls), unwrap(activity)];
  }));
  const flatten = index => parts.flatMap(part => part[index] || []);
  const [my_tasks, upcoming_deadlines, open_polls, recent_activity] = await Promise.all([
    shapeTasks(flatten(0).sort(taskOrder).slice(0, 50), true),
    shapeTasks(flatten(1).sort(taskOrder).slice(0, 50), true),
    shapePolls(flatten(2).filter(poll => !pollIsClosed(poll)).sort(newestFirst).slice(0, 20), me, true),
    shapeActivity(flatten(3).sort(newestFirst).slice(0, 15), true),
  ]);
  return { my_tasks, upcoming_deadlines, open_polls, recent_activity };
}

export async function collabApi(method, path, body = {}) {
  const url = new URL(path, "https://teamforge.local");
  const pathname = url.pathname;
  const params = url.searchParams;
  let match;
  const isCollab = /^\/(?:teams\/[^/]+\/(?:tasks|dashboard|polls|announcements|activity)|workspace\/summary|tasks\/[^/]+(?:\/status)?|polls\/[^/]+\/(?:vote|close)|announcements\/[^/]+|notifications(?:\/.*)?)$/.test(pathname);
  if (!isCollab) return undefined;
  const me = await currentUser();

  if (method === "GET" && pathname === "/workspace/summary") return workspaceSummary(me);

  if ((match = pathname.match(/^\/teams\/([^/]+)\/(tasks|dashboard|polls|announcements|activity)$/))) {
    const [, teamId, resource] = match;
    await getMember(teamId, me);
    if (resource === "tasks") {
      if (method === "GET") return loadTeamTasks(teamId, me, params);
      if (method === "POST") {
        const row = rowOf(await rpc("create_task", { p_team_id: teamId, p_fields: taskInput(body, true) }));
        return (await shapeTasks([row]))[0];
      }
    }
    if (resource === "dashboard" && method === "GET") return teamDashboard(teamId, me);
    if (resource === "polls") {
      if (method === "GET") {
        const rows = await queryRows(() => supabase.from("polls").select(pollFields).eq("team_id", teamId).order("id"));
        return shapePolls(rows.sort(newestFirst), me);
      }
      if (method === "POST") {
        const question = typeof body.question === "string" ? body.question.trim() : "";
        const options = Array.isArray(body.options) ? body.options.map(label => typeof label === "string" ? label.trim() : "") : [];
        if (!question || question.length > 255) invalid("question", "Enter a question of 1–255 characters.");
        if (options.length < 2 || options.length > 8 || options.some(label => !label || label.length > 150) ||
            new Set(options.map(label => label.toLowerCase())).size !== options.length)
          invalid("options", "Provide 2–8 unique, nonempty options of at most 150 characters.");
        let deadline = null;
        if (body.closes_at) {
          const date = new Date(body.closes_at);
          if (!Number.isFinite(date.getTime()) || date <= new Date()) invalid("closes_at", "Choose a future date and time.");
          deadline = date.toISOString(); // datetime-local input is interpreted in the user's timezone.
        }
        const row = rowOf(await rpc("create_poll", { p_team_id: teamId, p_question: question, p_options: options, p_deadline: deadline }));
        return (await shapePolls([row], me))[0];
      }
    }
    if (resource === "announcements") {
      if (method === "GET") {
        const rows = await queryRows(() => supabase.from("announcements").select(announcementFields).eq("team_id", teamId).order("id"));
        return shapeAnnouncements(rows.sort(newestFirst));
      }
      if (method === "POST") {
        const title = typeof body.title === "string" ? body.title.trim() : "";
        const message = typeof body.body === "string" ? body.body.trim() : "";
        if (!title || title.length > 200) invalid("title", "Enter a title of 1–200 characters.");
        if (!message || message.length > 5000) invalid("body", "Enter a message of 1–5000 characters.");
        const row = rowOf(await rpc("create_announcement", { p_team_id: teamId, p_title: title, p_body: message }));
        return (await shapeAnnouncements([row]))[0];
      }
    }
    if (resource === "activity" && method === "GET") {
      const rows = unwrap(await supabase.from("activity_log").select(activityFields).eq("team_id", teamId)
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(boundedLimit(params, 50, 200)));
      return shapeActivity(rows || []);
    }
  }

  if ((match = pathname.match(/^\/tasks\/([^/]+)(\/status)?$/))) {
    const [, taskId, statusSuffix] = match;
    if ((method === "PUT" && !statusSuffix) || (method === "PATCH" && statusSuffix)) {
      const row = rowOf(await rpc("update_task", { p_task_id: taskId, p_fields: taskInput(body, false, !!statusSuffix) }));
      return (await shapeTasks([row]))[0];
    }
    if (method === "DELETE" && !statusSuffix) {
      await rpc("delete_task", { p_task_id: taskId });
      return { deleted: true };
    }
  }

  if (method === "POST" && (match = pathname.match(/^\/polls\/([^/]+)\/(vote|close)$/))) {
    const [, pollId, action] = match;
    if (action === "vote") {
      if (!body.option_id) invalid("option_id", "Choose an option.");
      await rpc("cast_vote", { p_poll_id: pollId, p_option_id: body.option_id });
    } else {
      await rpc("close_poll", { p_poll_id: pollId });
    }
    const row = unwrap(await supabase.from("polls").select(pollFields).eq("id", pollId).maybeSingle());
    if (!row) notFound("Poll");
    return (await shapePolls([row], me))[0];
  }

  if (method === "DELETE" && (match = pathname.match(/^\/announcements\/([^/]+)$/))) {
    await rpc("delete_announcement", { p_announcement_id: match[1] });
    return { deleted: true };
  }

  if (pathname === "/notifications" && method === "GET") {
    const limit = boundedLimit(params, 30, 100);
    let query = supabase.from("notifications").select(notificationFields).eq("user_id", me);
    if (["1", "true"].includes(params.get("unread"))) query = query.eq("is_read", false);
    const [response, count] = await Promise.all([
      query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit),
      unreadCount(me),
    ]);
    return { items: (unwrap(response) || []).map(notificationShape), unread_count: count };
  }
  if (pathname === "/notifications/unread-count" && method === "GET") return { unread_count: await unreadCount(me) };
  if (pathname === "/notifications/read-all" && method === "POST") {
    return { updated: Number(await rpc("mark_all_notifications_read")) || 0 };
  }
  if ((match = pathname.match(/^\/notifications\/([^/]+)(\/read)?$/))) {
    const [, id, readSuffix] = match;
    if (method === "POST" && readSuffix) {
      const row = unwrap(await supabase.from("notifications").update({ is_read: true }).eq("id", id)
        .eq("user_id", me).select(notificationFields).maybeSingle());
      if (!row) notFound("Notification");
      return notificationShape(row);
    }
    if (method === "DELETE" && !readSuffix) {
      const row = unwrap(await supabase.from("notifications").delete().eq("id", id)
        .eq("user_id", me).select("id").maybeSingle());
      if (!row) notFound("Notification");
      return { deleted: true };
    }
  }
  return undefined;
}
