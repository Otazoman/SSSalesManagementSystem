import { useState } from "react";
import { useRouter } from "next/navigation";
import { ForgotPasswordResponse } from "../_types";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";

export function useForgotPassword() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  const handleRequestReset = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setError("");
    setMessage("");
    setLoading(true);

    try {
      const data = await apiFetch<ForgotPasswordResponse>("/api/users/forgot-password", {
        method: "POST",
        json: { email },
        defaultErrorMessage: "送信に失敗しました",
      });

      setMessage(data.message || "再設定案内メールの送信を予約しました");
      setEmail("");
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return {
    email,
    setEmail,
    error,
    message,
    loading,
    handleRequestReset,
    router,
  };
}
