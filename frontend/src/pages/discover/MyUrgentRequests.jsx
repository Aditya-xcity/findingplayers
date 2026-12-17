// Urgent requests posted by teams I manage, with a Close button (shown on the Urgent tab).
import React from "react";
import { api } from "../../api/client.js";
import { SectionTitle, StateBox, useLoad } from "../../components/common.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import { timeLeft } from "./format.js";

export default function MyUrgentRequests({ refreshKey, onChanged }) {
  const toast = useToast();
  const { data, loading, error, reload } = useLoad(() => api.get("/emergency/mine"), [refreshKey]);
  const open = (data || []).filter(e => e.status === "open");
  if (!loading && !error && open.length === 0) return null; // nothing to manage: stay out of the way

  const close = async id => {
    try {
      await api.post(`/emergency/${id}/close`);
      toast.success("Urgent request closed.");
      reload();
      onChanged();
    } catch (err) { toast.error(err); }
  };

  return (
    <div className="dc-mine">
      <SectionTitle title="Your urgent requests" />
      <StateBox loading={loading} error={error} onRetry={reload}>
        {open.map(e => (
          <div className="panel dc-row dc-mine-row" key={e.id}>
            <div><b>{e.title}</b><small>{e.team.name} · {e.role_needed} · {timeLeft(e.deadline)}</small></div>
            <button className="small-outline" onClick={() => close(e.id)}>Close</button>
          </div>
        ))}
      </StateBox>
    </div>
  );
}
