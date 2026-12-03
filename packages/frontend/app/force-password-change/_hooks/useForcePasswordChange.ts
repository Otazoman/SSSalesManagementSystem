import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { ChangePasswordResponse } from "../_types";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";

export function useForcePasswordChange() {
  const router = useRouter();

  const [userId, setUserId] = useState("");
  const [userName, setUserName] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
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
    async function loadProfile() {
      try {
        const data = await apiFetch<{ id: string; name?: string | null }>("/api/auth/profile", { method: "GET" });
        setUserId(data.id);
        setUserName(data.name || "");
      } catch (err) {
        console.error("プロフィールの取得に失敗しました", err);
        router.push("/login");
      }
    }
    void loadProfile();
  }, [router]);

  const handleUpdatePassword = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setError("");
    setMessage("");

    if (newPassword !== confirmPassword) {
      setError("新しいパスワードと確認用パスワードが一致しません");
      return;
    }

    setLoading(true);
    try {
      await apiFetch<ChangePasswordResponse>("/api/users/change-password", {
        method: "POST",
        json: { userId, currentPassword, newPassword },
        defaultErrorMessage: "更新に失敗しました",
      });

      setMessage(
        "パスワードを初期化しました。新しいパスワードで再度ログインしてください。",
      );
      redirectTimerRef.current = setTimeout(() => {
        router.push("/login");
      }, 2500);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return {
    userName,
    currentPassword,
    setCurrentPassword,
    newPassword,
    setNewPassword,
    confirmPassword,
    setConfirmPassword,
    error,
    message,
    loading,
    handleUpdatePassword,
  };
}
