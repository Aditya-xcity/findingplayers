// Form used to create or edit a task. `members` = [{id, name}], `initial` = existing task (edit) or null (create).
import React, { useState } from "react";
import { FieldError } from "../../components/common.jsx";

export default function TaskForm({ members, initial, onSubmit, onCancel, submitLabel }) {
  const [form, setForm] = useState({
    title: initial?.title || "",
    description: initial?.description || "",
    assignee_id: initial?.assignee ? String(initial.assignee.id) : "",
    priority: initial?.priority || "medium",
    due_date: initial?.due_date || "",
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = field => e => setForm(f => ({ ...f, [field]: e.target.value }));

  const submit = async e => {
    e.preventDefault();
    if (busy) return;
    if (!form.title.trim()) { setError({ fields: { title: "Enter a title." } }); return; }
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        title: form.title.trim(),
        description: form.description.trim() || null,
        assignee_id: form.assignee_id || null,
        priority: form.priority,
        due_date: form.due_date || null,
      });
    } catch (err) {
      setError(err); // server message is shown inline; the parent also toasts
      setBusy(false);
    }
  };

  return (
    <form className="modal-form ws-form" onSubmit={submit} noValidate>
      <label>Title
        <input value={form.title} onChange={set("title")} maxLength={200} placeholder="What needs to be done?" autoFocus />
        <FieldError error={error} field="title" />
      </label>
      <label>Description <small>(optional)</small>
        <textarea value={form.description} onChange={set("description")} maxLength={5000} />
      </label>
      <div className="ws-form-row">
        <label>Assignee
          <select value={form.assignee_id} onChange={set("assignee_id")}>
            <option value="">Unassigned</option>
            {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <FieldError error={error} field="assignee_id" />
        </label>
        <label>Priority
          <select value={form.priority} onChange={set("priority")}>
            <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
          </select>
        </label>
        <label>Due date
          <input type="date" value={form.due_date} onChange={set("due_date")} />
          <FieldError error={error} field="due_date" />
        </label>
      </div>
      <div className="ws-form-actions">
        {onCancel && <button type="button" className="small-outline" onClick={onCancel}>Cancel</button>}
        <button className="primary-button" disabled={busy}>{busy ? "Saving…" : submitLabel}</button>
      </div>
    </form>
  );
}
