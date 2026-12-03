import { PurchaseRequisitionRepository } from "./purchase-requisition.repository";
import { PurchaseRequisitionPayload } from "./purchase-requisition.schema";
import { RESOURCE_KEY } from "./purchase-requisition-constants";
import { buildPurchaseRequisitionItemInsertRow, PurchaseRequisitionItemInput } from "./purchase-requisition-item-mapper";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { syncAttachments } from "../../../platform/r2/sync-attachments";
import { deleteOrphanedR2Attachments } from "../../../platform/r2/delete-orphaned-attachments";
import { generateAttachmentKey } from "../../../platform/r2/generate-attachment-key";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { getDocumentNumberFormatConfig } from "../../../platform/id/resolve-document-id";
import { generateFormattedCode } from "../../../platform/id/generate-short-code";
import { isPurchaseRequisitionWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { computeDocumentTotals } from "report-renderer/compute-quote-amount-breakdown";
import { DEFAULT_TAX_ROUNDING_MODE, type TaxRoundingMode } from "report-renderer/compute-tax-amounts";
import { getTaxRoundingMode } from "../../../platform/tax/get-tax-rounding-mode";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { assertPartnerNotSuspended } from "../../../platform/partners/suspended-partner";
import { resolveDirectShipment } from "../../../platform/purchase/direct-shipment";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// Phase3フォローアップ: 見積との項目整合。quote-pdf.service.ts/resolve-quote-placeholders.tsと
// 同じcomputeQuoteAmountBreakdown()を使い、明細のtaxCategoryCode別に消費税を算出する
// (未指定は10%扱い、quotes側のcalcTaxBreakdownと同じ分類方式)。明細が無い場合のみ、
// フロントエンドから送られたtotalAmount/taxAmountをそのまま信頼する(quotesと同じ方針)
async function calcAmounts(
  repo: PurchaseRequisitionRepository,
  items: PurchaseRequisitionPayload["items"],
  fallbackTotal?: number | null,
  fallbackTax?: number | null,
  roundingMode: TaxRoundingMode = DEFAULT_TAX_ROUNDING_MODE,
): Promise<{ totalAmount: number; taxAmount: number }> {
  if (!items || items.length === 0) {
    return { totalAmount: fallbackTotal || 0, taxAmount: fallbackTax || 0 };
  }
  const taxCategoryRates = await repo.findTaxCategoryRates();
  const breakdownItems = items.map((item) => ({
    amount: Number(item.quantity) * Number(item.estimatedUnitPrice),
    taxCategoryCode: item.taxCategoryCode || null,
  }));
  return computeDocumentTotals(breakdownItems, taxCategoryRates, roundingMode);
}

// 役割: 購買申請の登録・更新(金額の計算・添付・明細を1回の batch で保存)
export class PurchaseRequisitionSaveService {
  private repo: PurchaseRequisitionRepository;
  private scope: RequestScope;

  constructor(repo: PurchaseRequisitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async createRequisition(c: AppContext, formData: FormData, body: PurchaseRequisitionPayload) {
    await assertPartnerNotSuspended(c.env.DB, body.partnerId);
    const opId = await this.repo.getFallbackOperatorId(c);
    let requisitionId = body.id;

    if (!requisitionId) {
      const config = await getDocumentNumberFormatConfig(c, "purchase_requisition");
      requisitionId = generateFormattedCode(config);
    }

    if (await this.repo.existsRequisition(requisitionId)) {
      throw new BadRequestError("同一IDの購買申請が既に存在します");
    }

    const { totalAmount, taxAmount } = await calcAmounts(
      this.repo,
      body.items,
      body.totalAmount,
      body.taxAmount,
      await getTaxRoundingMode(c.env.COMPANY_SETTINGS),
    );
    // 見積のsalesPersonEmployeeNumber/inputPersonEmployeeNumberと同じ「明示指定優先、
    // 未指定はログイン操作者」パターン。申請者(applicantId)は既存列だが、これまでopId固定だった
    const applicantId = body.applicantId || opId;
    const inputPersonEmployeeNumber = body.inputPersonEmployeeNumber || opId;

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.insertRequisition({
      id: requisitionId,
      title: body.title,
      departmentSurrogateId: body.departmentSurrogateId,
      applicantId,
      inputPersonEmployeeNumber,
      requestType: body.requestType || "ONE_TIME",
      status: "DRAFT",
      partnerId: body.partnerId || null,
      partnerName: body.partnerName || null,
      partnerInputType: body.partnerInputType || "MASTER",
      projectId: body.projectId || null,
      ...(await resolveDirectShipment(c.env.DB, body)),
      totalAmount,
      taxAmount,
      memo: body.memo || null,
      createdBy: opId,
      updatedBy: opId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    if (body.items && Array.isArray(body.items)) {
      for (const [index, item] of body.items.entries()) {
        await tx.repo.insertRequisitionItem(
          buildPurchaseRequisitionItemInsertRow(item, requisitionId, index),
        );
      }
    }

    if (body.attachments && Array.isArray(body.attachments)) {
      for (const att of body.attachments) {
        let r2Path: string | null = null;
        let extUrl: string | null = null;

        if (att.storageType === "R2") {
          const fileObj = formData.get(`files[${att.fileName}]`) as File;
          if (!fileObj) continue;

          r2Path = generateAttachmentKey(
            `purchase-requisitions/${requisitionId}`,
            fileObj.name,
          );
          await c.env.PURCHASE_REQUISITIONS_BUCKET.put(r2Path, fileObj.stream(), {
            httpMetadata: { contentType: fileObj.type },
          });
        } else {
          extUrl = att.externalUrl || null;
        }

        await tx.repo.insertRequisitionAttachment({
          id: crypto.randomUUID(),
          requestId: requisitionId,
          purchaseRequestItemId: null,
          fileName: att.fileName,
          storageType: att.storageType || "R2",
          attachmentR2Path: r2Path,
          externalUrl: extUrl,
          uploadedById: opId,
          uploadedAt: new Date(),
        });
      }
    }
    await tx.commit();

    c.executionCtx.waitUntil(
      logAuditEvent(c, "CREATE_PURCHASE_REQUISITION", RESOURCE_KEY, requisitionId, null, {
        id: requisitionId,
        title: body.title,
        totalAmount,
      }),
    );

    return {
      success: true,
      message: "購買申請を新規保存しました",
      id: requisitionId,
    };
  }

  async updateRequisition(
    c: AppContext,
    id: string,
    formData: FormData,
    body: PurchaseRequisitionPayload,
  ) {
    const opId = await this.repo.getFallbackOperatorId(c);
    const oldSnapshot = await this.repo.findRequisitionById(id);
    if (!oldSnapshot) throw new NotFoundError("対象の購買申請が見つかりません");

    const wfEnabled = await isPurchaseRequisitionWorkflowGloballyEnabled(
      c.env.COMPANY_SETTINGS,
    );
    if (wfEnabled) {
      if (
        oldSnapshot.status === "PENDING_APPROVAL" ||
        oldSnapshot.status === "PENDING_DELETION"
      ) {
        throw new BadRequestError("承認処理中の購買申請は編集できません");
      }
      if (oldSnapshot.status === "APPROVED") {
        throw new BadRequestError(
          "承認済みの購買申請を編集するには変更申請(/api/approvals/request-update)が必要です",
        );
      }
    }

    const { totalAmount, taxAmount } = await calcAmounts(
      this.repo,
      body.items,
      body.totalAmount,
      body.taxAmount,
      await getTaxRoundingMode(c.env.COMPANY_SETTINGS),
    );

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.updateRequisition(id, {
      title: body.title,
      departmentSurrogateId: body.departmentSurrogateId,
      requestType: body.requestType || oldSnapshot.requestType,
      status: oldSnapshot.status,
      partnerId: body.partnerId || null,
      partnerName: body.partnerName || null,
      partnerInputType: body.partnerInputType || "MASTER",
      projectId: body.projectId || null,
      ...(await resolveDirectShipment(c.env.DB, body)),
      applicantId: body.applicantId || oldSnapshot.applicantId,
      inputPersonEmployeeNumber:
        body.inputPersonEmployeeNumber || oldSnapshot.inputPersonEmployeeNumber || opId,
      totalAmount,
      taxAmount,
      memo: body.memo || null,
      updatedBy: opId,
      updatedAt: new Date(),
    });

    // 2026-10-18(BUG-069): 明細IDを保ったまま、保存内容に合わせて明細を更新・追加・削除する(以前は全件削除して
    // 入れ直していたため、発注から参照されている購買申請を保存するとFK制約違反になっていた)。参照されている明細を
    // 削除しようとした場合は400で、commit() しないので何も書き込まれない
    const syncedRows = await this.repo.buildSyncedItemRows(
      id,
      Array.isArray(body.items) ? (body.items as Array<PurchaseRequisitionItemInput & { id?: string | null }>) : [],
    );
    for (const write of await tx.repo.buildItemSyncWrites(id, syncedRows)) {
      await write;
    }

    const existingAttachments = await this.repo.findRequisitionAttachments(id);

    // 2026-10-18(BUG-068): 添付は全件削除して入れ直さず、既存の行(ID・種類・登録者)を保ったまま保存内容に合わせる
    // (保存のたびに添付IDが変わり、取引先へ送ったダウンロードリンクが無効になっていた)
    let keptR2Paths: Array<string | null> = [];
    if (body.attachments && Array.isArray(body.attachments)) {
      ({ keptR2Paths } = await syncAttachments({
        existing: existingAttachments,
        incoming: body.attachments,
        formData,
        bucket: c.env.PURCHASE_REQUISITIONS_BUCKET,
        keyPrefix: `purchase-requisitions/${id}`,
        operatorId: opId,
        hasFileType: false,
        update: (attachmentId, data) => tx.repo.updateRequisitionAttachment(attachmentId, data),
        insert: (data) => tx.repo.insertRequisitionAttachment({ ...data, requestId: id, purchaseRequestItemId: null }),
        deleteByIds: (attachmentIds) => tx.repo.deleteRequisitionAttachmentsByIds(attachmentIds),
      }));
    }
    await tx.commit();

    if (body.attachments && Array.isArray(body.attachments)) {
      await deleteOrphanedR2Attachments(
        c.env.PURCHASE_REQUISITIONS_BUCKET,
        existingAttachments,
        keptR2Paths,
      );
    }

    c.executionCtx.waitUntil(
      logAuditEvent(c, "UPDATE_PURCHASE_REQUISITION", RESOURCE_KEY, id, oldSnapshot, {
        id,
        title: body.title,
        totalAmount,
      }),
    );

    return { success: true, message: "購買申請を更新しました" };
  }
}
