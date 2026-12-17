// Register page: name, email, password (+ confirm). Mirrors the server rules for password strength.
import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Users } from "lucide-react";

import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { FieldError } from "../components/common.jsx";
import "./Auth.css";

export default function Register() {
  const { register } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: "", email: "", password: "", confirm: "" });
  const [error, setError] = useState(null); // { message, fields }
  const [busy, setBusy] = useState(false);

  const set = field => e => setForm(f => ({ ...f, [field]: e.target.value }));

  const validate = () => {
    const fields = {};
    const name = form.name.trim();
    if (name.length < 2) fields.name = "Enter your name (at least 2 characters).";
    else if (name.length > 100) fields.name = "Name is too long (max 100).";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) fields.email = "Enter a valid email address.";
    if (form.password.length < 8) fields.password = "Use at least 8 characters.";
    else if (form.password.length > 128) fields.password = "Use at most 128 characters.";
    else if (!/[A-Za-z]/.test(form.password) || !/\d/.test(form.password)) fields.password = "Include at least one letter and one number.";
    if (form.confirm !== form.password) fields.confirm = "Passwords do not match.";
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
      const result = await register({ name: form.name.trim(), email: form.email.trim(), password: form.password });
      if (result.needsVerification) {
        toast.success("Check your inbox to verify your email, then log in.");
        navigate("/login", { replace: true });
      } else navigate("/discover", { replace: true });
    } catch (err) {
      // Duplicate email: show under the email field. Other expected errors: show in the form.
      if (err.status === 409) setError({ fields: { email: err.message } });
      else if (err.status === 400) setError(err.fields ? err : { message: err.message });
      else toast.error(err);
      setBusy(false);
    }
  };

  const invalid = field => (error?.fields?.[field] ? "input-invalid" : "");
  const formLevelError = error && !error.fields ? error.message : null;

  return (
    <div className="auth-wrap">
      <section className="panel auth-card">
        <div className="auth-brand"><span className="brand-mark"><Users size={19} /></span><span>Find My Team</span></div>
        <h1>Create your account</h1>
        <p className="auth-sub">Join hackathons, projects and study groups with the right people.</p>
        <form className="modal-form" onSubmit={submit} noValidate>
          {formLevelError && <div className="auth-form-error" role="alert">{formLevelError}</div>}
          <label>Full name
            <input value={form.name} onChange={set("name")} autoComplete="name" autoFocus maxLength={100} className={invalid("name")} />
            <FieldError error={error} field="name" />
          </label>
          <label>Email
            <input type="email" value={form.email} onChange={set("email")} autoComplete="email" maxLength={255} className={invalid("email")} />
            <FieldError error={error} field="email" />
          </label>
          <label>Password <small>At least 8 characters, with a letter and a number</small>
            <input type="password" value={form.password} onChange={set("password")} autoComplete="new-password" maxLength={128} className={invalid("password")} />
            <FieldError error={error} field="password" />
          </label>
          <label>Confirm password
            <input type="password" value={form.confirm} onChange={set("confirm")} autoComplete="new-password" maxLength={128} className={invalid("confirm")} />
            <FieldError error={error} field="confirm" />
          </label>
          <button className="primary-button" type="submit" disabled={busy}>{busy ? "Creating account…" : "Create account"}</button>
        </form>
        <p className="auth-switch">Already have an account? <Link to="/login">Log in</Link></p>
      </section>
    </div>
  );
}
