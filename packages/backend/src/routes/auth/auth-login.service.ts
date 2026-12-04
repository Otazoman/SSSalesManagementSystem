import { AuthRepository } from "./auth.repository";
import { hashPassword, verifyPassword } from "../../platform/auth/crypto";
import { writeAuditLog } from "../../platform/audit/audit-logger";
import { Env } from "../../types/env";
import { LoginInput } from "./auth.schema";
import { LoginStateRepository } from "../../platform/auth/login-state.repository";
import { getCompanySettings } from "../../platform/kv/company-settings-cache";
import { needsLoginOtp } from "../../platform/auth/login-otp";
import type { AppContext } from "../../platform/http/app-context";
import { AuthLoginFailureService, INITIAL_ADMIN_EMPLOYEE_NUMBER } from "./auth-login-failure.service";
import { AuthSessionService } from "./auth-session.service";
import { AuthLoginOtpService } from "./auth-login-otp.service";
import type { AuthFailureData, AuthLoginOtpStartData, AuthLoginSuccessData, AuthResult } from "./auth-result";

const RESOURCE_KEY = "auth";

// パスワードの確認(ログインの入口)。OTP が必要なら AuthLoginOtpService へ、不要ならセッションを発行する
export class AuthLoginService {
  constructor(
    private repo: AuthRepository,
    private env: Env,
    private failure: AuthLoginFailureService,
    private session: AuthSessionService,
    private otp: AuthLoginOtpService,
  ) {}

  async login(
    c: AppContext,
    input: LoginInput,
  ): Promise<AuthResult<AuthFailureData | AuthLoginOtpStartData | AuthLoginSuccessData>> {
    const { email, employeeNumber, password } = input;
    const now = new Date();
    const clientIp =
      c.req.header("CF-Connecting-IP") ||
      c.req.header("X-Forwarded-For") ||
      "UNKNOWN_IP";

    const found = email
      ? await this.repo.findUserByEmail(email)
      : await this.repo.findUserByEmployeeNumber(employeeNumber!);
    // BUG-022: 初期のシステム管理者は、従業員番号(推測しやすい "admin")ではログインできない(メールアドレスのみ)
    const user =
      found && !email && found.employeeNumber === INITIAL_ADMIN_EMPLOYEE_NUMBER ? undefined : found;

    const invalidCredentials: AuthResult<AuthFailureData> = {
      status: 401,
      data: {
        success: false,
        message: "メールアドレス(または従業員番号)またはパスワードが正しくありません",
      },
    };

    // 失敗①：メールアドレス/従業員番号なし
    if (!user) {
      await writeAuditLog(
        c,
        "LOGIN_FAILED_UNKNOWN_EMAIL",
        "users",
        "UNKNOWN",
        null,
        {
          ...(email
            ? { attemptedEmail: email }
            : { attemptedEmployeeNumber: employeeNumber }),
          ipAddress: clientIp,
          reason:
            "入力されたメールアドレス/従業員番号がマスタに存在しません。",
        },
      );
      return invalidCredentials;
    }

    const loginStates = new LoginStateRepository(this.env.DB);
    const loginState = await loginStates.find(user.id);

    // 一時的なロック中(初期のシステム管理者だけ。パスワードが合っていてもログインさせない)
    if (loginState?.lockedUntil && loginState.lockedUntil > now) {
      return {
        status: 403,
        data: {
          success: false,
          message: "ログインの失敗が続いたため、一時的にログインを止めています。しばらくしてからお試しください",
        },
      };
    }

    // 失敗②：パスワード不一致(BUG-021: 保存値そのものを入力しても一致しない)
    const verified = await verifyPassword(password, user.passwordHash);
    if (!verified.ok) {
      await writeAuditLog(
        c,
        "LOGIN_FAILED_WRONG_PASSWORD",
        RESOURCE_KEY,
        user.id,
        null,
        {
          email: user.email,
          ipAddress: clientIp,
          reason: "パスワードが一致しません。",
        },
      );
      // 無効化済みのアカウントは数えない(既にロックされているため)
      if (!user.isActive) return invalidCredentials;
      const locked = await this.failure.recordLoginFailure(c, user, now, clientIp);
      return locked ?? invalidCredentials;
    }

    // 失敗③：無効化アカウント(BUG-022: パスワードが合っている時だけ伝える。存在の有無を漏らさないため)
    if (!user.isActive) {
      await writeAuditLog(
        c,
        "LOGIN_FAILED_INACTIVE_USER",
        "users",
        user.id,
        null,
        {
          email: user.email,
          ipAddress: clientIp,
          reason: "無効化されているアカウントへのアクセス試行です。",
        },
      );
      return {
        status: 403,
        data: {
          success: false,
          message: "このアカウントは無効化されています(ログインの失敗が続いてロックされた場合を含みます)。管理者に連絡してください",
        },
      };
    }

    // BUG-021: 古い形(全ユーザー共通の固定ソルト)で保存されていれば、ユーザーごとのソルトの形へ書き換える
    if (verified.needsRehash) {
      await this.repo.updatePasswordHash(user.id, await hashPassword(password));
    }

    // REQ-004: ログイン時の OTP を使うユーザーは、ここではセッションを発行せず、OTP を送って入力を待つ。
    // 失敗の回数は、OTP も合ってセッションを発行する時に0に戻す(パスワードが合うたびに戻すと、OTP を何度でも試せてしまうため)
    // REQ-031: 会社設定で全員に必須にしている場合も、OTP を求める
    const loginConfig = (await getCompanySettings(this.env.COMPANY_SETTINGS).catch(() => null)) ?? {};
    if (needsLoginOtp(user, loginConfig)) {
      return await this.otp.startLoginOtp(c, user, clientIp, now);
    }

    return await this.session.completeLogin(c, user, clientIp, now);
  }
}
