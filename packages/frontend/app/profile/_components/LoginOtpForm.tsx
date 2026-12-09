import { useState } from "react";
import { useSWRConfig } from "swr";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import { AUTH_PROFILE_KEY } from "../../_shared/data/use-auth-profile-data";
import { Button } from "../../_shared/ui/Button";

interface LoginOtpFormProps {
  initialEnabled: boolean;
  required: boolean;
}

interface StartResponse {
  challengeId: string;
  channel: "email" | "slack";
  digitCount: number;
  expiresInMinutes: number;
}

// REQ-031: ログイン時の確認コード(OTP)を、本人が有効にする。確認コードを送り、届いたコードを入力できたら有効にする
// (届かない設定のまま有効にして、ログインできなくなるのを防ぐため)。無効にできるのは管理者(ユーザー管理)だけ
export function LoginOtpForm({ initialEnabled, required }: LoginOtpFormProps) {
  const { mutate } = useSWRConfig();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [challenge, setChallenge] = useState<StartResponse | null>(null);
  const [code, setCode] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const handleStart = async () => {
    setError("");
    setMessage("");
    setIsSubmitting(true);
    try {
      const data = await apiFetch<StartResponse>("/api/auth/profile/login-otp/start", {
        method: "POST",
        defaultErrorMessage: "確認コードの送信に失敗しました",
      });
      setChallenge(data);
      setCode("");
      setMessage(`確認コードを${data.channel === "slack" ? "Slack" : "メール"}に送りました(${data.expiresInMinutes}分間有効)。届いたコードを入力してください`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "確認コードの送信に失敗しました");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerify = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!challenge) return;
    setError("");
    setMessage("");
    setIsSubmitting(true);
    try {
      const data = await apiFetch<{ message?: string }>("/api/auth/profile/login-otp/verify", {
        method: "POST",
        json: { challengeId: challenge.challengeId, code },
        defaultErrorMessage: "確認コードの確認に失敗しました",
      });
      setEnabled(true);
      setChallenge(null);
      setCode("");
      // プロフィールを取り直す(表示中のものを今すぐ読み直す)
      void mutate(AUTH_PROFILE_KEY);
      setMessage(data.message || "ログイン時の確認コード(OTP)を有効にしました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "確認コードの確認に失敗しました");
    } finally {
      setIsSubmitting(false);
    }
  };

  const isValidCode = challenge ? new RegExp(`^\\d{${challenge.digitCount}}$`).test(code.trim()) : false;

  return (
    <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-4 shadow-sm">
      <h3 className="text-sm font-bold text-slate-800 border-b border-slate-100 pb-1">ログイン時の確認コード(OTP)</h3>
      {message && (
        <div className="p-3 bg-green-50 text-green-700 text-xs rounded font-medium border border-green-100">{message}</div>
      )}
      {error && <div className="p-3 bg-red-50 text-red-700 text-xs rounded font-medium border border-red-100">{error}</div>}

      {required ? (
        <p className="text-sm text-slate-700">
          <span className="font-bold text-slate-900">会社設定で必須</span>
          です。ログインの時に、通知方法(メール/Slack)に届く確認コードを入力します。
        </p>
      ) : enabled ? (
        <p className="text-sm text-slate-700">
          <span className="font-bold text-slate-900">有効</span>
          です。ログインの時に、通知方法(メール/Slack)に届く確認コードを入力します。無効にするには管理者に依頼してください。
        </p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">
            <span className="font-bold text-slate-900">無効</span>
            です。有効にすると、ログインの時にパスワードに加えて、通知方法(メール/Slack)に届く確認コードの入力が必要になります。
            有効にする前に確認コードを1回送り、届くことを確かめます。有効にした後、無効に戻せるのは管理者だけです。
          </p>
          {!challenge ? (
            <Button variant="primary" onClick={() => void handleStart()} disabled={isSubmitting}>
              {isSubmitting ? "送信中..." : "有効にする(確認コードを送る)"}
            </Button>
          ) : (
            <form onSubmit={handleVerify} className="space-y-3">
              <div>
                <label htmlFor="profile-login-otp-code" className="block text-xs font-semibold text-slate-800 mb-1">
                  確認コード({challenge.digitCount}桁)
                </label>
                <input
                  id="profile-login-otp-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={challenge.digitCount}
                  className="w-40 border border-slate-300 p-2 text-sm bg-white text-slate-900 placeholder-slate-500 rounded focus:border-indigo-500 focus:outline-none"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                />
              </div>
              <div className="flex gap-2">
                <Button type="submit" variant="primary" disabled={isSubmitting || !isValidCode}>
                  {isSubmitting ? "確認中..." : "確認して有効にする"}
                </Button>
                <Button variant="secondary" onClick={() => void handleStart()} disabled={isSubmitting}>
                  確認コードを送り直す
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
