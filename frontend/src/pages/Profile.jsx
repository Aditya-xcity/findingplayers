// Profile tab: hero, skills/interests, projects, links, availability, preferred events and real settings.
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, ExternalLink, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "../api/client.js";
import { Avatar, StateBox, useLoad } from "../components/common.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import EditProfileModal from "./profile/EditProfileModal.jsx";
import ProjectModal from "./profile/ProjectModal.jsx";
import { AccountModal, NotificationPrefsModal, PrivacyModal } from "./profile/SettingsModals.jsx";
import "./Profile.css";

const safeHref = u => (/^https?:\/\//i.test(u || "") ? u : undefined);

export default function Profile() {
  const { refreshUser, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useLoad(() => api.get("/profile"), []);
  const [override, setOverride] = useState(null); // newer copy of the profile after local changes
  const [modal, setModal] = useState(null);       // "edit" | "project" | "privacy" | "notifications" | "account"
  const [editingProject, setEditingProject] = useState(null);
  const [savingAvail, setSavingAvail] = useState(false);
  const [uploading, setUploading] = useState(false);

  const p = override || data;
  const update = next => setOverride(next);

  const onPhoto = async e => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try { update(await api.post("/profile/photo", { file })); await refreshUser(); toast.success("Profile photo updated."); }
    catch (err) { toast.error(err); }
    finally { setUploading(false); }
  };

  const onProfileSaved = async saved => {
    update(saved);
    setModal(null);
    toast.success("Profile saved.");
    try { await refreshUser(); } catch { /* header avatar refreshes on next load */ }
  };

  const onProjectSaved = (project, isNew) => {
    update({ ...p, projects: isNew ? [...p.projects, project] : p.projects.map(x => (x.id === project.id ? project : x)) });
    setModal(null);
    toast.success(isNew ? "Project added." : "Project updated.");
  };

  const deleteProject = async project => {
    if (!window.confirm(`Delete "${project.title}"?`)) return;
    try {
      await api.del(`/profile/projects/${project.id}`);
      update({ ...p, projects: p.projects.filter(x => x.id !== project.id) });
      toast.success("Project deleted.");
    } catch (err) {
      toast.error(err);
    }
  };

  // Optimistic: flip the switch at once, roll back if the server refuses.
  const toggleAvailability = async () => {
    const previous = p;
    const next = p.availability === "available" ? "busy" : "available";
    update({ ...p, availability: next });
    setSavingAvail(true);
    try {
      await api.patch("/profile/availability", { availability: next });
      refreshUser().catch(() => {});
    } catch (err) {
      update(previous);
      toast.error(err);
    } finally {
      setSavingAvail(false);
    }
  };

  const onAccountDeleted = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  const openProject = project => { setEditingProject(project); setModal("project"); };
  const available = p?.availability === "available";

  return (
    <div className="page-content">
      <div className="page-heading"><div><h1>My Profile</h1><p>Manage your public profile and control how teammates find you.</p></div></div>
      <StateBox loading={loading && !p} error={!p && error} onRetry={reload}>
        {p && (
          <>
            <section className="panel profile-hero">
              <div style={{ display: "grid", gap: 6, justifyItems: "center" }}><Avatar initials={p.initials} photo={p.photo_url} /><label className="small-outline" style={{ cursor: uploading ? "wait" : "pointer" }}>{uploading ? "Uploading…" : "Photo"}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={onPhoto} disabled={uploading} aria-label="Upload profile photo" style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} /></label></div>
              <div className="profile-hero-copy">
                <h2>{p.name}</h2>
                {p.username && <small>@{p.username}</small>}
                <p>{[p.college, p.course, p.location].filter(Boolean).join(" · ") || "Add your course and location"}</p>
                <span>{p.bio || "Add a short bio so teammates know who you are."}</span>
              </div>
              <button className="primary-button edit-profile-button" onClick={() => setModal("edit")}>Edit profile</button>
            </section>

            <div className="profile-grid">
              <div className="profile-left-col">
                <section className="panel profile-info-panel">
                  <div className="profile-panel-heading"><h3>Skills</h3><button className="small-outline" onClick={() => setModal("edit")}><Plus size={13} /> Add skill</button></div>
                  {p.skills.length === 0 ? <p className="profile-muted">No skills yet.</p> : (
                    <div className="tag-list profile-tags-list">
                      {p.skills.map(s => <span key={s.name} title={s.proficiency}>{s.name} <em className="pf-level-tag">{s.proficiency}</em></span>)}
                    </div>
                  )}
                  <div className="thin-divider" />
                  <h3>Interests</h3>
                  {p.interests.length === 0 ? <p className="profile-muted">No interests yet.</p> : (
                    <div className="tag-list profile-tags-list">{p.interests.map(s => <span key={s}>{s}</span>)}</div>
                  )}
                </section>

                <section className="panel profile-info-panel">
                  <div className="profile-panel-heading"><h3>Projects and experience</h3>
                    <button className="small-outline" onClick={() => openProject(null)}><Plus size={13} /> Add project</button></div>
                  {p.projects.length === 0 && <p className="profile-muted">No projects yet. Add one to show what you have built.</p>}
                  {p.projects.map(project => (
                    <div className="project-row" key={project.id}>
                      <div>
                        <b>{project.title}</b>
                        {project.description && <small>{project.description}</small>}
                        {project.project_url && <a className="project-link" href={safeHref(project.project_url)} target="_blank" rel="noreferrer">Open link <ExternalLink size={12} /></a>}
                      </div>
                      <div className="pf-row-actions">
                        <button className="icon-button" aria-label={`Edit ${project.title}`} onClick={() => openProject(project)}><Pencil size={14} /></button>
                        <button className="icon-button" aria-label={`Delete ${project.title}`} onClick={() => deleteProject(project)}><Trash2 size={14} /></button>
                      </div>
                    </div>
                  ))}
                </section>

                <section className="panel profile-info-panel">
                  <h3>Links and achievements</h3>
                  <div className="pf-links">
                    {[["GitHub", p.github_url], ["LinkedIn", p.linkedin_url], ["Portfolio", p.portfolio_url]].map(([label, url]) => (
                      <div key={label} className="pf-link-row"><span>{label}</span>
                        {url ? <a href={safeHref(url)} target="_blank" rel="noreferrer">{url} <ExternalLink size={11} /></a> : <em>Not added</em>}</div>
                    ))}
                  </div>
                  <div className="thin-divider" />
                  <p className="profile-muted pf-pre">{p.achievements || "No achievements added yet."}</p>
                </section>
              </div>

              <div className="profile-right-col">
                <section className="panel profile-info-panel">
                  <h3>Availability</h3>
                  <div className="availability-row">
                    <div><b>Open to team invitations</b><small>{available ? "You show as available." : "You show as busy."}</small></div>
                    <button className={`switch ${available ? "switch-on" : ""}`} role="switch" aria-checked={available}
                      aria-label="Availability" disabled={savingAvail} onClick={toggleAvailability}><span /></button>
                  </div>
                  <div className="thin-divider" />
                  <h3>Academic profile</h3>
                  <p className="profile-muted">CGPA: {p.cgpa ?? "Not set"} · Semester: {p.semester ?? "Not set"}</p>
                  {p.leetcode_id && <p className="profile-muted">LeetCode: {p.leetcode_id}</p>}
                  <div className="thin-divider" />
                  <h3>Experience</h3>
                  <p className="profile-muted">{p.experience_level} · {p.exp_yrs} {p.exp_yrs === 1 ? "year" : "years"}</p>
                  <div className="thin-divider" />
                  <h3>Preferred events</h3>
                  <p className="profile-muted">{p.preferred_events || "Not set yet."}</p>
                </section>

                <section className="panel profile-info-panel settings-panel">
                  <h3>Settings</h3>
                  <button onClick={() => setModal("privacy")}>Privacy &amp; discovery<ChevronRight size={16} /></button>
                  <button onClick={() => setModal("notifications")}>Notification preferences<ChevronRight size={16} /></button>
                  <button onClick={() => setModal("account")}>Account settings<ChevronRight size={16} /></button>
                </section>
              </div>
            </div>
          </>
        )}
      </StateBox>

      {modal === "edit" && p && <EditProfileModal profile={p} onClose={() => setModal(null)} onSaved={onProfileSaved} />}
      {modal === "project" && <ProjectModal project={editingProject} onClose={() => setModal(null)} onSaved={onProjectSaved} />}
      {modal === "privacy" && <PrivacyModal onClose={() => setModal(null)} />}
      {modal === "notifications" && <NotificationPrefsModal onClose={() => setModal(null)} />}
      {modal === "account" && <AccountModal onClose={() => setModal(null)} onDeleted={onAccountDeleted} />}
    </div>
  );
}
