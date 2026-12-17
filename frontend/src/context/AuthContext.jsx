import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "../api/client.js";
import { supabase } from "../api/supabase.js";

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  useEffect(() => {
    if (!supabase) return;
    let active = true, revision = 0, timer;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      // Supabase callbacks must stay synchronous. Query profile outside the callback.
      if (event === "TOKEN_REFRESHED") return;
      const current = ++revision;
      clearTimeout(timer);
      if (!session) { if (active) { setUser(null); setLoading(false); } return; }
      timer = setTimeout(() => {
        api.get("/auth/me")
          .then(me => { if (active && current === revision) setUser(me); })
          .catch(() => { if (active && current === revision) setUser(null); })
          .finally(() => { if (active && current === revision) setLoading(false); });
      }, 0);
    });
    return () => { active = false; clearTimeout(timer); subscription.unsubscribe(); };
  }, []);
  const login = useCallback(async (email, password) => {
    const data = await api.post("/auth/login", { email, password });
    setUser(data.user);
    return data.user;
  }, []);
  const register = useCallback(async (values) => {
    const data = await api.post("/auth/register", values);
    setUser(data.user);
    return data;
  }, []);
  const logout = useCallback(async () => {
    // Always drop local user state, even if the sign-out request fails (avoids a stale "logged in" UI).
    try { await api.post("/auth/logout"); } finally { setUser(null); }
  }, []);
  const refreshUser = useCallback(async () => {
    const me = await api.get("/auth/me");
    setUser(me);
    return me;
  }, []);
  const value = useMemo(() => ({ user, loading, login, register, logout, refreshUser }), [user, loading, login, register, logout, refreshUser]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
