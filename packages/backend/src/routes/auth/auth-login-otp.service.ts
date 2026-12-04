import { AuthRepository } from "./auth.repository";
import { writeAuditLog } from "../../platform/audit/audit-logger";
import { Env } from "../../types/env";
import { ResendLoginOtpInput, VerifyLoginOtpInput } from "./auth.schema";
import { LoginStateRepository } from "../../platform/auth/login-state.repository";
import { getCompanySettings } from "../../platform/kv/company-settings-cache";
import { generateOtpCode } from "../../platform/otp/generate-otp-code";
import { LoginOtpRepository } from "../../platform/auth/login-otp.repository";
import {
  deliverLoginOtp,
  hashLoginOtpCode,
  LoginOtpDeliveryError,
  needsLoginOtp,
  readLoginOtpSettings,
  timingSafeEqualHex,
} from "../../platform/auth/login-otp";
import type { AppContext } from "../../platform/http/app-context";
import { AuthLoginFailureService } from "./auth-login-failure.service";
import { AuthSessionService } from "./auth-session.service";
import type { RequestScope } from "../../platform/http/request-scope";
import type {
  AuthFailureData,
  AuthLoginOtpResendData,
  AuthLoginOtpStartData,
  AuthLoginSuccessData,
  AuthResult,
  AuthRestartData,
  AuthRetryData,
} from "./auth-result";

type LoginUser = NonNullable<Awaited<ReturnType<AuthRepository["findUserByEmail"]>>>;

const RESOURCE_KEY = "auth";

// ログイン時の確認コード(OTP)の送信・確認・再送
export class AuthLoginOtpService {
  constructor(
    private repo: AuthRepository,
    private env: Env,
    private failure: AuthLoginFailureService,
    private session: AuthSessionService,
    private readonly scope: RequestScope,
  ) {}

  // REQ-004: OTP を作って送り、チャレンジ(OTP の確認・再送に使うID)を返す。送れなかった場合は 503(失敗の回数には数えない)
  async startLoginOtp(
    c: AppContext,
    user: LoginUser,
    clientIp: string,
    now: Date,
  ): Promise<AuthResult<AuthFailureData | AuthLoginOtpStartData>> {
    const config = (await getCompanySettings(this.env.COMPANY_SETTINGS).catch(() => null)) ?? {};
    const settings = readLoginOtpSettings(config);
    const challengeId = crypto.randomUUID();
    const code = generateOtpCode(settings.digitCount);

    let channel: "email" | "slack";
    try {
      channel = await deliverLoginOtp({ env: this.env, config, user, code, expiryMinutes: settings.expiryMinutes });
    } catch (err) {
      if (!(err instanceof LoginOtpDeliveryError)) throw err;
      await writeAuditLog(c, "LOGIN_OTP_DELIVERY_FAILED", RESOURCE_KEY, user.id, null, {
        email: user.email,
        ipAddress: clientIp,
        reason: err.message,
      });
      return { status: 503, data: { success: false, message: err.message } };
    }

    await new LoginOtpRepository(this.env.DB_OTP).insert({
      id: challengeId,
      userId: user.id,
      codeHash: await hashLoginOtpCode(challengeId, code),
      channel,
      expiresAt: new Date(now.getTime() + settings.expiryMinutes * 60_000),
      lastSentAt: now,
      createdAt: now,
    });
    await writeAuditLog(c, "LOGIN_OTP_SENT", RESOURCE_KEY, user.id, null, {
      email: user.email,
      ipAddress: clientIp,
      channel,
    });

    return {
      status: 200,
      data: {
        success: true,
        otpRequired: true,
        challengeId,
        channel,
        digitCount: settings.digitCount,
        expiresInMinutes: settings.expiryMinutes,
        resendIntervalSeconds: settings.resendIntervalSeconds,
      },
    };
  }

  // REQ-004: OTP のチャレンジを確かめる(期限・使用済み・ユーザーの状態)。使えない場合はその応答を返す
  private async loadActiveChallenge(challengeId: string, now: Date) {
    const otpRepo = new LoginOtpRepository(this.env.DB_OTP);
    const challenge = await otpRepo.findById(challengeId);
    const restart = (message: string): { error: AuthResult<AuthRestartData> } => ({
      error: { status: 400, data: { success: false, restart: true, message } },
    });
    if (!challenge || challenge.verifiedAt || challenge.expiresAt <= now) {
      return restart("確認コードの有効期限が切れたか、無効です。もう一度ログインしてください");
    }
    const user = await this.repo.findUserById(challenge.userId);
    const config = (await getCompanySettings(this.env.COMPANY_SETTINGS).catch(() => null)) ?? {};
    // REQ-031: 本人の設定が有効、または会社設定で全員に必須の時だけ、ログインの確認コードとして受け付ける
    if (!user || !user.isActive || !needsLoginOtp(user, config)) {
      await otpRepo.delete(challenge.id);
      return restart("もう一度ログインしてください");
    }
    const loginStates = new LoginStateRepository(this.env.DB);
    const loginState = await loginStates.find(user.id);
    if (loginState?.lockedUntil && loginState.lockedUntil > now) {
      return {
        error: {
          status: 403,
          data: {
            success: false,
            restart: true,
            message: "ログインの失敗が続いたため、一時的にログインを止めています。しばらくしてからお試しください",
          },
        } satisfies AuthResult<AuthRestartData>,
      };
    }
    return { otpRepo, challenge, user, loginState };
  }

  // REQ-004: OTP を確かめて、合っていればセッションを発行する。間違いはパスワードの失敗と同じく数え、上限でロックする
  async verifyLoginOtp(
    c: AppContext,
    input: VerifyLoginOtpInput,
  ): Promise<AuthResult<AuthRestartData | AuthFailureData | AuthLoginSuccessData>> {
    const now = new Date();
    const clientIp = c.req.header("CF-Connecting-IP") || c.req.header("X-Forwarded-For") || "UNKNOWN_IP";
    const loaded = await this.loadActiveChallenge(input.challengeId, now);
    if ("error" in loaded) return loaded.error!;
    const { otpRepo, challenge, user } = loaded;

    const config = (await getCompanySettings(this.env.COMPANY_SETTINGS).catch(() => null)) ?? {};
    const settings = readLoginOtpSettings(config);
    // BUG-121: 回数は照合の前に DB の中で増やす。増やせなければ(上限・確認済み)照合しない(同時に送られても上限を超えて試せない)
    const attemptCount = await otpRepo.claimAttempt(challenge.id, settings.maxAttempts);
    if (attemptCount === null) {
      await otpRepo.delete(challenge.id);
      return {
        status: 400,
        data: { success: false, restart: true, message: "確認コードの入力の回数が上限に達しました。もう一度ログインしてください" },
      };
    }

    const matched = timingSafeEqualHex(await hashLoginOtpCode(challenge.id, input.code), challenge.codeHash);
    if (!matched) {
      await writeAuditLog(c, "LOGIN_FAILED_WRONG_OTP", RESOURCE_KEY, user.id, null, {
        email: user.email,
        ipAddress: clientIp,
        reason: "確認コード(OTP)が一致しません。",
      });
      const locked = await this.failure.recordLoginFailure(c, user, now, clientIp);
      if (locked) {
        await otpRepo.delete(challenge.id);
        return { status: locked.status, data: { ...locked.data, restart: true } };
      }
      const remaining = settings.maxAttempts - attemptCount;
      if (remaining <= 0) {
        await otpRepo.delete(challenge.id);
        return {
          status: 400,
          data: { success: false, restart: true, message: "確認コードの入力の回数が上限に達しました。もう一度ログインしてください" },
        };
      }
      return {
        status: 401,
        data: { success: false, message: `確認コードが正しくありません(あと${remaining}回入力できます)` },
      };
    }

    // BUG-121: 確認済みにできた1件だけセッションを発行する(同時に正しいコードが送られても、2つ目以降は発行しない)
    if (!(await otpRepo.markVerified(challenge.id, now))) {
      return {
        status: 400,
        data: { success: false, restart: true, message: "確認コードの有効期限が切れたか、無効です。もう一度ログインしてください" },
      };
    }
    return await this.session.completeLogin(c, user, clientIp, now);
  }

  // REQ-004: OTP を送り直す。会社設定の間隔より早い場合は 429。送り直すと、コード・有効期限・入力の回数を振り直す
  async resendLoginOtp(
    input: ResendLoginOtpInput,
  ): Promise<AuthResult<AuthRestartData | AuthFailureData | AuthRetryData | AuthLoginOtpResendData>> {
    const now = new Date();
    const clientIp = this.scope.requestHeader("CF-Connecting-IP") || this.scope.requestHeader("X-Forwarded-For") || "UNKNOWN_IP";
    const loaded = await this.loadActiveChallenge(input.challengeId, now);
    if ("error" in loaded) return loaded.error!;
    const { otpRepo, challenge, user } = loaded;

    const config = (await getCompanySettings(this.env.COMPANY_SETTINGS).catch(() => null)) ?? {};
    const settings = readLoginOtpSettings(config);
    const waitSeconds = Math.ceil(
      (challenge.lastSentAt.getTime() + settings.resendIntervalSeconds * 1000 - now.getTime()) / 1000,
    );
    if (waitSeconds > 0) {
      return {
        status: 429,
        data: { success: false, retryAfterSeconds: waitSeconds, message: `確認コードの再送は、あと${waitSeconds}秒お待ちください` },
      };
    }

    const code = generateOtpCode(settings.digitCount);
    let channel: "email" | "slack";
    try {
      channel = await deliverLoginOtp({ env: this.env, config, user, code, expiryMinutes: settings.expiryMinutes });
    } catch (err) {
      if (!(err instanceof LoginOtpDeliveryError)) throw err;
      await this.scope.recordAuditsNow([{ action: "LOGIN_OTP_DELIVERY_FAILED", tableName: RESOURCE_KEY, recordId: user.id, oldValues: null, newValues: {
        email: user.email,
        ipAddress: clientIp,
        reason: err.message,
      } }]);
      return { status: 503, data: { success: false, message: err.message } };
    }
    await otpRepo.replaceCode(challenge.id, {
      codeHash: await hashLoginOtpCode(challenge.id, code),
      channel,
      expiresAt: new Date(now.getTime() + settings.expiryMinutes * 60_000),
      lastSentAt: now,
    });
    await this.scope.recordAuditsNow([{ action: "LOGIN_OTP_RESENT", tableName: RESOURCE_KEY, recordId: user.id, oldValues: null, newValues: {
      email: user.email,
      ipAddress: clientIp,
      channel,
    } }]);
    return {
      status: 200,
      data: {
        success: true,
        channel,
        expiresInMinutes: settings.expiryMinutes,
        resendIntervalSeconds: settings.resendIntervalSeconds,
      },
    };
  }
}
