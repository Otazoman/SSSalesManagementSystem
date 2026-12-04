import { UserRepository } from "./user.repository";
import type * as schema from "../../../db/schema";
import { PermissionsService } from "../permissions/permissions.service";
import { hashPassword } from "../../../platform/auth/crypto";
import { LoginStateRepository } from "../../../platform/auth/login-state.repository";
import {
  findPasswordPolicyViolation,
  generateInitialPassword,
  getPasswordPolicy,
} from "../../../platform/auth/password-policy";
import { getCompanySettings } from "../../../platform/kv/company-settings-cache";
import { canSendLoginOtpByEmail } from "../../../platform/auth/login-otp";
import { enqueueNotification } from "../../../platform/notifications/enqueue-notification";
import { Env } from "../../../types/env";
import { parseCsv } from "../../../platform/csv/csv-parser";
import {
  SetupAdminInput,
  RegisterUserInput,
  UpdateUserInput,
} from "./user.schema";
import {
  BadRequestError,
  NotFoundError,
  ForbiddenError,
} from "../../../platform/http/http-error";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { requireSiteUrl } from "../../../platform/notifications/require-site-url";
import type { RequestScope } from "../../../platform/http/request-scope";

const RESOURCE_KEY = "admin_users";

// 認証・パスワード・セッション・ロールの割り当てに関わる処理(初期システム管理者の作成・登録・
// CSV の一括登録・更新・無効化・削除)。これらは分けずに1つのファイルに残す(認証の処理を動かさないため)
export class UserAccountService {
  constructor(
    private repo: UserRepository,
    private env: Env,
    private scope: RequestScope,
  ) {}

  async setupInitialAdmin(
    input: SetupAdminInput,
  ) {
    const total = await this.repo.countUsers();
    if (total > 0) throw new BadRequestError("既に初期化されています");

    let expectedSetupToken: string | null;
    try {
      expectedSetupToken = await this.env.SETUP_TOKEN.get();
    } catch {
      expectedSetupToken = null;
    }
    if (!expectedSetupToken || input.setupToken !== expectedSetupToken) {
      throw new ForbiddenError("初期セットアップトークンが正しくありません");
    }

    // 本人が設定するパスワードは、会社設定のルールを満たす必要がある(パスワードの変更と同じ)。
    // 初期設定の前は会社設定が無いため、既定のルール(8文字以上)で確かめる
    const passwordViolation = findPasswordPolicyViolation(
      input.password,
      await getPasswordPolicy(this.env.COMPANY_SETTINGS),
    );
    if (passwordViolation) throw new BadRequestError(passwordViolation);

    const now = new Date();
    const rootAdminId = crypto.randomUUID();
    const hashedPassword = await hashPassword(input.password);

    await this.repo.setupInitialAdmin(
      {
        id: rootAdminId,
        employeeNumber: input.employeeNumber,
        email: input.email,
        name: input.name,
        passwordHash: hashedPassword,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      // 1. システム管理者
      {
        id: "admin",
        name: "システム管理者",
        description: "システム全般の設定・全マスタデータの統制・権限管理",
        createdAt: now,
      },
      // 2. ワークフロー管理者 追加
      {
        id: "workflow_admin",
        name: "ワークフロー管理者",
        description: "全ワークフローの決裁・閲覧・処理状況の統制・監視",
        createdAt: now,
      },
      {
        userId: rootAdminId,
        roleId: "admin",
        departmentSurrogateId: null,
      },
    );

    // 標準の権限枠(画面 × 操作)を作る。ロールへの権限の割り当て(画面・CSV)の前提になる(BUG-001)
    await new PermissionsService(this.scope).ensureStandardPermissions();

    await this.scope.recordAuditNow("SETUP_INITIAL_ADMIN", RESOURCE_KEY, rootAdminId, null, {
      employeeNumber: input.employeeNumber,
      email: input.email,
      name: input.name,
      roleId: "admin",
    });
  }

  // 操作を行っているユーザーがシステム管理者(admin)であるか判定するヘルパー
  // REQ-004: ログイン時の OTP を ON にできるか(メールで送れること。Slack に送れない時もメールに切り替えるため)
  private async assertCanSendLoginOtp(email: string, rowLabel = "") {
    const config = (await getCompanySettings(this.env.COMPANY_SETTINGS)) ?? {};
    if (!canSendLoginOtpByEmail(config, email)) {
      throw new BadRequestError(
        `${rowLabel}ログイン時のOTPを有効にするには、メールアドレスと、会社設定のメール送信(SMTPのユーザー名・パスワード)の設定が必要です`,
      );
    }
  }

  private async checkIsSystemAdmin(operatorUserId: string): Promise<boolean> {
    const now = new Date();
    const matrixRels = await this.repo.fetchUserMatrixRelations(now);
    const myRels = matrixRels.filter((r) => r.userId === operatorUserId);
    return myRels.some((r) => r.roleId === "admin");
  }

  // BUG-129: システム管理者が1人も居なくなる操作を止める(居なくなるとユーザー管理を誰も操作できず、画面から戻せない)
  private async assertNotLastAdmin(userId: string, message: string) {
    if (!(await this.repo.hasAdminRole(userId))) return;
    if ((await this.repo.countOtherActiveAdmins(userId)) === 0) {
      throw new BadRequestError(message);
    }
  }

  // メールアドレスが、ほかのユーザーで既に使われていないか確かめる(DB の UNIQUE 制約と同じく無効なユーザーも含む)
  // excludeUserId: 更新する本人。本人が今のメールアドレスを残すのは重複にしない
  private async assertEmailAvailable(email: string, excludeUserId?: string) {
    const found = await this.repo.findByEmail(email);
    if (found && found.id !== excludeUserId) {
      throw new BadRequestError("このメールアドレスは既に使われています");
    }
  }

  async registerUser(input: RegisterUserInput) {
    // 従業員番号・メールアドレスは DB で一意。何も作る前に確かめて、重複は 400 で知らせる
    if (await this.repo.findByEmployeeNumber(input.employeeNumber)) {
      throw new BadRequestError("この従業員番号は既に使われています");
    }
    await this.assertEmailAvailable(input.email);
    const slackUserId = input.slackUserId?.trim() || null;
    const notificationChannel = input.notificationChannel ?? "email";
    if (notificationChannel === "slack" && !slackUserId) {
      throw new BadRequestError("通知方法を「Slack」にする場合はSlackメンバーIDの入力が必要です");
    }
    const loginOtpEnabled = input.loginOtpEnabled === true;
    if (loginOtpEnabled) await this.assertCanSendLoginOtp(input.email);
    // BUG-126: アカウント開設のメールを送る場合、サイトURLが未設定なら、ユーザーを作る前に 400 で知らせる
    const loginSiteUrl = input.sendEmail
      ? requireSiteUrl((await getCompanySettings(this.env.COMPANY_SETTINGS)) || {}, "ログインのリンク")
      : null;
    const now = new Date();
    const newUserId = crypto.randomUUID();
    // BUG-046: 管理者が入力したパスワードは、会社設定のルールを確かめずにそのまま使う。
    // 入力が無い場合は、ルールを満たす初期パスワードを暗号用の乱数で作る
    const initialPassword =
      input.password ||
      generateInitialPassword(await getPasswordPolicy(this.env.COMPANY_SETTINGS));
    const hashedPassword = await hashPassword(initialPassword);

    await this.repo.createUser(
      {
        id: newUserId,
        employeeNumber: input.employeeNumber,
        email: input.email,
        name: input.name,
        passwordHash: hashedPassword,
        isActive: true,
        slackUserId,
        notificationChannel,
        loginOtpEnabled,
        createdAt: now,
        updatedAt: now,
      },
      input.relations || [],
      now,
    );

    if (input.sendEmail) {
      const companySettings = this.env.COMPANY_SETTINGS;
      if (companySettings) {
        await companySettings.put(`require_change:${newUserId}`, "true", {
          expirationTtl: 259200,
        });

        const systemConfig = (await getCompanySettings(companySettings)) || {};
        const siteUrl = loginSiteUrl;
        const companyName = systemConfig.company_name || "販売管理システム";

        await enqueueNotification({
          dbLog: this.env.DB_LOG,
          type: "email",
          category: "account_creation",
          documentId: newUserId,
          recipientTo: input.email,
          subject: "【販売管理システム】アカウント開設のお知らせ",
          body: [
            `${input.name} 様`,
            "",
            `「${companyName}」へのアカウント登録が完了いたしました。`,
            `以下の初期パスワードを使用してシステムへログインしてください。`,
            "",
            `■ ログインURL: ${siteUrl}/login`,
            `■ 初期パスワード: ${initialPassword}`,
            "",
            `※ 初回ログイン時にパスワードの変更が必要です。`,
          ].join("\n"),
          performedById: newUserId,
        });
      }
    }

    await this.scope.recordAuditNow("CREATE_USER", RESOURCE_KEY, newUserId, null, {
      employeeNumber: input.employeeNumber,
      name: input.name,
      email: input.email,
      relations: input.relations,
    });
  }

  async bulkRegisterFromCsv(
    file: File,
  ): Promise<number> {
    const text = await file.text();
    const allRows = parseCsv(text);

    // 追加要望B: 出力形式は末尾にSlack列(slackUserId,notificationChannel)を持つ。
    // 従来の6列形式のCSVも受け付け、その場合はSlack設定を変更しない(後方互換)
    // REQ-004: さらに末尾にログイン時のOTPの列(loginOtpEnabled)を持つ形式も受け付ける(無い形式では OTP の設定を変更しない)
    const LEGACY_HEADER = "employeeNumber,name,email,departmentId,roleId,passwordRaw";
    const SLACK_HEADER = `${LEGACY_HEADER},slackUserId,notificationChannel`;
    const headerLine = allRows[0]?.join(",");
    const hasOtpColumn = headerLine === `${SLACK_HEADER},loginOtpEnabled`;
    const hasSlackColumns = headerLine === SLACK_HEADER || hasOtpColumn;
    if (allRows.length <= 1 || (headerLine !== LEGACY_HEADER && !hasSlackColumns)) {
      throw new BadRequestError("CSVヘッダー書式が正しくありません");
    }

    // REQ-004: OTP の列の値(true/false・1/0・ON/OFF。空欄は OFF)。全行を書き込む前に検証する
    const parseLoginOtp = (raw: string | undefined, index: number): boolean => {
      const value = (raw || "").trim().toLowerCase();
      if (["true", "1", "on"].includes(value)) return true;
      if (["", "false", "0", "off"].includes(value)) return false;
      throw new BadRequestError(`${index + 2}行目: loginOtpEnabledは true または false を指定してください`);
    };
    if (hasOtpColumn) {
      const config = (await getCompanySettings(this.env.COMPANY_SETTINGS)) ?? {};
      allRows.slice(1).forEach((columns, index) => {
        const [employeeNumber, , email, , , , , , loginOtpRaw] = columns;
        if (!employeeNumber || employeeNumber === "admin") return;
        if (parseLoginOtp(loginOtpRaw, index) && !canSendLoginOtpByEmail(config, email)) {
          throw new BadRequestError(
            `${index + 2}行目: ログイン時のOTPを有効にするには、メールアドレスと、会社設定のメール送信(SMTPのユーザー名・パスワード)の設定が必要です`,
          );
        }
      });
    }

    // Slack列がある場合は、書き込み前に全行を検証する(途中で失敗して一部だけ反映されるのを防ぐ)
    if (hasSlackColumns) {
      allRows.slice(1).forEach((columns, index) => {
        const [employeeNumber, , , , , , slackUserId, channel] = columns;
        if (!employeeNumber || employeeNumber === "admin") return;
        const normalizedChannel = (channel || "").trim() || "email";
        if (normalizedChannel !== "email" && normalizedChannel !== "slack") {
          throw new BadRequestError(
            `${index + 2}行目: notificationChannelは email または slack を指定してください`,
          );
        }
        if (normalizedChannel === "slack" && !(slackUserId || "").trim()) {
          throw new BadRequestError(
            `${index + 2}行目: 通知方法がslackの場合はslackUserIdが必要です`,
          );
        }
      });
    }

    const now = new Date();
    let successCount = 0;
    const clearedUserIds = new Set<string>();

    // TSK-016: 既存のユーザーと部門は、行ごとではなく最初にまとめて読む。書き込みはファイル全体を1回の batch で書き込む
    // (D1 を使う回数を行数によらず一定にする。BUG-049 の、役割を消した後に失敗して権限が無くなることがない点も変わらない)。
    // 同じ社員が複数の行にある(兼務)時は、前の行で登録・更新したユーザーを後の行で使う(以前は DB から読み直していた)
    const importRows = allRows
      .slice(1)
      .filter(([employeeNumber, name, email]) => employeeNumber && email && name && employeeNumber !== "admin");
    const knownUserByEmployeeNumber = new Map<string, { id: string }>(
      (await this.repo.findByEmployeeNumbers(importRows.map((columns) => columns[0]))).map((user) => [
        user.employeeNumber,
        { id: user.id },
      ]),
    );
    const activeDeptSurrogateIds = await this.repo.findActiveDepartmentSurrogateIds(
      importRows.filter((columns) => columns[4] && columns[4] !== "admin" && columns[3]).map((columns) => columns[3]),
      now,
    );
    // メールアドレスは DB で一意。別の社員の行と重なる行は、書き込む前に行番号付きで止める。
    // 比べるのは DB に入る値のまま(CSV の email は取込時に正規化しない)。
    // 既存のユーザーと、同じCSVの別の社員の行の両方を見る
    const emailOwnerEmployeeNumbers = new Map<string, string>(
      (await this.repo.findByEmails(importRows.map((columns) => columns[2]))).map((user) => [
        user.email,
        user.employeeNumber,
      ]),
    );
    allRows.slice(1).forEach((columns, index) => {
      const [employeeNumber, name, email] = columns;
      if (!employeeNumber || !email || !name || employeeNumber === "admin") return;
      const owner = emailOwnerEmployeeNumbers.get(email);
      if (owner !== undefined && owner !== employeeNumber) {
        throw new BadRequestError(`${index + 2}行目: このメールアドレスは既に使われています`);
      }
      emailOwnerEmployeeNumbers.set(email, employeeNumber);
    });

    const tx = recordWritesForBatch(this.repo, this.scope.db);

    for (const columns of allRows.slice(1)) {
      const [
        employeeNumber,
        name,
        email,
        departmentId,
        roleId,
        passwordRaw,
        slackUserIdRaw,
        channelRaw,
        loginOtpRaw,
      ] = columns;

      if (!employeeNumber || !email || !name || employeeNumber === "admin")
        continue;

      const uid = await tx.repo.upsertUserForBulk(
        employeeNumber,
        email,
        name,
        passwordRaw,
        clearedUserIds,
        now,
        hasSlackColumns
          ? {
              slackUserId: (slackUserIdRaw || "").trim() || null,
              notificationChannel: ((channelRaw || "").trim() || "email") as "email" | "slack",
              ...(hasOtpColumn ? { loginOtpEnabled: parseLoginOtp(loginOtpRaw, 0) } : {}),
            }
          : undefined,
        knownUserByEmployeeNumber.get(employeeNumber) ?? null,
      );
      knownUserByEmployeeNumber.set(employeeNumber, { id: uid });

      if (roleId) {
        await tx.repo.insertUserRelations(
          uid,
          [{ roleId, departmentId }],
          now,
          activeDeptSurrogateIds,
        );
      }
      successCount++;
    }
    await tx.commit();

    await this.scope.recordAuditNow("BULK_REGISTER_USERS", RESOURCE_KEY, "BATCH_PROCESS", null, {
      successCount,
    });

    return successCount;
  }

  async updateUserProfile(
    id: string,
    input: UpdateUserInput,
    operatorUserId?: string, // 操作者IDを受け取る引数を追加
  ) {
    // 操作者が admin でない場合（workflow_adminなど）は拒否
    if (operatorUserId) {
      const isAdmin = await this.checkIsSystemAdmin(operatorUserId);
      if (!isAdmin) {
        throw new ForbiddenError(
          "ユーザーを編集する権限がありません(システム管理者のみ可能です)",
        );
      }
    }

    const current = await this.repo.findById(id);
    if (!current) throw new NotFoundError("ユーザーが見つかりません");
    await this.assertEmailAvailable(input.email, id);
    if (current.employeeNumber === "admin" && input.isActive === false) {
      throw new BadRequestError(
        "初期システム管理者を無効化することはできません",
      );
    }
    // BUG-129: 初期システム管理者からはシステム管理者のロールを外せない。ほかのユーザーも、最後のシステム管理者なら外せない・無効にできない
    const nextHasAdminRole = (input.relations || []).some((r) => r?.roleId === "admin");
    if (current.employeeNumber === "admin" && !nextHasAdminRole) {
      throw new BadRequestError(
        "初期システム管理者からシステム管理者のロールを外すことはできません",
      );
    }
    if (!nextHasAdminRole || input.isActive === false) {
      await this.assertNotLastAdmin(
        id,
        "システム管理者が1人も居なくなるため、このユーザーのシステム管理者のロールを外す・無効化することはできません",
      );
    }

    // 追加要望B: Slack通知設定は指定された項目のみ更新する。更新後の組み合わせで「Slack」なのにIDが無い状態は拒否
    const nextSlackUserId =
      input.slackUserId !== undefined ? input.slackUserId?.trim() || null : current.slackUserId;
    const nextChannel = input.notificationChannel ?? current.notificationChannel ?? "email";
    if (nextChannel === "slack" && !nextSlackUserId) {
      throw new BadRequestError("通知方法を「Slack」にする場合はSlackメンバーIDの入力が必要です");
    }
    // REQ-004: OTP を使う状態で保存する場合は、メールで送れることを確かめる(Slack に送れない時の切り替え先のため)
    const nextLoginOtpEnabled =
      input.loginOtpEnabled !== undefined ? input.loginOtpEnabled : Boolean(current.loginOtpEnabled);
    if (nextLoginOtpEnabled && (input.loginOtpEnabled === true || input.email !== current.email)) {
      await this.assertCanSendLoginOtp(input.email);
    }

    const now = new Date();
    const oldSnapshot = { ...current, passwordHash: "[REDACTED]" };
    const updateData: Partial<typeof schema.users.$inferInsert> = {
      name: input.name,
      email: input.email,
      isActive: input.isActive !== undefined ? Boolean(input.isActive) : true,
      updatedAt: now,
    };
    if (input.slackUserId !== undefined) updateData.slackUserId = nextSlackUserId;
    if (input.notificationChannel !== undefined) updateData.notificationChannel = nextChannel;
    if (input.loginOtpEnabled !== undefined) updateData.loginOtpEnabled = nextLoginOtpEnabled;
    if (input.password)
      updateData.passwordHash = await hashPassword(input.password);

    await this.repo.updateUserProfile(
      id,
      updateData,
      input.relations || [],
      now,
    );

    // BUG-024: 無効化・パスワードの変更をしたら、そのユーザーのそれまでのログインを無効にする
    if (updateData.isActive === false || input.password) {
      await new LoginStateRepository(this.env.DB).revokeSessions(id, now);
    }

    await this.scope.recordAuditNow("UPDATE_USER_PROFILES", RESOURCE_KEY, id, oldSnapshot, {
      name: input.name,
      email: input.email,
      isActive: input.isActive,
      slackUserId: nextSlackUserId,
      notificationChannel: nextChannel,
      loginOtpEnabled: nextLoginOtpEnabled,
      relations: input.relations,
    });
  }

  async suspendUser(
    id: string,
    operatorUserId?: string, // 操作者IDを受け取る引数を追加
  ) {
    // 操作者が admin でない場合（workflow_adminなど）は拒否
    if (operatorUserId) {
      const isAdmin = await this.checkIsSystemAdmin(operatorUserId);
      if (!isAdmin) {
        throw new ForbiddenError(
          "ユーザーを無効化する権限がありません(システム管理者のみ可能です)",
        );
      }
    }

    const current = await this.repo.findById(id);
    if (!current) throw new NotFoundError("ユーザーが見つかりません");
    if (current.employeeNumber === "admin")
      throw new BadRequestError(
        "初期システム管理者を無効化することはできません",
      );
    // BUG-129: 無効化するとロールも消えるため、最後のシステム管理者は無効化できない
    await this.assertNotLastAdmin(
      id,
      "システム管理者が1人も居なくなるため、このユーザーを無効化することはできません",
    );

    const oldSnapshot = { ...current, passwordHash: "[REDACTED]" };
    await this.repo.suspendUser(id);
    await new LoginStateRepository(this.env.DB).revokeSessions(id); // BUG-024

    await this.scope.recordAuditNow("SUSPEND_USER_ACCOUNT", RESOURCE_KEY, id, oldSnapshot, {
      isActive: false,
      autoClearedRelations: true,
    });
  }

  async purgeUser(
    id: string,
    operatorUserId?: string, // 操作者IDを受け取る引数を追加
  ) {
    // 操作者が admin でない場合（workflow_adminなど）は拒否
    if (operatorUserId) {
      const isAdmin = await this.checkIsSystemAdmin(operatorUserId);
      if (!isAdmin) {
        throw new ForbiddenError(
          "ユーザーを削除する権限がありません(システム管理者のみ可能です)",
        );
      }
    }

    const current = await this.repo.findById(id);
    if (!current) throw new NotFoundError("ユーザーが見つかりません");
    if (current.employeeNumber === "admin")
      throw new BadRequestError("初期システム管理者は物理削除できません");

    const oldSnapshot = { ...current, passwordHash: "[REDACTED]" };
    try {
      await this.repo.purgeUser(id);
      await new LoginStateRepository(this.env.DB).delete(id); // BUG-022・024: ログインの状態も消す
    } catch (err) {
      if (err instanceof Error && err.message === "HAS_RELATIONS_REMAINING") {
        throw new BadRequestError(
          "まだ所属・権限マトリックスが残っているため削除できません",
        );
      }
      throw err;
    }

    await this.scope.recordAuditNow("PURGE_USER_ACCOUNT", RESOURCE_KEY, id, oldSnapshot, null);
  }
}
