import { eq, and, or, desc, gte, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";
import * as schema from "../../../db/schema";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import type { AppDb } from "../../../platform/db/create-db";
import { inJsonList } from "../../../platform/repository/in-json-list";

// #14-2⑤: index.tsで直接drizzle()を生成していたのをRepository層へ移す(ロジック変更なし)
export function createWorkflowTasksDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

// Drizzle のスキーマ定義から直接型を抽出
export type UserRole = typeof schema.userRoles.$inferSelect;
export type User = typeof schema.users.$inferSelect;
export type WorkflowLog = typeof schema.workflowLogs.$inferSelect;
export type MasterApprovalRequest =
  typeof schema.masterApprovalRequests.$inferSelect;
export type ApprovalFlow = typeof schema.approvalFlows.$inferSelect;
export type ApprovalFlowStep = typeof schema.approvalFlowSteps.$inferSelect;
export type MasterApprovalContext =
  typeof schema.masterApprovalContexts.$inferSelect;
export type Partner = typeof schema.partners.$inferSelect; // Customer -> Partner に変更

export class WorkflowTasksRepository {
  /** ユーザーのロール一覧を取得 */
  static async getUserRoles(db: AppDb, userId: string): Promise<UserRole[]> {
    return await db
      .select()
      .from(schema.userRoles)
      .where(eq(schema.userRoles.userId, userId));
  }

  /** 有効なユーザーであるか確認 */
  static async checkActiveUser(db: AppDb, userId: string): Promise<User | null> {
    const res = await db
      .select()
      .from(schema.users)
      .where(and(eq(schema.users.id, userId), eq(schema.users.isActive, true)))
      .limit(1);
    return res[0] || null;
  }

  /** PENDING状態のログを取得 */
  static async getPendingLogs(db: AppDb): Promise<WorkflowLog[]> {
    return await db
      .select()
      .from(schema.workflowLogs)
      .where(eq(schema.workflowLogs.status, "PENDING"));
  }

  /** IDからログを取得 */
  static async getLogById(db: AppDb, logId: string): Promise<WorkflowLog | null> {
    const res = await db
      .select()
      .from(schema.workflowLogs)
      .where(eq(schema.workflowLogs.id, logId))
      .limit(1);
    return res[0] || null;
  }

  /** PENDING状態の親申請リクエストを取得 */
  static async getPendingParentRequest(
    db: AppDb,
    targetId: string,
    targetType: string,
  ): Promise<MasterApprovalRequest | null> {
    const res = await db
      .select()
      .from(schema.masterApprovalRequests)
      .where(
        and(
          eq(schema.masterApprovalRequests.targetId, targetId),
          eq(schema.masterApprovalRequests.targetType, targetType),
          eq(schema.masterApprovalRequests.status, "PENDING"),
        ),
      )
      .limit(1);
    return res[0] || null;
  }

  /** IDから親申請リクエストを取得 */
  static async getParentRequestById(
    db: AppDb,
    requestId: string,
  ): Promise<MasterApprovalRequest | null> {
    const res = await db
      .select()
      .from(schema.masterApprovalRequests)
      .where(eq(schema.masterApprovalRequests.id, requestId))
      .limit(1);
    return res[0] || null;
  }

  /**
   * 有効なフロー定義を取得。
   * 同一requestTypeに金額帯の異なる複数のアクティブフローが定義されている場合(見積の
   * 「100万未満」「1000万未満」等)のみ、amountで正しい方に絞り込む。該当requestTypeの
   * アクティブフローが1件だけの場合は、従来通りamountを見ずにそのまま返す(単一フローの
   * マスタ(取引先等)で、金額帯が実際の値と一致しない定義(例: minAmount=0,maxAmount=0の
   * センチネル値)が既に運用されているケースへの互換性を壊さないため)。
   */
  static async getActiveFlow(
    db: AppDb,
    requestType: string,
    amount?: number,
  ): Promise<ApprovalFlow | null> {
    const matches = await db
      .select()
      .from(schema.approvalFlows)
      .where(
        and(
          eq(schema.approvalFlows.requestType, requestType),
          eq(schema.approvalFlows.isActive, true),
        ),
      );

    if (matches.length <= 1) return matches[0] || null;
    if (amount === undefined) return matches[0];

    const amountMatch = matches.find(
      (f: ApprovalFlow) => f.minAmount <= amount && f.maxAmount >= amount,
    );
    return amountMatch || matches[0];
  }

  /**
   * Item9 Phase2: 申請(masterApprovalRequests)に紐付くフロー定義を取得する。
   * request.flowId(startWorkflow()時点でマッチしたフロー)が設定されていればそれを直接使う。
   * これにより、matchField/matchValueで分岐する複数フローが同一requestType・同一金額帯に
   * 存在する場合でも、承認進行中に申請時点と異なるフロー(異なるステップ構成)を誤って
   * 拾ってしまう不具合を避けられる。flowIdが未設定(この修正より前に作成されたPENDING申請)
   * の場合のみ、従来通りgetActiveFlow()によるtargetType+金額での再解決にフォールバックする。
   */
  static async resolveFlowForRequest(
    db: AppDb,
    request: MasterApprovalRequest,
    amount?: number,
  ): Promise<ApprovalFlow | null> {
    if (request.flowId) {
      const res = await db
        .select()
        .from(schema.approvalFlows)
        .where(eq(schema.approvalFlows.id, request.flowId))
        .limit(1);
      if (res[0]) return res[0];
    }
    return await this.getActiveFlow(db, request.targetType, amount);
  }

  /** フローのステップ定義一覧を順序指定で取得 */
  static async getFlowSteps(
    db: AppDb,
    flowId: string,
  ): Promise<ApprovalFlowStep[]> {
    return await db
      .select()
      .from(schema.approvalFlowSteps)
      .where(eq(schema.approvalFlowSteps.flowId, flowId))
      .orderBy(schema.approvalFlowSteps.stepOrder);
  }

  /** 特定ステップ定義を取得 */
  static async getFlowStepByOrder(
    db: AppDb,
    flowId: string,
    stepOrder: number,
  ): Promise<ApprovalFlowStep | null> {
    const res = await db
      .select()
      .from(schema.approvalFlowSteps)
      .where(
        and(
          eq(schema.approvalFlowSteps.flowId, flowId),
          eq(schema.approvalFlowSteps.stepOrder, stepOrder),
        ),
      )
      .limit(1);
    return res[0] || null;
  }

  /** ユーザー名を取得 */
  static async getUserName(db: AppDb, userId: string): Promise<string> {
    const res = await db
      .select({ name: schema.users.name })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1);
    return res[0]?.name || userId;
  }

  /** ユーザーのメールアドレスを取得(未登録ならnull) */
  static async getUserEmail(db: AppDb, userId: string): Promise<string | null> {
    const res = await db
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1);
    return res[0]?.email || null;
  }

  /** 指定したユーザーID群のうち、アクティブなユーザーの空でないメールアドレス一覧を取得 */
  static async getActiveUserEmails(
    db: AppDb,
    userIds: string[],
  ): Promise<string[]> {
    if (userIds.length === 0) return [];
    const users = await db
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(and(inJsonList(schema.users.id, userIds), eq(schema.users.isActive, true)));
    return users
      .map((u: { email: string | null }) => u.email)
      .filter((e: string | null): e is string => Boolean(e && e.trim() !== ""));
  }

  /** 退避コンテキストを取得 */
  static async getApprovalContext(
    db: AppDb,
    requestId: string,
  ): Promise<MasterApprovalContext | null> {
    const res = await db
      .select()
      .from(schema.masterApprovalContexts)
      .where(eq(schema.masterApprovalContexts.requestId, requestId))
      .limit(1);
    return res[0] || null;
  }

  /** 取引先（partners）を取得 */
  static async getPartnerById(db: AppDb, id: string): Promise<Partner | null> {
    const res = await db
      .select()
      .from(schema.partners)
      .where(eq(schema.partners.id, id))
      .limit(1);
    return res[0] || null;
  }

  /** ログのステータス更新 */
  static async updateWorkflowLogStatus(
    db: AppDb,
    logId: string,
    status: string,
    approverId: string | null,
    comment: string | null,
    performedAt: Date | null,
  ): Promise<void> {
    await db
      .update(schema.workflowLogs)
      .set({ status, approverId, comment, performedAt })
      .where(eq(schema.workflowLogs.id, logId));
  }

  /** 次のステップ用ワークフローログの挿入 */
  static async insertWorkflowLog(
    db: AppDb,
    values: Omit<WorkflowLog, "createdAt" | "updatedAt">,
  ): Promise<void> {
    await db.insert(schema.workflowLogs).values(values);
  }

  /** 親申請リクエストの更新 */
  static async updateMasterApprovalRequest(
    db: AppDb,
    requestId: string,
    values: Partial<MasterApprovalRequest>,
  ): Promise<void> {
    await db
      .update(schema.masterApprovalRequests)
      .set(values)
      .where(eq(schema.masterApprovalRequests.id, requestId));
  }

  /** 取引先マスタの更新 */
  static async updatePartner(
    db: AppDb,
    partnerId: string,
    values: Partial<Partner>,
  ): Promise<void> {
    await db
      .update(schema.partners)
      .set(values)
      .where(eq(schema.partners.id, partnerId));
  }

  /** 取引先添付ファイルの挿入 */
  static async insertPartnerAttachment(
    db: AppDb,
    values: typeof schema.partnerAttachments.$inferInsert,
  ): Promise<void> {
    await db.insert(schema.partnerAttachments).values(values);
  }

  /** ファームバンキング: 取引先の振込先口座の挿入 */
  static async insertPartnerBankAccount(
    db: AppDb,
    values: typeof schema.partnerBankAccounts.$inferInsert,
  ): Promise<void> {
    await db.insert(schema.partnerBankAccounts).values(values);
  }

  /** 最新の親申請リクエストを取得 */
  static async getLatestMasterApprovalRequest(
    db: AppDb,
    targetId: string,
    targetType: string = "master_partners",
  ): Promise<MasterApprovalRequest | null> {
    const res = await db
      .select()
      .from(schema.masterApprovalRequests)
      .where(
        and(
          eq(schema.masterApprovalRequests.targetId, targetId),
          eq(schema.masterApprovalRequests.targetType, targetType),
        ),
      )
      .orderBy(desc(schema.masterApprovalRequests.createdAt))
      .limit(1);
    return res[0] || null;
  }

  /** 管理者向け: 全ワークフローログを新しい順に取得(ステータス絞り込み任意) */
  static async getWorkflowLogsForAdmin(
    db: AppDb,
    statusFilter?: string | null,
  ): Promise<WorkflowLog[]> {
    return await db
      .select()
      .from(schema.workflowLogs)
      .where(statusFilter ? eq(schema.workflowLogs.status, statusFilter) : undefined)
      .orderBy(desc(schema.workflowLogs.performedAt), desc(schema.workflowLogs.id));
  }

  /** 指定した申請者(applicantId)が起票した申請の対象(targetId/targetType)一覧を取得 */
  static async getRequestTargetsByApplicant(
    db: AppDb,
    applicantId: string,
  ): Promise<Array<{ targetId: string; targetType: string }>> {
    return await db
      .select({
        targetId: schema.masterApprovalRequests.targetId,
        targetType: schema.masterApprovalRequests.targetType,
      })
      .from(schema.masterApprovalRequests)
      .where(eq(schema.masterApprovalRequests.applicantId, applicantId));
  }

  /**
   * 一般ユーザー向け: 自分に関連するワークフローログを取得
   * (自分が処理した / 自分宛でPENDING中 / 自分が起票した申請に紐づくログ、のいずれか)
   */
  static async getMyRelevantWorkflowLogs(
    db: AppDb,
    params: {
      loginUserId: string;
      myRoleIds: string[];
      requestTargets: Array<{ targetId: string; targetType: string }>;
      statusFilter?: string | null;
    },
  ): Promise<WorkflowLog[]> {
    const { loginUserId, myRoleIds, requestTargets, statusFilter } = params;

    const statusCondition =
      statusFilter && statusFilter !== "all"
        ? eq(schema.workflowLogs.status, statusFilter)
        : undefined;

    const resultsById = new Map<string, WorkflowLog>();

    // 承認者としての関連ログ(自分が承認者/自分のロールが承認待ち)は、それ単独で
    // 別クエリとして実行する(束縛パラメータ数は常に小さいため分割不要)
    const approverCondition = or(
      eq(schema.workflowLogs.approverId, loginUserId),
      and(
        eq(schema.workflowLogs.status, "PENDING"),
        myRoleIds.length > 0
          ? inArray(schema.workflowLogs.approverRoleId, myRoleIds)
          : undefined,
      ),
    );
    const approverRows: WorkflowLog[] = await db
      .select()
      .from(schema.workflowLogs)
      .where(
        statusCondition ? and(approverCondition, statusCondition) : approverCondition,
      );
    approverRows.forEach((row) => resultsById.set(row.id, row));

    // 以前はrequestTargets(申請者が起票した申請の対象)1件ごとに
    // and(targetId=x, targetType=y)というOR節を積んでいたため、申請件数が
    // 増えるとOR節が申請数分そのまま膨れ上がり、D1のクエリ複雑度上限に達して
    // 500エラーになっていた(Item5検証で1ユーザーが50件超申請した際に実際に発生)。
    // targetTypeごとにtargetIdをまとめてinArrayへ集約し、OR節の数を
    // 「distinct targetTypeの種類数」に抑える対応を行ったが、対象マスタ・在庫系の
    // targetTypeが増え続けた結果、束縛パラメータの総数自体がD1の上限(1クエリ100個)を
    // 超えて再び500エラーになった(2026-08-25、申請履歴画面で再発)。
    // OR節の数ではなく束縛パラメータの総数を基準に、複数クエリへ分割して実行し、
    // 結果をlog.id(主キー)でマージ・重複排除する(マッチング条件自体は変更しない)。
    const targetIdsByType = new Map<string, Set<string>>();
    requestTargets.forEach((req) => {
      const ids = targetIdsByType.get(req.targetType) ?? new Set<string>();
      ids.add(req.targetId);
      targetIdsByType.set(req.targetType, ids);
    });

    // D1の1クエリあたり束縛パラメータ上限(100)に対して余裕を持たせた安全値
    const MAX_PARAMS_PER_QUERY = 90;

    // targetTypeごとのID集合を、1チャンクあたりのパラメータ数(type分の1 + ID数)が
    // 上限を超えないよう分割する
    const targetChunks: Array<{ targetType: string; targetIds: string[] }> = [];
    targetIdsByType.forEach((idsSet, targetType) => {
      const ids = [...idsSet];
      const maxIdsPerChunk = MAX_PARAMS_PER_QUERY - 1;
      for (let i = 0; i < ids.length; i += maxIdsPerChunk) {
        targetChunks.push({ targetType, targetIds: ids.slice(i, i + maxIdsPerChunk) });
      }
    });

    // チャンクを、クエリ1回あたりの合計パラメータ数が上限に収まる単位でバッチにまとめる
    const batches: Array<Array<{ targetType: string; targetIds: string[] }>> = [];
    let currentBatch: Array<{ targetType: string; targetIds: string[] }> = [];
    let currentBatchParamCount = 0;
    for (const chunk of targetChunks) {
      const chunkParamCount = 1 + chunk.targetIds.length;
      if (
        currentBatch.length > 0 &&
        currentBatchParamCount + chunkParamCount > MAX_PARAMS_PER_QUERY
      ) {
        batches.push(currentBatch);
        currentBatch = [];
        currentBatchParamCount = 0;
      }
      currentBatch.push(chunk);
      currentBatchParamCount += chunkParamCount;
    }
    if (currentBatch.length > 0) batches.push(currentBatch);

    for (const batch of batches) {
      const batchCondition = or(
        ...batch.map((chunk) =>
          and(
            eq(schema.workflowLogs.targetType, chunk.targetType),
            inArray(schema.workflowLogs.targetId, chunk.targetIds),
          ),
        ),
      );
      const rows: WorkflowLog[] = await db
        .select()
        .from(schema.workflowLogs)
        .where(statusCondition ? and(batchCondition, statusCondition) : batchCondition);
      rows.forEach((row) => resultsById.set(row.id, row));
    }

    return [...resultsById.values()];
  }

  /** ユーザーの(先頭の)所属部署サロゲートIDを取得 */
  static async getPrimaryDepartmentId(
    db: AppDb,
    userId: string,
  ): Promise<string | null> {
    const res = await db
      .select({ departmentId: schema.userRoles.departmentSurrogateId })
      .from(schema.userRoles)
      .where(eq(schema.userRoles.userId, userId))
      .limit(1);
    return res[0]?.departmentId || null;
  }

  /** 承認フロー進捗表示用: 対象に紐づく進行中/新しいワークフローログをレイヤー順に取得 */
  static async getWorkflowLogsForFlowProgress(
    db: AppDb,
    targetId: string,
    targetType: string,
    sinceDate: Date,
  ): Promise<WorkflowLog[]> {
    return await db
      .select()
      .from(schema.workflowLogs)
      .where(
        and(
          eq(schema.workflowLogs.targetId, targetId),
          eq(schema.workflowLogs.targetType, targetType),
          or(
            eq(schema.workflowLogs.status, "PENDING"),
            gte(schema.workflowLogs.performedAt, sinceDate),
          ),
        ),
      )
      .orderBy(schema.workflowLogs.layer);
  }

  /** 指定したユーザーID群の氏名一覧を取得 */
  static async getUserNamesByIds(
    db: AppDb,
    userIds: string[],
  ): Promise<string[]> {
    if (userIds.length === 0) return [];
    const users = await db
      .select({ name: schema.users.name })
      .from(schema.users)
      .where(inJsonList(schema.users.id, userIds));
    return users.map((u: { name: string }) => u.name);
  }

  /** ロール名を取得(未登録ならnull) */
  static async getRoleName(db: AppDb, roleId: string): Promise<string | null> {
    const res = await db
      .select({ name: schema.roles.name })
      .from(schema.roles)
      .where(eq(schema.roles.id, roleId))
      .limit(1);
    return res[0]?.name || null;
  }

  // ==========================================
  // PERF-02: 申請履歴を「軽い行で絞り込み → 1ページ分だけ組み立てる」ための取得
  // (問い合わせの回数が申請の件数に比例しないよう、行ごとではなく1回・表ごとにまとめて取得する)
  // ==========================================

  /**
   * 申請履歴の一覧の判定に使う行を、履歴(workflow_logs)と申請(master_approval_requests)を結合した
   * 1回の問い合わせで取得する。
   * - parent: その履歴の申請。requestId があればその申請、無い古い行は対象の最新の申請
   *   (getParentRequestById / getLatestMasterApprovalRequest と同じ結び付け)
   * - pendingParent: 対象の承認待ち(PENDING)の申請(getPendingParentRequest と同じ。部署の判定に使う)
   * - ownTarget: ログインユーザーがその対象に申請したことがあるか(getRequestTargetsByApplicant と同じ判定)
   * 管理者以外は、getMyRelevantWorkflowLogs と同じ条件(自分が処理した / 自分のロールが承認待ち /
   * 自分が申請した対象)で絞り込む。並びは管理者向けの取得と同じ(処理日時の新しい順・id の降順)。
   */
  static async getHistoryRows(
    db: AppDb,
    params: {
      isAdmin: boolean;
      loginUserId: string;
      myRoleIds: string[];
      statusFilter?: string | null;
      // BUG-125: 指定すると、その1行だけを読む(申請履歴の行を開いた時。見られるかの判定は呼び出し側で同じく行う)
      logId?: string;
    },
  ): Promise<
    Array<{
      log: WorkflowLog;
      parent: MasterApprovalRequest | null;
      pendingParent: MasterApprovalRequest | null;
      ownTarget: number | boolean;
    }>
  > {
    const { isAdmin, loginUserId, myRoleIds, statusFilter, logId } = params;
    const wl = schema.workflowLogs;
    const parent = alias(schema.masterApprovalRequests, "history_parent");
    const pendingParent = alias(schema.masterApprovalRequests, "history_pending_parent");

    const ownTarget = sql<number>`exists (select 1 from master_approval_requests own_req
      where own_req.applicant_id = ${loginUserId}
        and own_req.target_id = ${wl.targetId}
        and own_req.target_type = ${wl.targetType})`;

    const statusCondition =
      statusFilter && statusFilter !== "all" ? eq(wl.status, statusFilter) : undefined;
    const relevantCondition = isAdmin
      ? undefined
      : or(
          eq(wl.approverId, loginUserId),
          myRoleIds.length > 0
            ? and(eq(wl.status, "PENDING"), inArray(wl.approverRoleId, myRoleIds))
            : undefined,
          ownTarget,
        );

    return await db
      .select({ log: wl, parent, pendingParent, ownTarget })
      .from(wl)
      .leftJoin(
        parent,
        sql`${parent.id} = coalesce(${wl.requestId}, (select latest_req.id from master_approval_requests latest_req
          where latest_req.target_id = ${wl.targetId} and latest_req.target_type = ${wl.targetType}
          order by latest_req.created_at desc limit 1))`,
      )
      .leftJoin(
        pendingParent,
        sql`${pendingParent.id} = (select pending_req.id from master_approval_requests pending_req
          where pending_req.target_id = ${wl.targetId} and pending_req.target_type = ${wl.targetType}
            and pending_req.status = 'PENDING' limit 1)`,
      )
      .where(and(relevantCondition, statusCondition, logId ? eq(wl.id, logId) : undefined))
      .orderBy(desc(wl.performedAt), desc(wl.id));
  }

  /**
   * PERF-03: 承認待ち(PENDING)の履歴と、その対象の承認待ちの申請を1回の問い合わせで取得する
   * (getPendingLogs + 行ごとの getPendingParentRequest と同じ結び付け。並びも getPendingLogs と同じく指定しない)
   */
  static async getPendingTaskRows(
    db: AppDb,
  ): Promise<Array<{ log: WorkflowLog; pendingParent: MasterApprovalRequest | null }>> {
    const wl = schema.workflowLogs;
    const pendingParent = alias(schema.masterApprovalRequests, "task_pending_parent");
    return await db
      .select({ log: wl, pendingParent })
      .from(wl)
      .leftJoin(
        pendingParent,
        sql`${pendingParent.id} = (select pending_req.id from master_approval_requests pending_req
          where pending_req.target_id = ${wl.targetId} and pending_req.target_type = ${wl.targetType}
            and pending_req.status = 'PENDING' limit 1)`,
      )
      .where(eq(wl.status, "PENDING"));
  }

  /** 承認フローの定義(全件。件数は少ない設定の表) */
  static async getAllApprovalFlows(db: AppDb): Promise<ApprovalFlow[]> {
    return await db.select().from(schema.approvalFlows);
  }

  /** 承認フローの段の定義(全件)を段の順に取得 */
  static async getAllApprovalFlowSteps(db: AppDb): Promise<ApprovalFlowStep[]> {
    return await db
      .select()
      .from(schema.approvalFlowSteps)
      .orderBy(schema.approvalFlowSteps.stepOrder);
  }

  /** ロール名(全件) */
  static async getAllRoleNames(db: AppDb): Promise<Array<{ id: string; name: string | null }>> {
    return await db.select({ id: schema.roles.id, name: schema.roles.name }).from(schema.roles);
  }

  /** 指定したユーザーの user_roles の行(getPrimaryDepartmentId・resolveApprovers の「先頭の行」を求めるのに使う) */
  static async getUserRolesByUserIds(
    db: AppDb,
    userIds: string[],
  ): Promise<Array<{ userId: string; departmentSurrogateId: string | null }>> {
    return await fetchInChunks(userIds, (chunk) =>
      db
        .select({
          userId: schema.userRoles.userId,
          departmentSurrogateId: schema.userRoles.departmentSurrogateId,
        })
        .from(schema.userRoles)
        .where(inArray(schema.userRoles.userId, chunk)),
    );
  }

  /** 指定したユーザーの id と氏名(DB の返す順) */
  static async getUsersByIds(
    db: AppDb,
    userIds: string[],
  ): Promise<Array<{ id: string; name: string }>> {
    return await fetchInChunks(userIds, (chunk) =>
      db
        .select({ id: schema.users.id, name: schema.users.name })
        .from(schema.users)
        .where(inArray(schema.users.id, chunk)),
    );
  }

  /** 有効なユーザーか(resolveApprovers は有効なユーザーだけを承認者にする) */
  static async isUserActive(db: AppDb, userId: string): Promise<boolean> {
    const res = await db
      .select({ isActive: schema.users.isActive })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1);
    return res[0]?.isActive === true;
  }

  /**
   * 指定したロールを持つ有効なユーザーの user_roles の行(resolveApprovers と同じ結合・条件。部署の条件は呼び出し側で見る)
   */
  static async getActiveApproverCandidates(
    db: AppDb,
    roleIds: string[],
  ): Promise<Array<{ userId: string; roleId: string; departmentSurrogateId: string | null }>> {
    return await fetchInChunks(roleIds, (chunk) =>
      db
        .select({
          userId: schema.userRoles.userId,
          roleId: schema.userRoles.roleId,
          departmentSurrogateId: schema.userRoles.departmentSurrogateId,
        })
        .from(schema.userRoles)
        .innerJoin(schema.users, eq(schema.userRoles.userId, schema.users.id))
        .where(and(inArray(schema.userRoles.roleId, chunk), eq(schema.users.isActive, true))),
    );
  }

  /** 指定した対象の履歴(承認の進み具合の表示用。種類・日時の絞り込みは呼び出し側で行う) */
  static async getWorkflowLogsByTargetIds(
    db: AppDb,
    targetIds: string[],
  ): Promise<WorkflowLog[]> {
    return await fetchInChunks(targetIds, (chunk) =>
      db
        .select()
        .from(schema.workflowLogs)
        .where(inArray(schema.workflowLogs.targetId, chunk))
        .orderBy(schema.workflowLogs.layer),
    );
  }

  /** 対象の進行中(PENDING/REMANDED)の親申請リクエストを最新順で取得 */
  static async getActiveMasterApprovalRequest(
    db: AppDb,
    targetId: string,
    targetType: string,
  ): Promise<MasterApprovalRequest | null> {
    const res = await db
      .select()
      .from(schema.masterApprovalRequests)
      .where(
        and(
          eq(schema.masterApprovalRequests.targetId, targetId),
          eq(schema.masterApprovalRequests.targetType, targetType),
          or(
            eq(schema.masterApprovalRequests.status, "PENDING"),
            eq(schema.masterApprovalRequests.status, "REMANDED"),
          ),
        ),
      )
      .orderBy(desc(schema.masterApprovalRequests.createdAt))
      .limit(1);
    return res[0] || null;
  }
}
