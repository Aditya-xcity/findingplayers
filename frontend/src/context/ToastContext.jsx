import React, { createContext, useCallback, useContext, useRef, useState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";

const ToastContext = createContext(null);

/** const toast = useToast(); toast.success("Saved"); toast.error(err)  (err may be an Error or a string) */
export function useToast() { return useContext(ToastContext); }

export function ToastProvider({ children }) {
  const [toast, setToast] = useState(null);
  const timer = useRef(null);

  const show = useCallback((kind, message) => {
    const text = typeof message === "string" ? message : (message && message.message) || "Something went wrong.";
    setToast({ kind, text });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), kind === "error" ? 4500 : 2600);
  }, []);

  const value = useRef({ success: m => show("success", m), error: m => show("error", m) }).current;

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast && (
        <div className={`toast ${toast.kind === "error" ? "toast-error" : ""}`} role="status">
          {toast.kind === "error" ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}{toast.text}
        </div>
      )}
    </ToastContext.Provider>
  );
}
