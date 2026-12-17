// Add or edit one project / experience entry. `project` is null when adding.
import React, { useState } from "react";
import { Check } from "lucide-react";
import { api } from "../../api/client.js";
import { FieldError, Modal } from "../../components/common.jsx";

export default function ProjectModal({ project, onClose, onSaved }) {
  const [form, setForm] = useState({
    title: project?.title || "", description: project?.description || "", project_url: project?.project_url || "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const set = key => e => setForm(f => ({ ...f, [key]: e.target.value }));

  const submit = async e => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const saved = project
        ? await api.put(`/profile/projects/${project.id}`, form)
        : await api.post("/profile/projects", form);
      onSaved(saved, !project);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  };

  return (
    <Modal title={project ? "Edit project" : "Add a project"} onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <label>Title<input required maxLength={150} value={form.title} onChange={set("title")} /><FieldError error={error} field="title" /></label>
        <label>Description<textarea maxLength={2000} value={form.description} onChange={set("description")} /><FieldError error={error} field="description" /></label>
        <label>Link <small>Optional</small><input value={form.project_url} onChange={set("project_url")} placeholder="https://..." /><FieldError error={error} field="project_url" /></label>
        {error && !error.fields && <small className="field-error">{error.message}</small>}
        <button className="primary-button modal-submit" disabled={saving}><Check size={15} /> {saving ? "Saving…" : "Save project"}</button>
      </form>
    </Modal>
  );
}
