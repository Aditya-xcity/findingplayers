// "Request join" modal: optional message, then POST /teams/<id>/applications.
import React, { useState } from "react";
import { api } from "../../api/client.js";
import { Modal } from "../../components/common.jsx";
import { useToast } from "../../context/ToastContext.jsx";

/** team = {id, name}; emergencyId is set when applying to an urgent request. */
export default function JoinModal({ team, emergencyId, requirementId, onClose, onApplied }) {
  const toast = useToast();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async e => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = {};
      if (message.trim()) body.message = message.trim();
      if (emergencyId) body.emergency_id = emergencyId;
      if (requirementId) body.requirement_id = requirementId;
      await api.post(`/teams/${team.id}/applications`, body);
      toast.success(`Request sent to ${team.name}.`);
      onApplied(team.id);
      onClose();
    } catch (err) {
      toast.error(err); // the server message explains 409s (full, duplicate, ...)
      if (err.status === 409 && /pending/i.test(err.message)) onApplied(team.id);
      if (err.status === 409) onClose();
      setBusy(false);
    }
  };

  return (
    <Modal title={`Join ${team.name}`} onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <label>Message to the team <small>(optional)</small>
          <textarea value={message} onChange={e => setMessage(e.target.value)} maxLength={1000}
            placeholder="Tell them what you can contribute..." />
        </label>
        <button className="primary-button modal-submit" disabled={busy}>{busy ? "Sending..." : "Send request"}</button>
      </form>
    </Modal>
  );
}
