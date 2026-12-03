import { useState, useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ResetPasswordResponse } from "../_types";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";

export function usePasswordReset() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [token, setToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  // 完了後の画面移動(setTimeout)のIDを保持し、画面を離れたら止める
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const t = searchParams.get("token");
    if (!t) {
      setError(
        "URLトークンが消失しているか無効です。もう一度やり直してください。",
      );
    } else {
      setToken(t);
    }
  }, [searchParams]);

  const handleResetSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setError("");
    setMessage("");

    if (!token) {
      setError("無効なセッションです");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("パスワードが一致しません");
      return;
    }

    setLoading(true);
    try {
      await apiFetch<ResetPasswordResponse>("/api/users/reset-password-via-token", {
        method: "POST",
        json: { token, newPassword },
        defaultErrorMessage: "パスワードの再設定に失敗しました",
      });

      setMessage(
        "パスワードを正常に書き換えました。5秒後にログイン画面へ転送します。",
      );
      redirectTimerRef.current = setTimeout(() => {
        router.push("/login");
      }, 5000);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return {
    token,
    newPassword,
    setNewPassword,
    confirmPassword,
    setConfirmPassword,
    error,
    message,
    loading,
    handleResetSubmit,
  };
}
