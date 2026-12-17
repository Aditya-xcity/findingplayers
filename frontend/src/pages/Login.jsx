// Login page: email + password, per-field errors, redirects to /discover on success.
import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Users } from "lucide-react";

import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { FieldError } from "../components/common.jsx";
import "./Auth.css";

export default function Login() {
  const { login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState({ email: "", password: "" });
  const [error, setError] = useState(null); // ApiError-like: { message, fields }
  const [busy, setBusy] = useState(false);

  const set = field => e => setForm(f => ({ ...f, [field]: e.target.value }));

  // Same rules as the server, so obvious mistakes are caught before a request is sent.
  const validate = () => {
    const fields = {};
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) fields.email = "Enter a valid email address.";
    if (!form.password) fields.password = "Enter your password.";
    return fields;
  };

  const submit = async e => {
    e.preventDefault();
    if (busy) return;
    const fields = validate();
    if (Object.keys(fields).length) { setError({ fields }); return; }
    setBusy(true);
    setError(null);
    try {
      await login(form.email.trim(), form.password);
      navigate("/discover", { replace: true });
    } catch (err) {
      // 401/429/validation are shown in the form; anything else is unexpected.
      if ([400, 401, 429].includes(err.status)) setError(err);
      else toast.error(err);
      setBusy(false);
    }
  };

  const formLevelError = error && !error.fields ? error.message : null;

  return (
    <div className="auth-wrap">
      <section className="panel auth-card">
        <div className="auth-brand"><span className="brand-mark"><Users size={19} /></span><span>Find My Team</span></div>
        <h1>Welcome back</h1>
        <p className="auth-sub">Log in to find teammates and manage your teams.</p>
        <form className="modal-form" onSubmit={submit} noValidate>
          {formLevelError && <div className="auth-form-error" role="alert">{formLevelError}</div>}
          <label>Email
            <input type="email" value={form.email} onChange={set("email")} autoComplete="email" autoFocus
              className={error?.fields?.email ? "input-invalid" : ""} maxLength={255} />
            <FieldError error={error} field="email" />
          </label>
          <label>Password
            <input type="password" value={form.password} onChange={set("password")} autoComplete="current-password"
              className={error?.fields?.password ? "input-invalid" : ""} maxLength={128} />
            <FieldError error={error} field="password" />
          </label>
          <button className="primary-button" type="submit" disabled={busy}>{busy ? "Logging in…" : "Log in"}</button>
        </form>
        <p className="auth-switch"><Link to="/forgot-password">Forgot your password?</Link></p>
        <p className="auth-switch">New here? <Link to="/register">Create an account</Link></p>
      </section>
    </div>
  );
}
