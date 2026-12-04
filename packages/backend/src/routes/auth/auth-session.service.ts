import { AuthRepository } from "./auth.repository";
import { writeAuditLog } from "../../platform/audit/audit-logger";
import { Env } from "../../types/env";
import { setSessionCookie } from "../../platform/auth/get-session";
import { LoginStateRepository } from "../../platform/auth/login-state.repository";
import type { AppContext } from "../../platform/http/app-context";
import type { SessionPayload } from "../../platform/auth/session-token";
import type { AuthLoginSuccessData, AuthResult } from "./auth-result";

type LoginUser = NonNullable<Awaited<ReturnType<AuthRepository["findUserByEmail"]>>>;

const RESOURCE_KEY = "auth";

// ログイン成功時のセッションの発行(cookie・監査ログ)と、ログアウト
export class AuthSessionService {
  constructor(
    private repo: AuthRepository,
    private env: Env,
  ) {}

  // パスワード(OTP を使うユーザーは OTP も)を確かめた後に、セッションを発行する
  async completeLogin(
    c: AppContext,
    user: LoginUser,
    clientIp: string,
    now: Date,
  ): Promise<AuthResult<AuthLoginSuccessData>> {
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
      // 初回のパスワードの変更が済むまで、他のAPIは使えない(platform/auth/guard-password-change.ts)
      mustChangePassword: isFirstLogin,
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

  // ログアウト：このユーザーのそれまでのログインを全て無効にする。
  // BUG-024: cookieを消すだけでは、盗まれたcookieが期限まで使えるため、このユーザーのそれまでのログインを全て無効にする
  // (他の端末でのログインも終わる)。cookie の削除は応答の組み立て(ルーター)で行う。session はルーターが取得して渡す
  async logout(session: SessionPayload | null): Promise<AuthResult<{ success: true }>> {
    if (session) await new LoginStateRepository(this.env.DB).revokeSessions(session.userId);
    return { status: 200, data: { success: true } };
  }
}
