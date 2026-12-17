// "Invite to my team" modal: pick one of the teams I manage, optional message.
import React, { useState } from "react";
import { api } from "../../api/client.js";
import { Modal, StateBox } from "../../components/common.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import useManagedTeams from "./useManagedTeams.js";

export default function InviteModal({ person, onClose }) {
  const toast = useToast();
  const { teams, loading, error, reload } = useManagedTeams();
  const [teamId, setTeamId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const chosen = teamId || (teams[0] && String(teams[0].id)) || "";

  const submit = async e => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = { user_id: person.id };
      if (message.trim()) body.message = message.trim();
      await api.post(`/teams/${chosen}/invitations`, body);
      toast.success(`Invitation sent to ${person.name}.`);
      onClose();
    } catch (err) {
      toast.error(err);
      setBusy(false);
    }
  };

  return (
    <Modal title={`Invite ${person.name}`} onClose={onClose}>
      <StateBox loading={loading} error={error} onRetry={reload} empty={teams.length === 0}
        emptyText="You do not own or manage a team yet. Create a team in My Teams first.">
        <form className="modal-form" onSubmit={submit}>
          <label>Team
            <select value={chosen} onChange={e => setTeamId(e.target.value)}>
              {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label>Message <small>(optional)</small>
            <textarea value={message} onChange={e => setMessage(e.target.value)} maxLength={1000}
              placeholder="Why would they be a great fit?" />
          </label>
          <button className="primary-button modal-submit" disabled={busy}>{busy ? "Sending..." : "Send invitation"}</button>
        </form>
      </StateBox>
    </Modal>
  );
}
