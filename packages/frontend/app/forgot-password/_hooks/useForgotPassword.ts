import { useState } from "react";
import { useRouter } from "next/navigation";
import { ForgotPasswordResponse } from "../_types";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import {
  TURNSTILE_NOT_READY_MESSAGE,
  TURNSTILE_SCRIPT_ERROR_MESSAGE,
  useTurnstile,
} from "../../_shared/hooks/use-turnstile";

export function useForgotPassword() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const turnstile = useTurnstile();

  const handleRequestReset = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const turnstileHeaders = turnstile.getHeaders();
    if (!turnstileHeaders) {
      setError(TURNSTILE_NOT_READY_MESSAGE);
      return;
    }
    setError("");
    setMessage("");
    setLoading(true);

    try {
      const data = await apiFetch<ForgotPasswordResponse>("/api/users/forgot-password", {
        method: "POST",
        json: { email },
        headers: turnstileHeaders,
        defaultErrorMessage: "送信に失敗しました",
      });

      setMessage(data.message || "再設定案内メールの送信を予約しました");
      setEmail("");
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setLoading(false);
      turnstile.reset();
    }
  };

  return {
    email,
    setEmail,
    error: error || (turnstile.scriptError ? TURNSTILE_SCRIPT_ERROR_MESSAGE : ""),
    message,
    loading,
    handleRequestReset,
    router,
    turnstileEnabled: turnstile.enabled,
    turnstileContainerRef: turnstile.containerRef,
  };
}
