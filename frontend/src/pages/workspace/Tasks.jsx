// Tasks tab: create form, filters, list with status control, edit and delete where the server allows it.
import React, { useState } from "react";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "../../api/client.js";
import { Modal, StateBox, useLoad } from "../../components/common.jsx";
import { useAuth } from "../../context/AuthContext.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import TaskForm from "./TaskForm.jsx";
import useWorkspaceRealtime from "./useWorkspaceRealtime.js";
import { fmtDate, PRIORITY_LABEL, STATUS_LABEL } from "./format.js";

export default function Tasks({ teamId, role }) {
  const { user } = useAuth();
  const toast = useToast();
  const [status, setStatus] = useState("");
  const [mineOnly, setMineOnly] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);

  const tasks = useLoad(() => api.get(`/teams/${teamId}/tasks`, { status, assignee_id: mineOnly ? "me" : "" }),
    [teamId, status, mineOnly]);
  // The dashboard already lists every member, so we reuse it for the assignee dropdown.
  const people = useLoad(() => api.get(`/teams/${teamId}/dashboard`), [teamId]);
  useWorkspaceRealtime(teamId, ["tasks"], options => { tasks.reload(options); people.reload(options); });
  const members = (people.data?.by_member || []).map(m => m.user);

  const isManager = role === "owner" || role === "admin";
  const canEdit = t => isManager || t.created_by.id === user.id;
  const canChangeStatus = t => canEdit(t) || t.assignee?.id === user.id;

  const create = async body => {
    try {
      await api.post(`/teams/${teamId}/tasks`, body);
      toast.success("Task created.");
      setShowForm(false);
      tasks.reload();
    } catch (err) { toast.error(err); throw err; }
  };

  const save = async body => {
    try {
      await api.put(`/tasks/${editing.id}`, body);
      toast.success("Task updated.");
      setEditing(null);
      tasks.reload();
    } catch (err) { toast.error(err); throw err; }
  };

  const changeStatus = async (task, next) => {
    try {
      await api.patch(`/tasks/${task.id}/status`, { status: next });
      toast.success(`Moved to ${STATUS_LABEL[next]}.`);
      tasks.reload();
    } catch (err) { toast.error(err); }
  };

  const remove = async task => {
    if (!window.confirm(`Delete task "${task.title}"?`)) return;
    try {
      await api.del(`/tasks/${task.id}`);
      toast.success("Task deleted.");
      tasks.reload();
    } catch (err) { toast.error(err); }
  };

  const list = tasks.data || [];
  return (
    <div className="tasks-content">
      <div className="ws-toolbar">
        <div className="segmented">
          {[["", "All"], ["todo", "To do"], ["in_progress", "In progress"], ["done", "Done"]].map(([v, label]) => (
            <button key={v} className={status === v ? "selected" : ""} onClick={() => setStatus(v)}>{label}</button>
          ))}
        </div>
        <label className="ws-check"><input type="checkbox" checked={mineOnly} onChange={e => setMineOnly(e.target.checked)} /> Assigned to me</label>
        <button className="primary-button ws-push" onClick={() => setShowForm(s => !s)}><Plus size={14} /> New task</button>
      </div>

      {showForm && (
        <div className="sub-panel ws-new">
          <TaskForm members={members} onSubmit={create} onCancel={() => setShowForm(false)} submitLabel="Create task" />
        </div>
      )}

      <StateBox loading={tasks.loading} error={tasks.error} onRetry={tasks.reload} empty={list.length === 0}
        emptyText="No tasks match. Use New task to create one.">
        {list.map(t => (
          <div className="task-full-row ws-task" key={t.id}>
            <span className={`task-check ${t.status === "done" ? "checked" : ""}`}>{t.status === "done" && <Check size={11} />}</span>
            <span className={t.status === "done" ? "task-done" : ""}>
              <b>{t.title}</b>
              <small>
                {t.assignee ? t.assignee.name : "Unassigned"} · {fmtDate(t.due_date)}
                {t.is_overdue && <em className="ws-overdue"> Overdue</em>}
              </small>
              {t.description && <small className="ws-desc">{t.description}</small>}
            </span>
            <span className={`ws-badge ws-${t.priority}`}>{PRIORITY_LABEL[t.priority]}</span>
            <select className="ws-status" value={t.status} disabled={!canChangeStatus(t)} aria-label="Status"
              onChange={e => changeStatus(t, e.target.value)}>
              {Object.entries(STATUS_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
            {canEdit(t) && (
              <span className="ws-icons">
                <button className="icon-button" aria-label="Edit task" onClick={() => setEditing(t)}><Pencil size={14} /></button>
                <button className="icon-button" aria-label="Delete task" onClick={() => remove(t)}><Trash2 size={14} /></button>
              </span>
            )}
          </div>
        ))}
      </StateBox>

      {editing && (
        <Modal title="Edit task" onClose={() => setEditing(null)}>
          <TaskForm members={members} initial={editing} onSubmit={save} onCancel={() => setEditing(null)} submitLabel="Save changes" />
        </Modal>
      )}
    </div>
  );
}
