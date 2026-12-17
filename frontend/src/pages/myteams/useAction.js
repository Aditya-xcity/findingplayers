// Runs an API action with a busy flag and success / error toasts. Returns true when it worked.
import { useState } from "react";
import { useToast } from "../../context/ToastContext.jsx";

export default function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (fn, successMessage) => {
    setBusy(true);
    try {
      await fn();
      if (successMessage) toast.success(successMessage);
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy };
}
