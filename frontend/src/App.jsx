// App shell: exactly four primary tabs (Discover, My Teams, Workspace, Profile).
// Global items (notification bell, avatar, logout, global search, toasts) live in the header, outside the tabs.
// Each tab is its own page module in src/pages/. Auth pages are public; everything else needs a session.
import React, { useState } from "react";
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useNavigate } from "react-router-dom";
import { LogOut, Search, Users } from "lucide-react";

import { AuthProvider, useAuth } from "./context/AuthContext.jsx";
import { ToastProvider, useToast } from "./context/ToastContext.jsx";
import { Avatar } from "./components/common.jsx";
import NotificationBell from "./components/NotificationBell.jsx";
import Login from "./pages/Login.jsx";
import Register from "./pages/Register.jsx";
import PasswordRecovery from "./pages/PasswordRecovery.jsx";
import Discover from "./pages/Discover.jsx";
import MyTeams from "./pages/MyTeams.jsx";
import Workspace from "./pages/Workspace.jsx";
import Profile from "./pages/Profile.jsx";
import "./shell.css";

const TABS = [
  { to: "/discover", label: "Discover" },
  { to: "/my-teams", label: "My Teams" },
  { to: "/workspace", label: "Workspace" },
  { to: "/profile", label: "Profile" },
];

function GlobalSearch() {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const submit = e => {
    e.preventDefault();
    navigate(`/discover${text.trim() ? `?q=${encodeURIComponent(text.trim())}` : ""}`);
  };
  return (
    <form className="global-search" onSubmit={submit} role="search">
      <Search size={14} />
      <input value={text} onChange={e => setText(e.target.value)} placeholder="Search teams and people" aria-label="Global search" />
    </form>
  );
}

function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const onLogout = async () => { try { await logout(); navigate("/login", { replace: true }); } catch (err) { toast.error(err); } };

  return (
    <div className="app-shell">
      <header className="topbar">
        <NavLink className="brand-lockup" to="/discover">
          <span className="brand-mark"><Users size={19} /></span><span>Find My Team</span>
        </NavLink>
        <nav className="main-nav" aria-label="Primary">
          {TABS.map(t => (
            <NavLink key={t.to} to={t.to} className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}>{t.label}</NavLink>
          ))}
        </nav>
        <div className="top-actions">
          <GlobalSearch />
          <NotificationBell />
          <NavLink className="user-chip" to="/profile" aria-label="My profile" title={user?.name}><Avatar initials={user?.initials} photo={user?.photo_url} small /></NavLink>
          <button className="logout-button" onClick={onLogout}><LogOut size={13} /> Log out</button>
        </div>
      </header>
      <main className="page-wrap"><Outlet /></main>
      <footer className="footer"><b>Find My Team</b><span>{user?.email}</span></footer>
    </div>
  );
}

function RequireAuth() {
  const { user, loading } = useAuth();
  if (loading) return <div className="boot-screen">Loading…</div>;
  return user ? <Layout /> : <Navigate to="/login" replace />;
}

function PublicOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="boot-screen">Loading…</div>;
  return user ? <Navigate to="/discover" replace /> : children;
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
            <Route path="/register" element={<PublicOnly><Register /></PublicOnly>} />
            <Route path="/forgot-password" element={<PasswordRecovery reset={false} />} />
            <Route path="/reset-password" element={<PasswordRecovery reset />} />
            <Route element={<RequireAuth />}>
              <Route path="/discover" element={<Discover />} />
              <Route path="/my-teams" element={<MyTeams />} />
              <Route path="/workspace" element={<Workspace />} />
              <Route path="/profile" element={<Profile />} />
            </Route>
            <Route path="*" element={<Navigate to="/discover" replace />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
