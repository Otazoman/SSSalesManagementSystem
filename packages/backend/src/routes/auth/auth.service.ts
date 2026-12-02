import { Context } from "hono";
import { AuthRepository } from "./auth.repository";
import { hashPassword, verifyPassword } from "../../platform/auth/crypto";
import { writeAuditLog } from "../../platform/audit/audit-logger";
import { readWorkflowFlags } from "../../workflow-engine/settings";
import { Env } from "../../types/env";
import {
  LoginInput,
  ResendLoginOtpInput,
  UpdateNotificationSettingsInput,
  VerifyLoginOtpInput,
  VerifyProfileLoginOtpInput,
} from "./auth.schema";
import { SessionPayload } from "../../platform/auth/session-token";
import { setSessionCookie, clearSessionCookie, getSession } from "../../platform/auth/get-session";
import { LoginStateRepository } from "../../platform/auth/login-state.repository";
import { getCompanySettings } from "../../platform/kv/company-settings-cache";
import { fetchPermissionsForRole } from "../../platform/auth/screen-permission";
import { generateOtpCode } from "../../platform/otp/generate-otp-code";
import { LoginOtpRepository } from "../../platform/auth/login-otp.repository";
import {
  canSendLoginOtpByEmail,
  deliverLoginOtp,
  hashLoginOtpCode,
  isLoginOtpRequired,
  LoginOtpDeliveryError,
  needsLoginOtp,
  readLoginOtpSettings,
  timingSafeEqualHex,
} from "../../platform/auth/login-otp";

type LoginUser = NonNullable<Awaited<ReturnType<AuthRepository["findUserByEmail"]>>>;

const RESOURCE_KEY = "auth";

// 初期のシステム管理者の従業員番号(無効化できない。user.service.ts と同じ判定)
const INITIAL_ADMIN_EMPLOYEE_NUMBER = "admin";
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

export class AuthService {
  constructor(
    private repo: AuthRepository,
    private env: Env,
  ) {}

  // ロール1件分の権限IDリストをKVキャッシュ優先で取得する共通ヘルパー
  // (getProfileで複数ロール分をループ呼び出しして合算するために切り出した)
  // PERF-07 B-4: サーバー側の画面の権限の確認でも同じものを使うため、platform/auth/screen-permission.ts へ移した
  private async fetchPermissionsForRole(roleId: string): Promise<string[]> {
    return fetchPermissionsForRole(this.env, roleId);
  }

  async login(c: Context<{ Bindings: Env }>, input: LoginInput) {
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

    const invalidCredentials = {
      status: 401,
      data: {
        success: false,
        message: "メールアドレス(または従業員番号)またはパスワードが正しくありません",
      },
    };

    // ❌ 失敗①：メールアドレス/従業員番号なし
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

    // ❌ 一時的なロック中(初期のシステム管理者だけ。パスワードが合っていてもログインさせない)
    if (loginState?.lockedUntil && loginState.lockedUntil > now) {
      return {
        status: 403,
        data: {
          success: false,
          message: "ログインの失敗が続いたため、一時的にログインを止めています。しばらくしてからお試しください",
        },
      };
    }

    // ❌ 失敗②：パスワード不一致(BUG-021: 保存値そのものを入力しても一致しない)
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
      const locked = await this.recordLoginFailure(c, user, now, clientIp);
      return locked ?? invalidCredentials;
    }

    // ❌ 失敗③：無効化アカウント(BUG-022: パスワードが合っている時だけ伝える。存在の有無を漏らさないため)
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
      return await this.startLoginOtp(c, user, clientIp, now);
    }

    return await this.completeLogin(c, user, clientIp, now);
  }

  // パスワード(OTP を使うユーザーは OTP も)を確かめた後に、セッションを発行する
  private async completeLogin(
    c: Context<{ Bindings: Env }>,
    user: LoginUser,
    clientIp: string,
    now: Date,
  ) {
    // ログインに成功したら、続けて失敗した回数を0に戻す
    const loginStates = new LoginStateRepository(this.env.DB);
    const loginState = await loginStates.find(user.id);
    if (loginState && (loginState.failedCount > 0 || loginState.lockedUntil)) {
      await loginStates.resetFailures(user.id);
    }

    // 所属・権限関係の読み込み
    const relations = await this.repo.fetchUserMatrixRelations(user.id, now);
    let assignedRole = "user";
    let departmentName = "未配属";

    if (relations.length > 0) {
      // 複数ロールが付与されている場合、表示用ロール(role Cookie/部署名)はadminを優先する。
      // 実際の画面権限はgetProfile側で付与済み全ロールの権限を合算して決めるため、ここでの
      // 選択はログイン直後の表示・監査ログ用のラベルにのみ影響する。
      const primaryRel =
        relations.find((r) => r.roleId === "admin") || relations[0];
      assignedRole = primaryRel.roleId;
      if (primaryRel.roleId === "admin") {
        departmentName = "全社共通";
      } else {
        departmentName = primaryRel.departmentName || "名称未設定";
      }
    }

    // KV から設定を取得
    const kvData = await this.env.COMPANY_SETTINGS.get("config");
    let isAuditLogEnabled = true;
    let companyName = "サンプル";

    if (kvData && kvData.trim() !== "") {
      try {
        const parsed = JSON.parse(kvData);
        if (parsed && typeof parsed === "object") {
          companyName = parsed.company_name || companyName;
          isAuditLogEnabled =
            parsed.is_audit_log_enabled === true ||
            parsed.is_audit_log_enabled === "true";
        }
      } catch (parseError) {
        console.error(
          "KV 'config' のパースに失敗したため、デフォルト値を適用します:",
          parseError,
        );
      }
    }

    const hasRequireChangeKey = await this.env.COMPANY_SETTINGS.get(
      `require_change:${user.id}`,
    );
    const isFirstLogin = hasRequireChangeKey === "true";

    // 署名付きセッションcookieの発行(httpOnly・改ざん不可)。
    // 従来6本のcookieに分散していた値を1本のJSON化ペイロードにまとめ、HMAC署名する。
    await setSessionCookie(c, {
      userId: user.id,
      employeeNumber: user.employeeNumber,
      name: user.name,
      role: assignedRole,
      deptName: departmentName,
      companyName: companyName,
      isAuditEnabled: isAuditLogEnabled,
    });

    // 監査ログ
    await writeAuditLog(
      c,
      "USER_LOGIN_SUCCESS",
      RESOURCE_KEY,
      user.id,
      null,
      {
        email: user.email,
        name: user.name,
        role: assignedRole,
        departmentName: departmentName,
        ipAddress: clientIp,
      },
      isAuditLogEnabled,
    );

    return {
      status: 200,
      data: {
        success: true,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: assignedRole,
          departmentName: departmentName,
          companyName: companyName,
          mustChangePassword: isFirstLogin,
        },
      },
    };
  }

  // REQ-004: OTP を作って送り、チャレンジ(OTP の確認・再送に使うID)を返す。送れなかった場合は 503(失敗の回数には数えない)
  private async startLoginOtp(
    c: Context<{ Bindings: Env }>,
    user: LoginUser,
    clientIp: string,
    now: Date,
  ) {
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
    const restart = (message: string) => ({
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
        },
      };
    }
    return { otpRepo, challenge, user, loginState };
  }

  // REQ-004: OTP を確かめて、合っていればセッションを発行する。間違いはパスワードの失敗と同じく数え、上限でロックする
  async verifyLoginOtp(c: Context<{ Bindings: Env }>, input: VerifyLoginOtpInput) {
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
      const locked = await this.recordLoginFailure(c, user, now, clientIp);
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
    return await this.completeLogin(c, user, clientIp, now);
  }

  // REQ-004: OTP を送り直す。会社設定の間隔より早い場合は 429。送り直すと、コード・有効期限・入力の回数を振り直す
  async resendLoginOtp(c: Context<{ Bindings: Env }>, input: ResendLoginOtpInput) {
    const now = new Date();
    const clientIp = c.req.header("CF-Connecting-IP") || c.req.header("X-Forwarded-For") || "UNKNOWN_IP";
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
      await writeAuditLog(c, "LOGIN_OTP_DELIVERY_FAILED", RESOURCE_KEY, user.id, null, {
        email: user.email,
        ipAddress: clientIp,
        reason: err.message,
      });
      return { status: 503, data: { success: false, message: err.message } };
    }
    await otpRepo.replaceCode(challenge.id, {
      codeHash: await hashLoginOtpCode(challenge.id, code),
      channel,
      expiresAt: new Date(now.getTime() + settings.expiryMinutes * 60_000),
      lastSentAt: now,
    });
    await writeAuditLog(c, "LOGIN_OTP_RESENT", RESOURCE_KEY, user.id, null, {
      email: user.email,
      ipAddress: clientIp,
      channel,
    });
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

  // BUG-022: パスワードの失敗を数え、上限に達したらロックする。ロックした場合はその応答を返す。
  // 上限(会社設定の login_max_failed_attempts。0は制限なし)に達したら、通常のユーザーは無効化し、
  // 無効化できない初期のシステム管理者は一定時間ログインを止める。
  // 最後の失敗から時間が空いた場合は、数え直す(たまの入力ミスが積み重なってロックされないように)
  private async recordLoginFailure(
    c: Context<{ Bindings: Env }>,
    user: { id: string; email: string; employeeNumber: string },
    now: Date,
    clientIp: string,
  ) {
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

  async getProfile(
    c: Context<{ Bindings: Env }>,
    session: SessionPayload | null,
  ) {
    if (!session) {
      return {
        status: 401,
        data: { success: false, message: "セッションがありません" },
      };
    }

    const { userId, employeeNumber, name, role, deptName, companyName, isAuditEnabled } =
      session;
    const currentRoleId = role || "general_user";

    // 💡 複数ロール付与時の権限合算(不具合修正): 以前はログインcookieに保存した単一ロールの
    // 権限しか見ておらず、ユーザーに複数ロールが付与されていても(例: 課長 + 経理確認者)、
    // 後から付与したロール次第で先に付与されていたロールの権限が反映されなくなっていた
    // (ロール追加のたびに参照先ロールが不定に変わり、弱い方の権限しか有効にならないように
    // 見える不具合)。ここではユーザーに紐づく全ロールを取り直し、各ロールの権限を和集合として
    // 合算する。
    const relations = await this.repo.fetchUserMatrixRelations(userId, new Date());
    const roleIds =
      relations.length > 0
        ? Array.from(new Set(relations.map((r) => r.roleId)))
        : [currentRoleId];

    const permissionSet = new Set<string>();
    // PERF-04: ロールごとの権限の取得は互いに依存しないため、並行して行う
    const permissionsByRole = await Promise.all(
      roleIds.map((roleId) => this.fetchPermissionsForRole(roleId)),
    );
    for (const rolePermissions of permissionsByRole) {
      rolePermissions.forEach((p) => permissionSet.add(p));
    }
    const permissions = Array.from(permissionSet);

    // 画面側のadminバイパス判定(roleId === "admin")のため、付与ロールにadminが含まれる場合は
    // それを優先して返す(ログイン時点でadmin以外のロールがcookieに記録されていても正しく判定される)
    const displayRoleId = roleIds.includes("admin") ? "admin" : currentRoleId;

    void writeAuditLog(
      c,
      "VERIFY_AUTH_PROFILE",
      RESOURCE_KEY,
      userId,
      null,
      {
        roleId: displayRoleId,
        companyName: companyName || "",
        message:
          "Webフロントエンド初期化に伴うセッション検証が正常に通過しました",
      },
      isAuditEnabled,
    );

    // PERF-04: 承認ワークフローのスイッチ(26個)は、会社設定(KV の "config")を1回だけ読んでまとめて判定する
    // (以前はスイッチごとに同じキーを読み、26回 JSON として解釈していた)。
    // 読めない・壊れている時は、以前と同じく全て OFF にする
    let companyConfig: Record<string, any> | null = null;
    try {
      if (this.env.COMPANY_SETTINGS) {
        companyConfig = await getCompanySettings(this.env.COMPANY_SETTINGS);
      }
    } catch (error) {
      console.error("承認ワークフローの設定(会社設定)の読み取りに失敗しました:", error);
    }
    const workflowFlags = readWorkflowFlags(companyConfig);

    const notificationSettings = await this.repo.findNotificationSettings(
      userId,
    );

    // 追加要望F: 申請部門選択のため、ユーザーが実際に所属する部門一覧(重複除去)を返す。
    // 有効期間外(validFrom/validTo)の部門はfetchUserMatrixRelations内のJOIN条件で
    // 既に除外されているため、departmentId/departmentNameがnullの行はスキップする。
    const departmentMap = new Map<
      string,
      { surrogateId: string; id: string; name: string }
    >();
    for (const r of relations) {
      if (r.departmentSurrogateId && r.departmentId && r.departmentName) {
        departmentMap.set(r.departmentSurrogateId, {
          surrogateId: r.departmentSurrogateId,
          id: r.departmentId,
          name: r.departmentName,
        });
      }
    }
    const departments = Array.from(departmentMap.values());

    return {
      status: 200,
      data: {
        id: userId,
        employeeNumber: employeeNumber,
        name: name,
        roleId: displayRoleId,
        deptName: deptName || "未配属",
        companyName: companyName || "サンプル 販売管理",
        permissions: permissions,
        departments: departments,
        ...workflowFlags,
        slackUserId: notificationSettings?.slackUserId || null,
        notificationChannel: notificationSettings?.notificationChannel || "email",
        // REQ-031: プロフィール画面の「ログイン時の確認コード(OTP)」の表示に使う
        loginOtpEnabled: Boolean(notificationSettings?.loginOtpEnabled),
        loginOtpRequired: isLoginOtpRequired(companyConfig),
      },
    };
  }

  // Item0: プロフィール画面からの自己編集(Slack通知設定)
  async updateNotificationSettings(
    c: Context<{ Bindings: Env }>,
    session: SessionPayload | null,
    input: UpdateNotificationSettingsInput,
  ) {
    if (!session) {
      return {
        status: 401,
        data: { success: false, message: "セッションがありません" },
      };
    }

    await this.repo.updateNotificationSettings(session.userId, {
      slackUserId:
        input.slackUserId === undefined
          ? undefined
          : input.slackUserId?.trim() || null,
      notificationChannel: input.notificationChannel,
    });

    void writeAuditLog(
      c,
      "UPDATE_NOTIFICATION_SETTINGS",
      RESOURCE_KEY,
      session.userId,
      null,
      {
        slackUserIdSet: input.slackUserId !== undefined,
        notificationChannel: input.notificationChannel,
      },
      session.isAuditEnabled,
    );

    return {
      status: 200,
      data: { success: true, message: "通知設定を更新しました" },
    };
  }

  // REQ-031: プロフィールで本人がログイン時の OTP を有効にする(1)。確認コードを送る。もう一度呼ぶと送り直し(会社設定の再送の間隔に従う)
  async startProfileLoginOtp(c: Context<{ Bindings: Env }>, session: SessionPayload | null) {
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
    void writeAuditLog(c, "LOGIN_OTP_ENROLL_SENT", RESOURCE_KEY, user.id, null, { channel }, session.isAuditEnabled);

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
    c: Context<{ Bindings: Env }>,
    session: SessionPayload | null,
    input: VerifyProfileLoginOtpInput,
  ) {
    if (!session) return { status: 401, data: { success: false, message: "セッションがありません" } };
    const now = new Date();
    const otpRepo = new LoginOtpRepository(this.env.DB_OTP);
    const challenge = await otpRepo.findById(input.challengeId);
    const restart = (message: string) => ({ status: 400, data: { success: false, restart: true, message } });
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
    void writeAuditLog(
      c,
      "LOGIN_OTP_ENABLED_BY_USER",
      RESOURCE_KEY,
      session.userId,
      { loginOtpEnabled: false },
      { loginOtpEnabled: true },
      session.isAuditEnabled,
    );
    return { status: 200, data: { success: true, message: "ログイン時の確認コード(OTP)を有効にしました。次回のログインから確認コードが必要です" } };
  }

  // ログアウト：署名付きセッションcookieを失効させる(httpOnlyのためJSからは消せない)。
  // BUG-024: cookieを消すだけでは、盗まれたcookieが期限まで使えるため、このユーザーのそれまでのログインを全て無効にする
  // (他の端末でのログインも終わる)
  async logout(c: Context<{ Bindings: Env }>) {
    const session = await getSession(c);
    if (session) await new LoginStateRepository(this.env.DB).revokeSessions(session.userId);
    clearSessionCookie(c);
    return { status: 200, data: { success: true } };
  }
}
