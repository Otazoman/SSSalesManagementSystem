// 承認機能が有効な間の CSV 取込の共通処理(TSK-023 段階1)。
// 承認機能が有効なとき、CSV 取込は伝票を「下書き(DRAFT)」、マスタを「仮登録(temporary)」で書く。
// 既存の行を上書きするのは、下書き・仮登録のままで承認申請中(PENDING)の申請が無い行だけ。
// それ以外の行は行ごとの誤りにし、1件も書き込まない(全件か無しか)。

import { and, eq, inArray, ne, or } from "drizzle-orm";
import * as schema from "../../db/schema";
import type { AppDb } from "../db/create-db";
import { fetchInChunks } from "../repository/chunked-fetch";

/** 承認申請の状態のうち、申請中(承認されるまで反映されない)を表す値 */
const PENDING_APPROVAL_REQUEST_STATUS = "PENDING";
/** 承認申請の状態のうち、承認済み(一度でも承認された)を表す値 */
const APPROVED_APPROVAL_REQUEST_STATUS = "APPROVED";
/** 登録(新規)の申請の種別。これ以外(変更・停止・削除)は、対象が一度は有効化されたことを表す */
const REGISTER_APPROVAL_REQUEST_TYPE = "REGISTER";

const DEFAULT_STATUS_LABELS: Record<string, string> = {
  DRAFT: "下書き",
  APPROVED: "承認済み",
  PENDING_APPROVAL: "承認申請中",
  PENDING_DELETION: "削除申請中",
  LOST: "失注",
  ISSUED: "発行済み",
  active: "有効",
  temporary: "仮登録",
  suspended: "停止",
};

function defaultStatusLabel(status: string | null): string {
  if (status === null) return "不明";
  return DEFAULT_STATUS_LABELS[status] ?? status;
}

/**
 * 既存の行を CSV で上書きできるかを確かめ、できない行の誤り(行番号付き)を返す。
 * - 既存の行で、ステータスが overwritableStatuses に無い → ステータスの誤り
 * - 既存の行で、承認申請中(pendingKeys に含まれる) → 申請中の誤り
 * - 既存の行で、承認の履歴あり(approvedHistoryKeys に含まれる) → 承認履歴の誤り
 * - 既存の行が無い行 → 誤りなし(新規として取り込む)
 * 戻り値は行の順番どおり。
 */
export function collectCsvOverwriteErrors(params: {
  rows: readonly { rowNo: number; key: string }[];
  existingStatusByKey: ReadonlyMap<string, string | null>;
  overwritableStatuses: readonly string[];
  pendingKeys?: ReadonlySet<string>;
  approvedHistoryKeys?: ReadonlySet<string>;
  label: string;
  statusLabel?: (status: string | null) => string;
}): string[] {
  const { rows, existingStatusByKey, overwritableStatuses, pendingKeys, approvedHistoryKeys, label } = params;
  const statusLabel = params.statusLabel ?? defaultStatusLabel;
  const errors: string[] = [];
  for (const { rowNo, key } of rows) {
    if (!existingStatusByKey.has(key)) continue;
    const status = existingStatusByKey.get(key) ?? null;
    if (status === null || !overwritableStatuses.includes(status)) {
      errors.push(
        `${rowNo}行目: ${label}「${key}」は${statusLabel(status)}のため、承認機能が有効な間は CSV で上書きできません`,
      );
    } else if (pendingKeys?.has(key)) {
      errors.push(`${rowNo}行目: ${label}「${key}」は承認申請中のため、CSV で上書きできません`);
    } else if (approvedHistoryKeys?.has(key)) {
      errors.push(
        `${rowNo}行目: ${label}「${key}」は承認されたこと(または変更・停止の申請)があるため、CSV で上書きできません`,
      );
    }
  }
  return errors;
}

/** 承認機能が有効な間の CSV 取込の完了メッセージ */
export function csvApprovalImportMessage(count: number, kind: "draft" | "temporary" | "pending"): string {
  switch (kind) {
    case "draft":
      return `承認機能が有効なため、${count}件を下書きで取り込みました。画面から承認を申請してください。`;
    case "temporary":
      return `承認機能が有効なため、${count}件を仮登録で取り込みました。画面から承認を申請してください。`;
    case "pending":
      return `承認機能が有効なため、${count}件を承認申請中で取り込みました。承認されると反映されます。`;
  }
}

/**
 * 指定した対象種別・対象IDのうち、承認申請が申請中(PENDING)のものの対象IDを返す。
 * D1 のバインド変数の上限を超えないよう、IN 句は fetchInChunks で分割して問い合わせる。
 */
export async function findPendingApprovalTargetIds(
  db: AppDb,
  targetType: string,
  targetIds: readonly string[],
): Promise<Set<string>> {
  if (targetIds.length === 0) return new Set();
  const rows = await fetchInChunks(
    [...targetIds],
    (chunk) =>
      db
        .select({ targetId: schema.masterApprovalRequests.targetId })
        .from(schema.masterApprovalRequests)
        .where(
          and(
            eq(schema.masterApprovalRequests.targetType, targetType),
            eq(schema.masterApprovalRequests.status, PENDING_APPROVAL_REQUEST_STATUS),
            inArray(schema.masterApprovalRequests.targetId, chunk),
          ),
        ),
  );
  return new Set(rows.map((r) => r.targetId));
}

/**
 * 指定した対象種別・対象IDのうち、承認の履歴があるものの対象IDを返す。
 * 承認の履歴 = 承認済み(APPROVED)の申請がある、または登録(REGISTER)以外の申請(変更・停止・削除)が
 * どの状態であっても有る。編集で有効なマスタを申請すると仮登録に戻るため、仮登録の状態だけでは
 * 一度も承認されていないとは言えないので、この履歴で判定する。
 * D1 のバインド変数の上限を超えないよう、IN 句は fetchInChunks で分割して問い合わせる。
 */
export async function findApprovalHistoryBlockedTargetIds(
  db: AppDb,
  targetType: string,
  targetIds: readonly string[],
): Promise<Set<string>> {
  if (targetIds.length === 0) return new Set();
  const rows = await fetchInChunks(
    [...targetIds],
    (chunk) =>
      db
        .select({ targetId: schema.masterApprovalRequests.targetId })
        .from(schema.masterApprovalRequests)
        .where(
          and(
            eq(schema.masterApprovalRequests.targetType, targetType),
            or(
              eq(schema.masterApprovalRequests.status, APPROVED_APPROVAL_REQUEST_STATUS),
              ne(schema.masterApprovalRequests.requestType, REGISTER_APPROVAL_REQUEST_TYPE),
            ),
            inArray(schema.masterApprovalRequests.targetId, chunk),
          ),
        ),
  );
  return new Set(rows.map((r) => r.targetId));
}
