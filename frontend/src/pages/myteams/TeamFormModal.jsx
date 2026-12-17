// Create-team and edit-team form (same fields). `team` is null when creating.
import React, { useState } from "react";
import { Check, Plus } from "lucide-react";
import { api } from "../../api/client.js";
import { FieldError, Modal } from "../../components/common.jsx";
import useAction from "./useAction.js";

const EVENT_TYPES = ["Project", "Hackathon", "Competition", "Research"];

export default function TeamFormModal({ team, onClose, onSaved }) {
  const { run, busy } = useAction();
  const [error, setError] = useState(null);
  const [form, setForm] = useState({
    name: team?.name || "",
    event_type: team?.event_type || "Project",
    event_name: team?.event_name || "",
    description: team?.description || "",
    skills: team ? team.skills.join(", ") : "",
    capacity: team?.capacity || 4,
    is_recruiting: team ? team.is_recruiting : true,
  });
  const set = (field, value) => setForm(f => ({ ...f, [field]: value }));

  // keep the ApiError so field messages can be shown under each input (run() only shows the toast)
  const submit = async e => {
    e.preventDefault();
    setError(null);
    const body = { ...form, capacity: Number(form.capacity), skills: form.skills.split(",").map(s => s.trim()).filter(Boolean) };
    let saved = null;
    const ok = await run(async () => {
      try {
        saved = team ? await api.put(`/teams/${team.id}`, body) : await api.post("/teams", body);
      } catch (err) { setError(err); throw err; }
    }, team ? "Team updated" : "Team created");
    if (ok) { onSaved(saved); onClose(); }
  };

  return (
    <Modal title={team ? "Edit team" : "Create a team"} onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <label>Team name
          <input required value={form.name} onChange={e => set("name", e.target.value)} placeholder="e.g. Campus App Builders" />
          <FieldError error={error} field="name" />
        </label>
        <label>Team type
          <select value={form.event_type} onChange={e => set("event_type", e.target.value)}>
            {EVENT_TYPES.map(t => <option key={t}>{t}</option>)}
          </select>
          <FieldError error={error} field="event_type" />
        </label>
        <label>Event name <small>Optional, e.g. Smart India Hackathon 2026</small>
          <input value={form.event_name} onChange={e => set("event_name", e.target.value)} />
          <FieldError error={error} field="event_name" />
        </label>
        <label>Description
          <textarea required value={form.description} onChange={e => set("description", e.target.value)} placeholder="What will your team work on?" />
          <FieldError error={error} field="description" />
        </label>
        <label>Skills needed <small>Separate skills with commas</small>
          <input value={form.skills} onChange={e => set("skills", e.target.value)} placeholder="React, Python, UI/UX" />
          <FieldError error={error} field="skills" />
        </label>
        <label>Team capacity
          <input type="number" min="2" max="50" value={form.capacity} onChange={e => set("capacity", e.target.value)} />
          <FieldError error={error} field="capacity" />
        </label>
        {team && (
          <label className="mt-check">
            <input type="checkbox" checked={form.is_recruiting} onChange={e => set("is_recruiting", e.target.checked)} />
            Open for new applications
          </label>
        )}
        <button className="primary-button modal-submit" disabled={busy}>
          {team ? <><Check size={15} /> Save changes</> : <><Plus size={15} /> Create team</>}
        </button>
      </form>
    </Modal>
  );
}
