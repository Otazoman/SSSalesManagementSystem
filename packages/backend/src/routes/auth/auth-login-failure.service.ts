import { AuthRepository } from "./auth.repository";
import { writeAuditLog } from "../../platform/audit/audit-logger";
import { Env } from "../../types/env";
import { LoginStateRepository } from "../../platform/auth/login-state.repository";
import { getCompanySettings } from "../../platform/kv/company-settings-cache";
import type { AppContext } from "../../platform/http/app-context";
import type { AuthFailureData, AuthResult } from "./auth-result";

const RESOURCE_KEY = "auth";

// 初期のシステム管理者の従業員番号(無効化できない。user.service.ts と同じ判定)
export const INITIAL_ADMIN_EMPLOYEE_NUMBER = "admin";
// BUG-022: 初期のシステム管理者を一時的にロックする時間
const INITIAL_ADMIN_LOCK_MS = 15 * 60 * 1000;
// 最後の失敗からこの時間が過ぎたら、失敗の回数を数え直す
const FAILED_COUNT_RESET_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_FAILED_ATTEMPTS = 5;

// 会社設定の値(文字列)を上限回数にする。0は制限なし。未設定・不正な値は既定の5回
export function resolveMaxFailedAttempts(value: unknown): number {
  const parsed = Number(String(value ?? "").trim());
  return Number.isInteger(parsed) && parsed >= 0 && String(value ?? "").trim() !== ""
    ? parsed
    : DEFAULT_MAX_FAILED_ATTEMPTS;
}

// ログインの失敗の数え方と、上限に達した時のロック(BUG-022・BUG-121)
export class AuthLoginFailureService {
  constructor(
    private repo: AuthRepository,
    private env: Env,
  ) {}

  // BUG-022: パスワードの失敗を数え、上限に達したらロックする。ロックした場合はその応答を返す。
  // 上限(会社設定の login_max_failed_attempts。0は制限なし)に達したら、通常のユーザーは無効化し、
  // 無効化できない初期のシステム管理者は一定時間ログインを止める。
  // 最後の失敗から時間が空いた場合は、数え直す(たまの入力ミスが積み重なってロックされないように)
  async recordLoginFailure(
    c: AppContext,
    user: { id: string; email: string; employeeNumber: string },
    now: Date,
    clientIp: string,
  ): Promise<AuthResult<AuthFailureData> | null> {
    const config = (await getCompanySettings(this.env.COMPANY_SETTINGS).catch(() => null)) ?? {};
    const maxAttempts = resolveMaxFailedAttempts(config.login_max_failed_attempts);
    const loginStates = new LoginStateRepository(this.env.DB);

    // BUG-121: 失敗の回数は DB の中で増やす(同時の失敗でもロックの回数を超えて試せない)。最後の失敗から一定時間たっていれば1から数え直す
    const failedCount = await loginStates.incrementFailure(user.id, now, new Date(now.getTime() - FAILED_COUNT_RESET_MS));

    if (maxAttempts === 0 || failedCount < maxAttempts) {
      return null;
    }

    const isInitialAdmin = user.employeeNumber === INITIAL_ADMIN_EMPLOYEE_NUMBER;
    if (isInitialAdmin) {
      await loginStates.lockTemporarily(user.id, new Date(now.getTime() + INITIAL_ADMIN_LOCK_MS));
    } else {
      await this.repo.deactivateUser(user.id, now);
      await loginStates.resetFailures(user.id);
      await loginStates.revokeSessions(user.id, now);
    }

    const isAuditLogEnabled = config.is_audit_log_enabled === undefined
      ? true
      : config.is_audit_log_enabled === true || config.is_audit_log_enabled === "true";
    await writeAuditLog(
      c,
      "LOGIN_ACCOUNT_LOCKED",
      RESOURCE_KEY,
      user.id,
      null,
      {
        email: user.email,
        employeeNumber: user.employeeNumber,
        ipAddress: clientIp,
        failedCount,
        lockType: isInitialAdmin ? "TEMPORARY" : "DEACTIVATED",
        reason: `ログインに${failedCount}回続けて失敗したため、アカウントをロックしました。`,
      },
      isAuditLogEnabled,
    );

    return {
      status: 403,
      data: {
        success: false,
        message: isInitialAdmin
          ? "ログインの失敗が続いたため、一時的にログインを止めています。しばらくしてからお試しください"
          : "ログインの失敗が続いたため、アカウントをロックしました。管理者に連絡してください",
      },
    };
  }
}
