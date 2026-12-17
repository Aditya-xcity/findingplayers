import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api/client.js";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import "./Auth.css";

export default function PasswordRecovery({ reset }) {
  const { user, loading } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate(), toast = useToast();
  const submit = async e => {
    e.preventDefault();
    if (reset && password !== confirm) { setError("Passwords do not match."); return; }
    setBusy(true); setError("");
    try {
      if (reset) {
        await api.post("/auth/reset-password", { password });
        toast.success("Password reset. Log in with your new password.");
        navigate("/login", { replace: true });
      } else {
        await api.post("/auth/forgot-password", { email: email.trim() });
        setDone(true);
      }
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  return <div className="auth-wrap"><section className="panel auth-card">
    <h1>{reset ? "Reset password" : "Forgot password?"}</h1>
    {reset && loading ? <p>Checking your recovery session…</p> : reset && !user ? <p>Open a valid recovery link from your email, or request a new one.</p> : done ? <p>If an account exists for that address, check your inbox for a recovery link.</p> :
      <form className="modal-form" onSubmit={submit}>
        {error && <div className="auth-form-error" role="alert">{error}</div>}
        {reset ? <><label>New password<input type="password" autoComplete="new-password" value={password} minLength={8} maxLength={128} required onChange={e => setPassword(e.target.value)} /></label><label>Confirm password<input type="password" autoComplete="new-password" required value={confirm} onChange={e => setConfirm(e.target.value)} /></label></> :
        <label>Email<input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>}
        <button className="primary-button" disabled={busy}>{busy ? "Please wait…" : reset ? "Set new password" : "Send recovery link"}</button>
      </form>}
    <p className="auth-switch"><Link to={reset ? "/forgot-password" : "/login"}>{reset ? "Request a new link" : "Back to login"}</Link></p>
  </section></div>;
}
