// Announcements tab: everyone reads; owners and admins post and delete.
import React, { useState } from "react";
import { Trash2 } from "lucide-react";
import { api } from "../../api/client.js";
import { FieldError, StateBox, useLoad } from "../../components/common.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import { timeAgo } from "./format.js";
import useWorkspaceRealtime from "./useWorkspaceRealtime.js";

export default function Announcements({ teamId, role }) {
  const toast = useToast();
  const canPost = role === "owner" || role === "admin";
  const { data, loading, error, reload } = useLoad(() => api.get(`/teams/${teamId}/announcements`), [teamId]);
  useWorkspaceRealtime(teamId, ["announcements"], reload);
  const [form, setForm] = useState({ title: "", body: "" });
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);

  const post = async e => {
    e.preventDefault();
    if (busy) return;
    const fields = {};
    if (!form.title.trim()) fields.title = "Enter a title.";
    if (!form.body.trim()) fields.body = "Enter a message.";
    if (Object.keys(fields).length) { setFormError({ fields }); return; }
    setBusy(true);
    setFormError(null);
    try {
      await api.post(`/teams/${teamId}/announcements`, { title: form.title.trim(), body: form.body.trim() });
      toast.success("Announcement posted. Your team has been notified.");
      setForm({ title: "", body: "" });
      reload();
    } catch (err) { setFormError(err); toast.error(err); }
    setBusy(false);
  };

  const remove = async a => {
    if (!window.confirm(`Delete announcement "${a.title}"?`)) return;
    try {
      await api.del(`/announcements/${a.id}`);
      toast.success("Announcement deleted.");
      reload();
    } catch (err) { toast.error(err); }
  };

  const list = data || [];
  return (
    <div>
      {canPost && (
        <form className="modal-form sub-panel ws-new" onSubmit={post} noValidate>
          <label>Title
            <input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} maxLength={200} />
            <FieldError error={formError} field="title" />
          </label>
          <label>Message
            <textarea value={form.body} onChange={e => setForm(f => ({ ...f, body: e.target.value }))} maxLength={5000} />
            <FieldError error={formError} field="body" />
          </label>
          <div className="ws-form-actions"><button className="primary-button" disabled={busy}>{busy ? "Posting…" : "Post announcement"}</button></div>
        </form>
      )}
      <StateBox loading={loading} error={error} onRetry={reload} empty={list.length === 0} emptyText="No announcements yet.">
        {list.map(a => (
          <div className="sub-panel ws-announcement" key={a.id}>
            <div className="sub-panel-head">
              <h3>{a.title}</h3>
              {canPost && <button className="icon-button" aria-label="Delete announcement" onClick={() => remove(a)}><Trash2 size={14} /></button>}
            </div>
            <p className="ws-body">{a.body}</p>
            <small className="muted-small">{a.author.name} · {timeAgo(a.created_at)}</small>
          </div>
        ))}
      </StateBox>
    </div>
  );
}
