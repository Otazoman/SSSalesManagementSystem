import { AuthRepository } from "./auth.repository";
import { Env } from "../../types/env";
import { UpdateNotificationSettingsInput } from "./auth.schema";
import { SessionPayload } from "../../platform/auth/session-token";
import { readWorkflowFlags } from "../../workflow-engine/settings";
import { getCompanySettings, type StoredCompanySettings } from "../../platform/kv/company-settings-cache";
import { fetchPermissionsForRole } from "../../platform/auth/screen-permission";
import { isLoginOtpRequired } from "../../platform/auth/login-otp";
import type { RequestScope } from "../../platform/http/request-scope";
import type { AuthFailureData, AuthProfileData, AuthResult, AuthSuccessMessageData } from "./auth-result";

const RESOURCE_KEY = "auth";

// ログイン中のユーザーの情報(権限・所属・承認の設定)と、本人の通知設定の変更
export class AuthProfileService {
  constructor(
    private repo: AuthRepository,
    private env: Env,
    private readonly scope: RequestScope,
  ) {}

  // ロール1件分の権限IDリストをKVキャッシュ優先で取得する共通ヘルパー
  // (getProfileで複数ロール分をループ呼び出しして合算するために切り出した)
  // PERF-07 B-4: サーバー側の画面の権限の確認でも同じものを使うため、platform/auth/screen-permission.ts へ移した
  private async fetchPermissionsForRole(roleId: string): Promise<string[]> {
    return fetchPermissionsForRole(this.env, roleId);
  }

  async getProfile(
    session: SessionPayload | null,
  ): Promise<AuthResult<AuthFailureData | AuthProfileData>> {
    if (!session) {
      return {
        status: 401,
        data: { success: false, message: "セッションがありません" },
      };
    }

    const { userId, employeeNumber, name, role, deptName, companyName, isAuditEnabled } =
      session;
    const currentRoleId = role || "general_user";

    // 複数ロール付与時の権限合算(不具合修正): 以前はログインcookieに保存した単一ロールの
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

    void this.scope.recordAuditsNow([{ action: "VERIFY_AUTH_PROFILE", tableName: RESOURCE_KEY, recordId: userId, oldValues: null, newValues: {
        roleId: displayRoleId,
        companyName: companyName || "",
        message:
          "Webフロントエンド初期化に伴うセッション検証が正常に通過しました",
      } }], isAuditEnabled);

    // PERF-04: 承認ワークフローのスイッチ(26個)は、会社設定(KV の "config")を1回だけ読んでまとめて判定する
    // (以前はスイッチごとに同じキーを読み、26回 JSON として解釈していた)。
    // 読めない・壊れている時は、以前と同じく全て OFF にする
    let companyConfig: StoredCompanySettings | null = null;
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
        // 初回のパスワードの変更が必要か(cookie に無い時は false)。画面はこれを見て変更の画面へ移る
        mustChangePassword: session.mustChangePassword === true,
      },
    };
  }

  // Item0: プロフィール画面からの自己編集(Slack通知設定)
  async updateNotificationSettings(
    session: SessionPayload | null,
    input: UpdateNotificationSettingsInput,
  ): Promise<AuthResult<AuthFailureData | AuthSuccessMessageData>> {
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

    void this.scope.recordAuditsNow([{ action: "UPDATE_NOTIFICATION_SETTINGS", tableName: RESOURCE_KEY, recordId: session.userId, oldValues: null, newValues: {
        slackUserIdSet: input.slackUserId !== undefined,
        notificationChannel: input.notificationChannel,
      } }], session.isAuditEnabled);

    return {
      status: 200,
      data: { success: true, message: "通知設定を更新しました" },
    };
  }
}
