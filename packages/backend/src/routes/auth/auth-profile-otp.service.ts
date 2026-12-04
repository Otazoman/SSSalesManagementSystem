import { AuthRepository } from "./auth.repository";
import { Env } from "../../types/env";
import { VerifyProfileLoginOtpInput } from "./auth.schema";
import { SessionPayload } from "../../platform/auth/session-token";
import { getCompanySettings } from "../../platform/kv/company-settings-cache";
import { generateOtpCode } from "../../platform/otp/generate-otp-code";
import { LoginOtpRepository } from "../../platform/auth/login-otp.repository";
import {
  canSendLoginOtpByEmail,
  deliverLoginOtp,
  hashLoginOtpCode,
  LoginOtpDeliveryError,
  needsLoginOtp,
  readLoginOtpSettings,
  timingSafeEqualHex,
} from "../../platform/auth/login-otp";
import type { RequestScope } from "../../platform/http/request-scope";
import type {
  AuthFailureData,
  AuthOtpChallengeData,
  AuthResult,
  AuthRestartData,
  AuthRetryData,
  AuthSuccessMessageData,
} from "./auth-result";

const RESOURCE_KEY = "auth";

// プロフィールでの、本人によるログイン時の確認コード(OTP)の有効化
export class AuthProfileOtpService {
  constructor(
    private repo: AuthRepository,
    private env: Env,
    private readonly scope: RequestScope,
  ) {}

  // REQ-031: プロフィールで本人がログイン時の OTP を有効にする(1)。確認コードを送る。もう一度呼ぶと送り直し(会社設定の再送の間隔に従う)
  async startProfileLoginOtp(
    session: SessionPayload | null,
  ): Promise<AuthResult<AuthFailureData | AuthRetryData | AuthOtpChallengeData>> {
    if (!session) return { status: 401, data: { success: false, message: "セッションがありません" } };
    const user = await this.repo.findUserById(session.userId);
    if (!user || !user.isActive) return { status: 401, data: { success: false, message: "もう一度ログインしてください" } };

    const config = (await getCompanySettings(this.env.COMPANY_SETTINGS).catch(() => null)) ?? {};
    if (needsLoginOtp(user, config)) {
      return { status: 400, data: { success: false, message: "ログイン時の確認コード(OTP)は、すでに有効です" } };
    }
    // 管理者の画面で有効にする時と同じく、メールで送れることを確かめる(Slack に送れない時の切り替え先のため)
    if (!canSendLoginOtpByEmail(config, user.email)) {
      return {
        status: 400,
        data: {
          success: false,
          message: "ログイン時のOTPを有効にするには、メールアドレスと、会社設定のメール送信(SMTPのユーザー名・パスワード)の設定が必要です。管理者に連絡してください",
        },
      };
    }

    const settings = readLoginOtpSettings(config);
    const now = new Date();
    const otpRepo = new LoginOtpRepository(this.env.DB_OTP);
    const latest = await otpRepo.findLatestByUserId(user.id);
    if (latest) {
      const waitSeconds = Math.ceil(
        (latest.lastSentAt.getTime() + settings.resendIntervalSeconds * 1000 - now.getTime()) / 1000,
      );
      if (waitSeconds > 0) {
        return {
          status: 429,
          data: { success: false, retryAfterSeconds: waitSeconds, message: `確認コードの再送は、あと${waitSeconds}秒お待ちください` },
        };
      }
    }

    const challengeId = crypto.randomUUID();
    const code = generateOtpCode(settings.digitCount);
    let channel: "email" | "slack";
    try {
      channel = await deliverLoginOtp({ env: this.env, config, user, code, expiryMinutes: settings.expiryMinutes });
    } catch (err) {
      if (!(err instanceof LoginOtpDeliveryError)) throw err;
      return { status: 503, data: { success: false, message: err.message } };
    }
    await otpRepo.insert({
      id: challengeId,
      userId: user.id,
      codeHash: await hashLoginOtpCode(challengeId, code),
      channel,
      expiresAt: new Date(now.getTime() + settings.expiryMinutes * 60_000),
      lastSentAt: now,
      createdAt: now,
    });
    void this.scope.recordAuditsNow([{ action: "LOGIN_OTP_ENROLL_SENT", tableName: RESOURCE_KEY, recordId: user.id, oldValues: null, newValues: { channel } }], session.isAuditEnabled);

    return {
      status: 200,
      data: {
        success: true,
        challengeId,
        channel,
        digitCount: settings.digitCount,
        expiresInMinutes: settings.expiryMinutes,
        resendIntervalSeconds: settings.resendIntervalSeconds,
      },
    };
  }

  // REQ-031: プロフィールで本人がログイン時の OTP を有効にする(2)。確認コードが合えば有効にする。
  // 間違えてもログインの失敗には数えない(ログイン中の本人の操作のため)。入力の回数の上限はログインの OTP と同じ
  async verifyProfileLoginOtp(
    session: SessionPayload | null,
    input: VerifyProfileLoginOtpInput,
  ): Promise<AuthResult<AuthFailureData | AuthRestartData | AuthSuccessMessageData>> {
    if (!session) return { status: 401, data: { success: false, message: "セッションがありません" } };
    const now = new Date();
    const otpRepo = new LoginOtpRepository(this.env.DB_OTP);
    const challenge = await otpRepo.findById(input.challengeId);
    const restart = (message: string): AuthResult<AuthRestartData> => ({ status: 400, data: { success: false, restart: true, message } });
    if (!challenge || challenge.userId !== session.userId || challenge.verifiedAt || challenge.expiresAt <= now) {
      return restart("確認コードの有効期限が切れたか、無効です。もう一度「有効にする」からやり直してください");
    }

    const config = (await getCompanySettings(this.env.COMPANY_SETTINGS).catch(() => null)) ?? {};
    const settings = readLoginOtpSettings(config);
    const attemptCount = await otpRepo.claimAttempt(challenge.id, settings.maxAttempts);
    if (attemptCount === null) {
      await otpRepo.delete(challenge.id);
      return restart("確認コードの入力の回数が上限に達しました。もう一度「有効にする」からやり直してください");
    }
    const matched = timingSafeEqualHex(await hashLoginOtpCode(challenge.id, input.code), challenge.codeHash);
    if (!matched) {
      const remaining = settings.maxAttempts - attemptCount;
      if (remaining <= 0) {
        await otpRepo.delete(challenge.id);
        return restart("確認コードの入力の回数が上限に達しました。もう一度「有効にする」からやり直してください");
      }
      return { status: 401, data: { success: false, message: `確認コードが正しくありません(あと${remaining}回入力できます)` } };
    }
    if (!(await otpRepo.markVerified(challenge.id, now))) {
      return restart("確認コードの有効期限が切れたか、無効です。もう一度「有効にする」からやり直してください");
    }

    await this.repo.enableLoginOtp(session.userId);
    void this.scope.recordAuditsNow([{ action: "LOGIN_OTP_ENABLED_BY_USER", tableName: RESOURCE_KEY, recordId: session.userId, oldValues: { loginOtpEnabled: false }, newValues: { loginOtpEnabled: true } }], session.isAuditEnabled);
    return { status: 200, data: { success: true, message: "ログイン時の確認コード(OTP)を有効にしました。次回のログインから確認コードが必要です" } };
  }
}
