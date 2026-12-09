import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { ChangePasswordResponse } from "../_types";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import { useAuthProfileData } from "../../_shared/data/use-auth-profile-data";

export function useForcePasswordChange() {
  const router = useRouter();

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

  // 自分のプロフィールは SWR で読む(読めたら ID と名前を反映し、失敗したらログイン画面へ移す)
  const { profile, error: profileError } = useAuthProfileData();
  const userId = profile?.id ?? "";
  const userName = profile?.name || "";
  useEffect(() => {
    if (profileError === undefined) return;
    console.error("プロフィールの取得に失敗しました", profileError);
    router.push("/login");
  }, [profileError, router]);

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
