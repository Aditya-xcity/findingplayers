// Add / edit one recruitment requirement. `requirement` is null when adding.
import React, { useState } from "react";
import { Check, Plus } from "lucide-react";
import { api } from "../../api/client.js";
import { FieldError, Modal } from "../../components/common.jsx";
import useAction from "./useAction.js";

export default function RequirementModal({ teamId, requirement, onClose, onSaved }) {
  const { run, busy } = useAction();
  const [error, setError] = useState(null);
  const [form, setForm] = useState({
    role_title: requirement?.role_title || "",
    skills: requirement ? requirement.skills.join(", ") : "",
    slots: requirement?.slots ?? 1,
    minimum_cgpa: requirement?.minimum_cgpa ?? "",
    is_open: requirement ? requirement.is_open : true,
  });
  const set = (field, value) => setForm(f => ({ ...f, [field]: value }));

  const submit = async e => {
    e.preventDefault();
    setError(null);
    const body = { ...form, slots: Number(form.slots), minimum_cgpa: form.minimum_cgpa === "" ? null : Number(form.minimum_cgpa), skills: form.skills.split(",").map(s => s.trim()).filter(Boolean) };
    const ok = await run(async () => {
      try {
        if (requirement) await api.put(`/teams/${teamId}/requirements/${requirement.id}`, body);
        else await api.post(`/teams/${teamId}/requirements`, body);
      } catch (err) { setError(err); throw err; }
    }, requirement ? "Requirement updated" : "Requirement added");
    if (ok) { onSaved(); onClose(); }
  };

  return (
    <Modal title={requirement ? "Edit requirement" : "Add a requirement"} onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <label>Role
          <input required maxLength={100} value={form.role_title} onChange={e => set("role_title", e.target.value)} placeholder="e.g. Backend developer" />
          <FieldError error={error} field="role_title" />
        </label>
        <label>Skills <small>Separate skills with commas</small>
          <input value={form.skills} onChange={e => set("skills", e.target.value)} placeholder="Flask, SQL" />
          <FieldError error={error} field="skills" />
        </label>
        <label>Open positions
          <input type="number" min={form.is_open ? 1 : 0} max="20" value={form.slots} onChange={e => set("slots", e.target.value)} />
          <FieldError error={error} field="slots" />
        </label>
        <label>Minimum CGPA <small>(optional, out of 10)</small>
          <input type="number" min={0} max={10} step="0.01" value={form.minimum_cgpa} onChange={e => set("minimum_cgpa", e.target.value)} />
          <FieldError error={error} field="minimum_cgpa" />
        </label>
        <label className="mt-check">
          <input type="checkbox" checked={form.is_open} onChange={e => set("is_open", e.target.checked)} />
          Still looking for this role
        </label>
        <button className="primary-button modal-submit" disabled={busy}>
          {requirement ? <><Check size={15} /> Save</> : <><Plus size={15} /> Add requirement</>}
        </button>
      </form>
    </Modal>
  );
}
