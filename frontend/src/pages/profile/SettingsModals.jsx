// The three real settings sections: privacy, notification preferences, account (password / delete).
import React, { useState } from "react";
import { Check } from "lucide-react";
import { api } from "../../api/client.js";
import { FieldError, Modal, StateBox, useLoad } from "../../components/common.jsx";
import { useToast } from "../../context/ToastContext.jsx";

function Switch({ on, onClick, label }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? "switch-on" : ""}`} onClick={onClick}><span /></button>;
}

function ToggleRow({ title, hint, on, onToggle }) {
  return (
    <div className="availability-row pf-toggle-row">
      <div><b>{title}</b><small>{hint}</small></div>
      <Switch on={on} onClick={onToggle} label={title} />
    </div>
  );
}

/** Shared body: loads settings from `path`, lets the user flip toggles, saves with PUT. */
function ToggleSettings({ title, path, rows, onClose }) {
  const toast = useToast();
  const { data, loading, error: loadError, reload } = useLoad(() => api.get(path), [path]);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const values = draft || data || {};

  const save = async () => {
    setSaving(true);
    try {
      await api.put(path, values);
      toast.success("Settings saved.");
      onClose();
    } catch (err) {
      toast.error(err);
      setSaving(false);
    }
  };

  return (
    <Modal title={title} onClose={onClose}>
      <StateBox loading={loading} error={loadError} onRetry={reload}>
        {data && (
          <>
            {rows.map(r => <ToggleRow key={r.key} title={r.title} hint={r.hint} on={!!values[r.key]}
              onToggle={() => setDraft({ ...values, [r.key]: !values[r.key] })} />)}
            <button className="primary-button modal-submit pf-wide" onClick={save} disabled={saving}><Check size={15} /> {saving ? "Saving…" : "Save"}</button>
          </>
        )}
      </StateBox>
    </Modal>
  );
}

export function PrivacyModal({ onClose }) {
  return (
    <ToggleSettings title="Privacy & discovery" path="/profile/privacy" onClose={onClose} rows={[
      { key: "is_discoverable", title: "Appear in member search", hint: "Others can find you in Discover. Teammates can always see your profile." },
    ]} />
  );
}

export function NotificationPrefsModal({ onClose }) {
  return (
    <ToggleSettings title="Notification preferences" path="/profile/notification-preferences" onClose={onClose} rows={[
      { key: "applications", title: "Applications", hint: "Someone applies to your team or you get a decision." },
      { key: "invitations", title: "Invitations", hint: "You are invited to a team." },
      { key: "tasks", title: "Tasks", hint: "Tasks assigned to you or completed." },
      { key: "polls", title: "Polls", hint: "A new poll in one of your teams." },
      { key: "announcements", title: "Announcements", hint: "Team announcements." },
      { key: "urgent", title: "Urgent recruitment", hint: "Time-sensitive requests that match your skills." },
    ]} />
  );
}

export function AccountModal({ onClose, onDeleted }) {
  const toast = useToast();
  const [pw, setPw] = useState({ current_password: "", new_password: "" });
  const [pwError, setPwError] = useState(null);
  const [pwBusy, setPwBusy] = useState(false);
  const [delPassword, setDelPassword] = useState("");
  const [delError, setDelError] = useState(null);
  const [delBusy, setDelBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const changePassword = async e => {
    e.preventDefault();
    setPwBusy(true);
    setPwError(null);
    try {
      await api.post("/auth/change-password", pw);
      toast.success("Password changed.");
      setPw({ current_password: "", new_password: "" });
    } catch (err) {
      setPwError(err);
    } finally {
      setPwBusy(false);
    }
  };

  const deleteAccount = async e => {
    e.preventDefault();
    setDelBusy(true);
    setDelError(null);
    try {
      await api.del("/auth/account", { password: delPassword });
      await onDeleted();
    } catch (err) {
      setDelError(err); // includes the 409 "you still own a team" message
      setDelBusy(false);
    }
  };

  return (
    <Modal title="Account settings" onClose={onClose}>
      <form className="modal-form" onSubmit={changePassword}>
        <h3 className="pf-sub">Change password</h3>
        <label>Current password<input type="password" autoComplete="current-password" required value={pw.current_password}
          onChange={e => setPw(p => ({ ...p, current_password: e.target.value }))} /><FieldError error={pwError} field="current_password" /></label>
        <label>New password <small>At least 8 characters with a letter and a number</small>
          <input type="password" autoComplete="new-password" required value={pw.new_password}
            onChange={e => setPw(p => ({ ...p, new_password: e.target.value }))} /><FieldError error={pwError} field="new_password" /></label>
        {pwError && !pwError.fields && <small className="field-error">{pwError.message}</small>}
        <button className="primary-button modal-submit" disabled={pwBusy}>{pwBusy ? "Saving…" : "Change password"}</button>
      </form>

      <hr className="pf-rule" />
      <form className="modal-form" onSubmit={deleteAccount}>
        <h3 className="pf-sub pf-danger-text">Delete account</h3>
        <p className="profile-muted">This permanently removes your profile, memberships and notifications. If you own a team, transfer or delete it first.</p>
        {!confirming
          ? <button type="button" className="small-outline pf-danger" onClick={() => setConfirming(true)}>Delete my account…</button>
          : (
            <>
              <label>Confirm with your password<input type="password" autoComplete="current-password" required value={delPassword}
                onChange={e => setDelPassword(e.target.value)} /><FieldError error={delError} field="password" /></label>
              {delError && <small className="field-error">{delError.message}</small>}
              <button className="primary-button modal-submit pf-danger-fill" disabled={delBusy}>{delBusy ? "Deleting…" : "Permanently delete account"}</button>
            </>
          )}
      </form>
    </Modal>
  );
}
