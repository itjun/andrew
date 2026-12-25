import { createElement, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Notice } from "@/react/components/page";
import { TOAST_DISMISS_MS } from "@/react/lib/motion";

export function useFlashMessage() {
  const id = useId();
  const [error, setError] = useState("");
  const [warn, setWarn] = useState("");

  useEffect(() => () => { toast.dismiss(id); }, [id]);

  function clearToast() {
    toast.dismiss(id);
  }

  function clearError() {
    setError("");
  }

  function clearWarn() {
    setWarn("");
  }

  function clear() {
    clearToast();
    clearError();
    clearWarn();
  }

  function showToast(text: string) {
    toast.custom(() => createElement(Notice, { text, tone: "success", onClose: clearToast }), {
      id, duration: TOAST_DISMISS_MS,
    });
    setError("");
    setWarn("");
  }

  function showError(text: string) {
    setError(text);
    setWarn("");
    clearToast();
  }

  function showWarn(text: string) {
    setWarn(text);
    setError("");
    clearToast();
  }

  return { error, warn, showToast, showError, showWarn, clearToast, clearError, clearWarn, clear };
}

export type FlashMessage = ReturnType<typeof useFlashMessage>;
