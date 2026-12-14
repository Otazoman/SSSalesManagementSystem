/**
 * targetType = "sales_invoices" 用のTargetAdapter実装(quotes.adapter.tsと同じ方針)。
 * REGISTER(初回承認申請)は既にDRAFT行として実在する売上の「ステータス確定」として扱う。
 * 仕訳は承認確定時に自動転記せず、仕訳データ出力画面で「伝票を選んで仕訳を作成」する(V-4)。
 */
import { SalesInvoiceRepository } from "../../routes/sales/invoices/sales-invoice.repository";
import { SalesInvoiceService } from "../../routes/sales/invoices/sales-invoice.service";
import {
  buildSalesInvoiceItemInsertRow,
  SalesInvoiceItemInput,
} from "../../routes/sales/invoices/sales-invoice-item-mapper";
import { WorkflowTasksRepository } from "../../routes/workflow/workflow-tasks/workflow-tasks.repository";
import { NotFoundError } from "../../platform/http/http-error";
import { resolveEmployeeNumberByUserId } from "../../platform/repository/fallback-operator";
import type {
  TargetAdapter,
  ResolveAmountParams,
  ApplyApprovedParams,
  TaskPreviewParams,
  TaskPreviewResult,
  HistoryPreviewParams,
  HistoryPreviewResult,
} from "./registry";
import { recalculateDocumentTotals } from "../../platform/tax/recalculate-document-totals";
import type { SalesInvoicePayload } from "../../routes/sales/invoices/sales-invoice.schema";
import { assertSalesRemainingQuantities } from "../../routes/sales/invoices/sales-invoice-remaining-quantity";
import { getCompanySettings } from "../../platform/kv/company-settings-cache";
import type { RequestScope } from "../../platform/http/request-scope";

// 退避データ(承認申請の内容)の型。旧い退避データには無い項目があるため、header は optional(Partial)にする
type SalesInvoiceUpdateItem = NonNullable<SalesInvoicePayload["items"]>[number];

interface SalesInvoiceUpdateSnapshot {
  header?: Partial<SalesInvoicePayload>;
  items?: SalesInvoiceUpdateItem[];
}

async function resolveAmount({ db, targetId, payload }: ResolveAmountParams): Promise<number> {
  if (payload.totalAmount !== undefined) {
    return Number(payload.totalAmount) || 0;
  }
  const repo = SalesInvoiceRepository.fromDb(db);
  const invoice = await repo.findInvoiceById(targetId);
  if (!invoice) {
    throw new NotFoundError("対象の売上レコードが存在しません");
  }
  return Number(invoice.totalAmount || 0);
}

// BUG-141: 承認確定の瞬間に、残数量を超えていないか確かめる(承認の書き込みより前に読む。自分自身の承認済みの数量は数えない)。
// 読み取りは db(承認の書き込みを記録する db)でも実行される。会社設定は scope.env から読むため、scope が無ければ確かめられず止める
async function assertRemainingOnApproval(
  repo: SalesInvoiceRepository,
  scope: RequestScope | undefined,
  invoiceId: string,
  documentType: string,
  items: ReadonlyArray<{ sourceOrderItemId?: string | null; quantity: unknown }>,
): Promise<void> {
  if (documentType !== "SALE") return;
  const lines = items
    .filter((item) => !!item.sourceOrderItemId)
    .map((item) => ({ sourceOrderItemId: item.sourceOrderItemId, quantity: Number(item.quantity) || 0 }));
  if (lines.length === 0) return;
  if (!scope) {
    throw new Error("売上の承認確定には RequestScope(会社設定)が必要ですが渡されていません");
  }
  const settings = (await getCompanySettings(scope.env.COMPANY_SETTINGS)) ?? {};
  await assertSalesRemainingQuantities(
    repo,
    settings,
    { id: invoiceId, documentType, items: lines },
    { excludeInvoiceIds: [invoiceId], messagePrefix: `売上[${invoiceId}]を承認できません: ` },
  );
}

// 保存されている伝票の明細で確かめる(承認で明細を入れ替えない場合)
async function assertStoredRemainingOnApproval(
  repo: SalesInvoiceRepository,
  scope: RequestScope | undefined,
  invoiceId: string,
): Promise<void> {
  const stored = await repo.findInvoiceById(invoiceId);
  if (!stored) return;
  await assertRemainingOnApproval(repo, scope, invoiceId, stored.documentType, await repo.findInvoiceItems(invoiceId));
}

async function applyApproved({ db, reqParent, userId, now, scope }: ApplyApprovedParams): Promise<void> {
  const repo = SalesInvoiceRepository.fromDb(db);
  const approverEmployeeNumber = await resolveEmployeeNumberByUserId(db, userId);

  if (reqParent.requestType === "DELETE") {
    if (!scope) {
      console.error("売上の削除承認確定にはRequestScope(R2バインディング)が必要ですが渡されていません");
      return;
    }
    const invoiceRepo = new SalesInvoiceRepository(scope.env.DB);
    const service = new SalesInvoiceService(invoiceRepo, scope);
    await service.performInvoiceDeletion(reqParent.targetId);
    return;
  }

  if (reqParent.requestType === "REGISTER") {
    await assertStoredRemainingOnApproval(repo, scope, reqParent.targetId);
    await repo.updateInvoice(reqParent.targetId, {
      status: "APPROVED",
      updatedBy: approverEmployeeNumber,
      updatedAt: now,
    });
    return;
  }

  // UPDATE: 承認済み売上の編集申請。退避スナップショットを正式反映する
  const contextRecord = await WorkflowTasksRepository.getApprovalContext(db, reqParent.id);

  if (!contextRecord || !contextRecord.generalMemo) {
    await assertStoredRemainingOnApproval(repo, scope, reqParent.targetId);
    await repo.updateInvoice(reqParent.targetId, {
      status: "APPROVED",
      updatedBy: approverEmployeeNumber,
      updatedAt: now,
    });
    return;
  }

  // BUG-048: 読み取りに失敗した申請内容は、内容を変えずに承認済みにする(従来どおり)。
  // 反映の書き込みは repo.applyApprovedUpdate の1回の batch で行い、失敗した場合はエラーを返す(明細が消えたまま承認済みにしない)
  let snapshot: SalesInvoiceUpdateSnapshot;
  try {
    snapshot = JSON.parse(contextRecord.generalMemo) as SalesInvoiceUpdateSnapshot;
  } catch (jsonErr) {
    console.error("売上編集申請の退避データを読み取れないため、内容は変えずに承認済みにします:", jsonErr);
    await assertStoredRemainingOnApproval(repo, scope, reqParent.targetId);
    await repo.updateInvoice(reqParent.targetId, {
      status: "APPROVED",
      updatedBy: approverEmployeeNumber,
      updatedAt: now,
    });
    return;
  }
  const header = snapshot.header || {};

  // BUG-141: 反映後の伝票の残数量を、申請内容の伝票種別・明細(明細を含まない古い申請は保存済みの明細)で確かめる
  if (Array.isArray(snapshot.items)) {
    await assertRemainingOnApproval(repo, scope, reqParent.targetId, header.documentType ?? "SALE", snapshot.items);
  } else {
    const stored = await repo.findInvoiceById(reqParent.targetId);
    if (stored) {
      await assertRemainingOnApproval(
        repo,
        scope,
        reqParent.targetId,
        header.documentType ?? "SALE",
        await repo.findInvoiceItems(reqParent.targetId),
      );
    }
  }

  // BUG-042: 反映する合計・消費税は、申請内容の明細から計算し直す(会社設定の端数処理)。RequestScope が無い場合は申請時の値
  const totals = scope
    ? await recalculateDocumentTotals(
        scope.env.COMPANY_SETTINGS,
        { items: snapshot.items, totalAmount: header.totalAmount, taxAmount: header.taxAmount },
        await repo.findTaxCategoryRates(),
      )
    : header;
  const headerData = {
    title: header.title ?? null,
    partnerId: header.partnerId ?? undefined,
    salesOrderId: header.salesOrderId ?? null,
    invoiceDate: header.invoiceDate ? new Date(header.invoiceDate) : undefined,
    status: "APPROVED",
    documentType: header.documentType ?? "SALE",
    originalInvoiceId: header.originalInvoiceId ?? null,
    totalAmount: totals.totalAmount || 0,
    taxAmount: totals.taxAmount || 0,
    memo: header.memo ?? null,
    companyName: header.companyName ?? null,
    companyDepartment: header.companyDepartment ?? null,
    salesPersonEmployeeNumber: header.salesPersonEmployeeNumber ?? null,
    inputPersonEmployeeNumber: header.inputPersonEmployeeNumber ?? null,
    companyAddress: header.companyAddress ?? null,
    companyTel: header.companyTel ?? null,
    companyFax: header.companyFax ?? null,
    paymentTerms: header.paymentTerms ?? null,
    // BUG-074: 変更申請でプロジェクトを変えられるようにする(projectId を含まない以前の申請では変えない)
    ...(header.projectId !== undefined ? { projectId: header.projectId || null } : {}),
    updatedBy: approverEmployeeNumber,
    updatedAt: now,
  };

  const itemRows = Array.isArray(snapshot.items)
    ? snapshot.items.map((item, index) => buildSalesInvoiceItemInsertRow(item as SalesInvoiceItemInput, reqParent.targetId, index))
    : null;

  await repo.applyApprovedUpdate(reqParent.targetId, headerData, itemRows, {
    id: crypto.randomUUID(),
    salesInvoiceId: reqParent.targetId,
    version: 1,
    action: "UPDATE",
    snapshotData: contextRecord.generalMemo,
    changedById: approverEmployeeNumber,
    changedAt: now,
    comment: "承認により内容を反映しました",
  });
}

// 差戻し・取消確定時: REGISTER(初回の承認申請中)はDRAFTへ戻す。UPDATE(承認済み売上の変更申請)は、申請中も
// 対象はAPPROVEDのまま(handleRequestUpdateはスナップショットを退避するのみで対象を書き換えない)なので
// APPROVEDへ戻す。DELETE(削除申請)の差戻しは、削除申請時にPENDING_DELETIONへ変更した状態をAPPROVEDへ戻す。
async function applyRemanded({ db, reqParent, now }: ApplyApprovedParams): Promise<void> {
  const repo = SalesInvoiceRepository.fromDb(db);
  const revertStatus = reqParent.requestType === "REGISTER" ? "DRAFT" : "APPROVED";

  await repo.updateInvoice(reqParent.targetId, {
    status: revertStatus,
    updatedAt: now,
  });
}

async function buildPreviewFromLive(
  repo: SalesInvoiceRepository,
  targetId: string,
): Promise<{ targetName: string; data: unknown } | null> {
  const invoice = await repo.findInvoiceById(targetId);
  if (!invoice) return null;
  const items = await repo.findInvoiceItems(targetId);
  return {
    targetName: invoice.title || invoice.id,
    data: { header: invoice, items },
  };
}

async function getTaskPreview({ db, requestId, targetId }: TaskPreviewParams): Promise<TaskPreviewResult> {
  const repo = SalesInvoiceRepository.fromDb(db);
  const savedContext = await WorkflowTasksRepository.getApprovalContext(db, requestId);

  if (savedContext && savedContext.generalMemo) {
    try {
      const snapshot = JSON.parse(savedContext.generalMemo);
      const header = snapshot.header || snapshot;
      return { targetName: header.title || targetId, previewData: snapshot };
    } catch (_) {
      // フォールスルーして現在のDB内容を使う
    }
  }

  const live = await buildPreviewFromLive(repo, targetId);
  if (live) return { targetName: live.targetName, previewData: live.data };
  return { targetName: "不明な売上", previewData: null };
}

async function getHistoryPreview({
  db,
  requestId,
  targetId,
  requestType,
}: HistoryPreviewParams): Promise<HistoryPreviewResult> {
  const repo = SalesInvoiceRepository.fromDb(db);
  const savedContext = await WorkflowTasksRepository.getApprovalContext(db, requestId);

  let targetName = "不明な売上";
  let snapshotNew: unknown = null;
  let snapshotOld: unknown = null;

  if (savedContext && savedContext.generalMemo) {
    try {
      const snapshot = JSON.parse(savedContext.generalMemo);
      snapshotNew = snapshot;
      const header = snapshot.header || snapshot;
      targetName = header.title || targetId;
    } catch (_) {
      targetName = "データパースエラー";
    }
  }

  if (requestType === "UPDATE" || requestType === "DELETE") {
    const live = await buildPreviewFromLive(repo, targetId);
    if (live) {
      snapshotOld = live.data;
      if (targetName === "不明な売上") targetName = live.targetName;
    }
  } else if (!snapshotNew) {
    const live = await buildPreviewFromLive(repo, targetId);
    if (live) {
      snapshotNew = live.data;
      targetName = live.targetName;
    }
  }

  return { targetName, snapshotNew, snapshotOld };
}

export const salesInvoicesAdapter: TargetAdapter = {
  resolveAmount,
  applyApproved,
  applyRemanded,
  getTaskPreview,
  getHistoryPreview,
};
