// "Post urgent request" modal -> POST /teams/<id>/emergency (owner/admin only).
import React, { useState } from "react";
import { api } from "../../api/client.js";
import { FieldError, Modal, StateBox } from "../../components/common.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import useManagedTeams from "./useManagedTeams.js";

export default function UrgentPostModal({ onClose, onPosted }) {
  const toast = useToast();
  const { teams, loading, error, reload } = useManagedTeams();
  const [form, setForm] = useState({ team_id: "", title: "", role_needed: "", skills: "", slots: 1, deadline: "", description: "", minimum_cgpa: "" });
  const [busy, setBusy] = useState(false);
  const [fieldErr, setFieldErr] = useState(null);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const teamId = form.team_id || (teams[0] && String(teams[0].id)) || "";

  const submit = async e => {
    e.preventDefault();
    setBusy(true);
    setFieldErr(null);
    try {
      await api.post(`/teams/${teamId}/emergency`, {
        title: form.title, role_needed: form.role_needed, skills: form.skills,
        slots: Number(form.slots), deadline: form.deadline, description: form.description, minimum_cgpa: form.minimum_cgpa === "" ? null : Number(form.minimum_cgpa),
      });
      toast.success("Urgent request posted.");
      onPosted();
      onClose();
    } catch (err) {
      setFieldErr(err);
      toast.error(err);
      setBusy(false);
    }
  };

  return (
    <Modal title="Post urgent request" onClose={onClose}>
      <StateBox loading={loading} error={error} onRetry={reload} empty={teams.length === 0}
        emptyText="You do not own or manage a team yet. Create a team in My Teams first.">
        <form className="modal-form" onSubmit={submit}>
          <label>Team
            <select value={teamId} onChange={e => set("team_id", e.target.value)}>
              {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label>Title
            <input value={form.title} onChange={e => set("title", e.target.value)} maxLength={150} required placeholder="Need a developer before Friday" />
            <FieldError error={fieldErr} field="title" />
          </label>
          <label>Role needed
            <input value={form.role_needed} onChange={e => set("role_needed", e.target.value)} maxLength={100} required placeholder="Backend developer" />
            <FieldError error={fieldErr} field="role_needed" />
          </label>
          <label>Skills <small>(comma separated)</small>
            <input value={form.skills} onChange={e => set("skills", e.target.value)} placeholder="Python, Flask" />
            <FieldError error={fieldErr} field="skills" />
          </label>
          <label>Spots
            <input type="number" min={1} max={20} value={form.slots} onChange={e => set("slots", e.target.value)} />
            <FieldError error={fieldErr} field="slots" />
          </label>
          <label>Minimum CGPA <small>(optional, out of 10)</small>
            <input type="number" min={0} max={10} step="0.01" value={form.minimum_cgpa} onChange={e => set("minimum_cgpa", e.target.value)} />
            <FieldError error={fieldErr} field="minimum_cgpa" />
          </label>
          <label>Deadline
            <input type="datetime-local" value={form.deadline} onChange={e => set("deadline", e.target.value)} required />
            <FieldError error={fieldErr} field="deadline" />
          </label>
          <label>Description <small>(optional)</small>
            <textarea value={form.description} onChange={e => set("description", e.target.value)} maxLength={2000} />
          </label>
          <button className="primary-button modal-submit" disabled={busy}>{busy ? "Posting..." : "Post request"}</button>
        </form>
      </StateBox>
    </Modal>
  );
}
