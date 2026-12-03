import { useAuth } from "../_hooks/useAuth";
import { MessageBanner } from "../../_shared/ui/MessageBanner";
import {
  PublicCard,
  PublicField,
  publicButtonClass,
  publicInputClass,
} from "../../_shared/ui/PublicCard";

export function LoginForm() {
  const {
    loginMode,
    setLoginMode,
    email,
    setEmail,
    employeeNumber,
    setEmployeeNumber,
    password,
    setPassword,
    error,
    loading,
    handleSignIn,
    router,
    otpChallenge,
    otpCode,
    setOtpCode,
    info,
    resendWaitSeconds,
    handleVerifyOtp,
    handleResendOtp,
    backToPassword,
    turnstileEnabled,
    turnstileContainerRef,
  } = useAuth();

  // REQ-004: パスワードが合った後、確認コード(OTP)の入力を待つ画面
  if (otpChallenge) {
    const sentTo = otpChallenge.channel === "slack" ? "Slack" : "登録済みのメールアドレス";
    return (
      <PublicCard
        onSubmit={handleVerifyOtp}
        badge={
          <div className="mx-auto w-12 h-12 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center text-xl font-black mb-4 shadow-sm border border-indigo-100 select-none">
            OTP
          </div>
        }
        title="確認コードの入力"
        description={`${sentTo}に送った${otpChallenge.digitCount}桁の確認コードを入力してください(${otpChallenge.expiresInMinutes}分間有効)`}
      >
        <MessageBanner message={info || undefined} error={error ? `⚠️ ${error}` : undefined} />

        <PublicField label="確認コード">
          <input
            type="text"
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern={`\\d{${otpChallenge.digitCount}}`}
            maxLength={otpChallenge.digitCount}
            className={`${publicInputClass} tracking-[0.3em] font-mono`}
            placeholder={"0".repeat(otpChallenge.digitCount)}
            value={otpCode}
            onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
            autoFocus
          />
        </PublicField>

        <button type="submit" disabled={loading} className={publicButtonClass.primary}>
          {loading ? "確認中..." : "確認してログイン"}
        </button>

        <div className="flex items-center justify-between gap-2 px-1">
          <button
            type="button"
            onClick={() => backToPassword()}
            className="text-xs sm:text-[11px] text-slate-800 font-bold hover:underline cursor-pointer py-2 sm:py-1"
          >
            ← 最初からやり直す
          </button>
          <button
            type="button"
            onClick={() => void handleResendOtp()}
            disabled={loading || resendWaitSeconds > 0}
            className="text-xs sm:text-[11px] text-indigo-700 font-bold hover:underline cursor-pointer py-2 sm:py-1 disabled:opacity-50 disabled:cursor-not-allowed disabled:no-underline"
          >
            {resendWaitSeconds > 0 ? `確認コードを再送(あと${resendWaitSeconds}秒)` : "確認コードを再送"}
          </button>
        </div>
      </PublicCard>
    );
  }

  const modeButtonClass = (mode: typeof loginMode) =>
    `flex-1 py-2.5 sm:py-1.5 rounded-lg transition-colors cursor-pointer ${
      loginMode === mode
        ? "bg-white text-indigo-700 shadow-sm"
        : "text-slate-800 hover:text-slate-900"
    }`;

  return (
    <PublicCard
      onSubmit={handleSignIn}
      badge={
        <div className="mx-auto w-12 h-12 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center text-xl font-black mb-4 shadow-sm border border-indigo-100 select-none">
          SMS
        </div>
      }
      title="販売管理システム"
      description="ログインして販売管理システムを利用してください"
    >
      <MessageBanner error={error ? `⚠️ ${error}` : undefined} />

      <div className="space-y-3.5">
        <div className="flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs sm:text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setLoginMode("email")}
            className={modeButtonClass("email")}
          >
            メールアドレスでログイン
          </button>
          <button
            type="button"
            onClick={() => setLoginMode("employeeNumber")}
            className={modeButtonClass("employeeNumber")}
          >
            従業員番号でログイン
          </button>
        </div>

        {loginMode === "email" ? (
          <PublicField label="メールアドレス">
            <input
              type="email"
              required
              className={publicInputClass}
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </PublicField>
        ) : (
          <PublicField label="従業員番号">
            <input
              type="text"
              required
              className={publicInputClass}
              placeholder="EMP-0001"
              value={employeeNumber}
              onChange={(e) => setEmployeeNumber(e.target.value)}
            />
          </PublicField>
        )}

        <PublicField label="アクセスパスワード">
          <input
            type="password"
            required
            className={publicInputClass}
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </PublicField>

        <div className="text-right px-1">
          <button
            type="button"
            onClick={() => {
              router.push("/forgot-password");
            }}
            className="text-xs sm:text-[11px] text-indigo-700 font-bold hover:underline cursor-pointer select-none inline-block py-2 sm:py-1"
          >
            パスワードをお忘れですか？
          </button>
        </div>
      </div>

      {turnstileEnabled && (
        <div ref={turnstileContainerRef} className="flex justify-center" />
      )}

      <button
        type="submit"
        disabled={loading}
        className={publicButtonClass.primary}
      >
        {loading ? "セキュリティ検証中..." : "システムへログイン"}
      </button>

      <div className="text-center pt-2">
        <span className="text-[10px] text-slate-600 font-mono">
          &copy; {new Date().getFullYear()} Sales Management System Workshop
        </span>
      </div>
    </PublicCard>
  );
}
