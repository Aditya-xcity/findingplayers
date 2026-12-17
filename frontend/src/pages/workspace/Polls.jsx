// Polls tab: create a poll (2-8 options), vote (and change vote), see live result bars, close a poll.
import React, { useState } from "react";
import { Plus, X } from "lucide-react";
import { api } from "../../api/client.js";
import { FieldError, StateBox, useLoad } from "../../components/common.jsx";
import { useAuth } from "../../context/AuthContext.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import { fmtDateTime } from "./format.js";
import useWorkspaceRealtime from "./useWorkspaceRealtime.js";

function NewPoll({ teamId, onCreated }) {
  const toast = useToast();
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [closesAt, setClosesAt] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const setOption = (i, value) => setOptions(o => o.map((x, j) => (j === i ? value : x)));

  const submit = async e => {
    e.preventDefault();
    if (busy) return;
    const filled = options.map(o => o.trim()).filter(Boolean);
    if (!question.trim()) { setError({ fields: { question: "Enter a question." } }); return; }
    if (filled.length < 2) { setError({ fields: { options: "Add at least 2 options." } }); return; }
    setBusy(true);
    setError(null);
    try {
      await api.post(`/teams/${teamId}/polls`, { question: question.trim(), options: filled, closes_at: closesAt || null });
      toast.success("Poll created.");
      setQuestion(""); setOptions(["", ""]); setClosesAt("");
      onCreated();
    } catch (err) {
      setError(err);
      toast.error(err);
    }
    setBusy(false);
  };

  return (
    <form className="modal-form sub-panel ws-new" onSubmit={submit} noValidate>
      <label>Question
        <input value={question} onChange={e => setQuestion(e.target.value)} maxLength={255} placeholder="What should we decide?" />
        <FieldError error={error} field="question" />
      </label>
      <div className="ws-options">
        <span className="muted-small">Options (2 to 8)</span>
        {options.map((o, i) => (
          <div className="ws-option-row" key={i}>
            <input value={o} onChange={e => setOption(i, e.target.value)} maxLength={150} placeholder={`Option ${i + 1}`} />
            {options.length > 2 && (
              <button type="button" className="icon-button" aria-label="Remove option" onClick={() => setOptions(os => os.filter((_, j) => j !== i))}><X size={14} /></button>
            )}
          </div>
        ))}
        <FieldError error={error} field="options" />
        {options.length < 8 && <button type="button" className="small-outline ws-add" onClick={() => setOptions(o => [...o, ""])}><Plus size={12} /> Add option</button>}
      </div>
      <label>Closes at <small>(optional)</small>
        <input type="datetime-local" value={closesAt} onChange={e => setClosesAt(e.target.value)} />
        <FieldError error={error} field="closes_at" />
      </label>
      <div className="ws-form-actions"><button className="primary-button" disabled={busy}>{busy ? "Creating…" : "Create poll"}</button></div>
    </form>
  );
}

function PollCard({ poll, role, onChanged }) {
  const { user } = useAuth();
  const toast = useToast();
  const closed = poll.status === "closed";
  const canClose = !closed && (role === "owner" || role === "admin" || poll.created_by.id === user.id);

  const vote = async option => {
    try {
      await api.post(`/polls/${poll.id}/vote`, { option_id: option.id });
      toast.success(poll.my_vote_option_id ? "Vote changed." : "Vote recorded.");
    } catch (err) { toast.error(err); }
    onChanged(); // always refresh: a 409 means the poll just closed
  };

  const close = async () => {
    if (!window.confirm("Close this poll? Nobody can vote afterwards.")) return;
    try {
      await api.post(`/polls/${poll.id}/close`);
      toast.success("Poll closed.");
    } catch (err) { toast.error(err); }
    onChanged();
  };

  return (
    <div className="poll-card ws-poll">
      <div className="ws-poll-head">
        <h3>{poll.question}</h3>
        <span className={`ws-badge ${closed ? "ws-low" : "ws-medium"}`}>{closed ? "Closed" : "Open"}</span>
      </div>
      <p className="muted-small">
        {closed ? "Voting has ended." : "Select an option to vote. You can change your vote while the poll is open."}
        {" "}By {poll.created_by.name}{poll.closes_at && !closed ? ` · closes ${fmtDateTime(poll.closes_at)}` : ""}
      </p>
      {poll.options.map(o => {
        const mine = poll.my_vote_option_id === o.id;
        return (
          <button key={o.id} className={`poll-option ws-result ${mine ? "ws-mine" : ""}`} disabled={closed} onClick={() => vote(o)}>
            <span className="ws-bar" style={{ width: `${o.percent}%` }} />
            <span className="ws-result-label">{o.label}{mine ? " (your vote)" : ""}</span>
            <b className="ws-result-count">{o.votes} {o.votes === 1 ? "vote" : "votes"} · {o.percent}%</b>
          </button>
        );
      })}
      <div className="ws-poll-foot">
        <small className="muted-small">{poll.total_votes} total {poll.total_votes === 1 ? "vote" : "votes"}</small>
        {canClose && <button className="small-outline" onClick={close}>Close poll</button>}
      </div>
    </div>
  );
}

export default function Polls({ teamId, role }) {
  const { data, loading, error, reload } = useLoad(() => api.get(`/teams/${teamId}/polls`), [teamId]);
  useWorkspaceRealtime(teamId, ["polls"], reload);
  const list = data || [];
  return (
    <div className="voting-content">
      <NewPoll teamId={teamId} onCreated={reload} />
      <StateBox loading={loading} error={error} onRetry={reload} empty={list.length === 0} emptyText="No polls yet. Create one above.">
        {list.map(p => <PollCard key={p.id} poll={p} role={role} onChanged={reload} />)}
      </StateBox>
    </div>
  );
}
