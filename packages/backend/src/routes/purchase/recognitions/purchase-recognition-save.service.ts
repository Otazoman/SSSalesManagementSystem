import { assertPurchaseOrdersAdvanceSettled } from "../../../platform/documents/advance-settlement";
import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { assertPurchaseOrderPartnerMatches } from "./purchase-recognition-source-partner";
import { PurchaseRecognitionPayload } from "./purchase-recognition.schema";
import { RESOURCE_KEY } from "./purchase-recognition-constants";
import { buildPurchaseRecognitionItemInsertRow, PurchaseRecognitionItemInput } from "./purchase-recognition-item-mapper";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { syncAttachments } from "../../../platform/r2/sync-attachments";
import { deleteOrphanedR2Attachments } from "../../../platform/r2/delete-orphaned-attachments";
import { generateAttachmentKey } from "../../../platform/r2/generate-attachment-key";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { isPurchaseRecognitionWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { recalculateDocumentTotals } from "../../../platform/tax/recalculate-document-totals";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { assertPartnerNotSuspended } from "../../../platform/partners/suspended-partner";
import { PurchaseRecognitionSaveValidationService } from "./purchase-recognition-save-validation.service";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 仕入の登録・更新(伝票・明細・添付・検収の紐づけを1回の batch で保存)
export class PurchaseRecognitionSaveService {
  private repo: PurchaseRecognitionRepository;
  private scope: RequestScope;
  private validation: PurchaseRecognitionSaveValidationService;

  constructor(repo: PurchaseRecognitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
    this.validation = new PurchaseRecognitionSaveValidationService(repo, scope);
  }

  // BUG-147: 仕入の行が参照する発注(明細の sourceOrderItemId から発注番号を引く)。前払の発注の支払確認に使う
  private async purchaseOrderIdsOfItems(items: PurchaseRecognitionItemInput[]): Promise<string[]> {
    const orderItems = await this.repo.findOrderItemsByIds(
      items.map((item) => item.sourceOrderItemId).filter((id): id is string => !!id),
    );
    return orderItems.map((orderItem) => orderItem.orderId).filter((id): id is string => !!id);
  }

  async createRecognition(formData: FormData, body: PurchaseRecognitionPayload) {
    this.validation.assertPartnerRequired(body);
    await assertPartnerNotSuspended(this.scope.env.DB, body.partnerId || body.supplierId || null);
    // BUG-042: 保存する合計・消費税は、明細から計算し直す(会社設定の端数処理。画面の計算は表示用)
    body = await recalculateDocumentTotals(this.scope.env.COMPANY_SETTINGS, body, await this.repo.findTaxCategoryRates());
    const documentType = this.validation.validateDocumentType(body);
    const items = (body.items || []) as PurchaseRecognitionItemInput[];
    // REQ-030 手順7・BUG-147: 前払の発注で支払が済んでいない間は仕入を作れない(返品・値引・赤伝は作れる)。明細が参照する発注も確かめる
    if (documentType === "PURCHASE") {
      await assertPurchaseOrdersAdvanceSettled(this.scope.env.DB, [body.orderId, ...(await this.purchaseOrderIdsOfItems(items))], "仕入を登録");
    }
    await this.validation.validateRemainingQuantities(documentType, items);
    await assertPurchaseOrderPartnerMatches(
      this.repo,
      body.partnerId || body.supplierId || null,
      body.orderId,
      items.map((item) => item.sourceOrderItemId),
    );

    const opId = await this.scope.operatorId();
    let recognitionId = body.id;

    if (!recognitionId) {
      recognitionId = await resolveConfiguredDocumentId(
        this.scope.env,
        "purchase_recognition",
        (id) => this.repo.existsRecognition(id),
        null,
      );
    } else if (await this.repo.existsRecognition(recognitionId)) {
      throw new BadRequestError(`仕入番号[${recognitionId}]は既に使用されています`);
    }

    const targetPartnerId = body.partnerId || body.supplierId || "";
    const targetDepartment = body.companyDepartment || body.company_department || null;
    const targetPurchasePersonEmployeeNumber = body.purchasePersonEmployeeNumber || null;
    const targetInputPersonEmployeeNumber = body.inputPersonEmployeeNumber || opId;
    const receiptLinkIds = await this.validation.resolveReceiptLinkIds(
      documentType,
      targetPartnerId,
      body.receiptIds,
    );

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.insertRecognition({
      id: recognitionId,
      title: body.title || null,
      partnerId: targetPartnerId,
      orderId: body.orderId || null,
      recognitionDate: new Date(body.recognitionDate),
      status: "DRAFT",
      documentType,
      originalRecognitionId: body.originalRecognitionId || null,
      totalAmount: body.totalAmount || 0,
      taxAmount: body.taxAmount || 0,
      memo: body.memo || null,
      purchasePersonEmployeeNumber: targetPurchasePersonEmployeeNumber,
      inputPersonEmployeeNumber: targetInputPersonEmployeeNumber,
      companyName: body.companyName || null,
      companyDepartment: targetDepartment || null,
      companyAddress: body.companyAddress || null,
      companyTel: body.companyTel || null,
      companyFax: body.companyFax || null,
      paymentTerms: body.paymentTerms || null,
      projectId: body.projectId || null,
      paymentStatus: "UNPAID",
      createdBy: opId,
      updatedBy: opId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    for (const [index, item] of items.entries()) {
      await tx.repo.insertRecognitionItem(
        buildPurchaseRecognitionItemInsertRow(item, recognitionId, index),
      );
    }

    if (receiptLinkIds !== undefined) {
      await tx.repo.replaceReceiptLinks(recognitionId, receiptLinkIds);
    }

    if (body.attachments && Array.isArray(body.attachments)) {
      for (const att of body.attachments) {
        let r2Path = null;
        let extUrl = null;

        if (att.storageType === "R2") {
          const fileObj = formData.get(`files[${att.fileName}]`) as File;
          if (fileObj) {
            r2Path = generateAttachmentKey(`purchase-recognitions/${recognitionId}`, fileObj.name);
            await this.scope.env.PURCHASE_RECOGNITIONS_BUCKET.put(r2Path, fileObj.stream(), {
              httpMetadata: { contentType: fileObj.type },
            });
          }
        } else {
          extUrl = att.externalUrl || null;
        }

        await tx.repo.insertRecognitionAttachment({
          id: crypto.randomUUID(),
          purchaseRecognitionId: recognitionId,
          fileName: att.fileName,
          storageType: att.storageType,
          attachmentR2Path: r2Path,
          externalUrl: extUrl,
          fileType: att.fileType || "OTHER",
          uploadedById: opId,
          uploadedAt: new Date(),
        });
      }
    }
    await tx.commit();

    this.scope.recordAudit(
      "CREATE_PURCHASE_RECOGNITION", RESOURCE_KEY, recognitionId, null, {
      id: recognitionId,
      partnerId: targetPartnerId,
      totalAmount: body.totalAmount,
      documentType,
    },
    );

    return { success: true, message: "仕入情報を新規保存しました", id: recognitionId };
  }

  async updateRecognition(
    id: string,
    formData: FormData,
    body: PurchaseRecognitionPayload,
  ) {
    this.validation.assertPartnerRequired(body);
    // BUG-042: 保存する合計・消費税は、明細から計算し直す(会社設定の端数処理。画面の計算は表示用)
    body = await recalculateDocumentTotals(this.scope.env.COMPANY_SETTINGS, body, await this.repo.findTaxCategoryRates());
    const oldSnapshot = await this.repo.findRecognitionById(id);
    if (!oldSnapshot) throw new NotFoundError("対象の仕入が見つかりません");

    const wfEnabled = await isPurchaseRecognitionWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
    if (wfEnabled) {
      if (
        oldSnapshot.status === "PENDING_APPROVAL" ||
        oldSnapshot.status === "PENDING_DELETION"
      ) {
        throw new BadRequestError("承認処理中の仕入は編集できません");
      }
      if (oldSnapshot.status === "APPROVED") {
        throw new BadRequestError(
          "承認済みの仕入を編集するには変更申請(/api/approvals/request-update)が必要です",
        );
      }
    }

    const documentType = this.validation.validateDocumentType(body);
    const items = (body.items || []) as PurchaseRecognitionItemInput[];
    // REQ-030 手順7・BUG-147: 前払の発注で支払が済んでいない間は仕入を作れない(返品・値引・赤伝は作れる)。明細が参照する発注も確かめる
    if (documentType === "PURCHASE") {
      await assertPurchaseOrdersAdvanceSettled(this.scope.env.DB, [body.orderId, ...(await this.purchaseOrderIdsOfItems(items))], "仕入を登録");
    }
    await this.validation.validateRemainingQuantities(documentType, items, id);
    await assertPurchaseOrderPartnerMatches(
      this.repo,
      body.partnerId || body.supplierId || null,
      body.orderId,
      items.map((item) => item.sourceOrderItemId),
    );

    // 承認機能が有効な時は body.status を無視し、既存のステータスを保つ(PUTでAPPROVEDを指定して承認を飛ばさせないため)
    const resolvedStatus = wfEnabled
      ? oldSnapshot.status || "DRAFT"
      : body.status || oldSnapshot.status || "DRAFT";

    const opId = await this.scope.operatorId();
    const targetPartnerId = body.partnerId || body.supplierId || "";
    const targetDepartment = body.companyDepartment || body.company_department || null;
    const targetPurchasePersonEmployeeNumber = body.purchasePersonEmployeeNumber || null;
    const targetInputPersonEmployeeNumber =
      body.inputPersonEmployeeNumber || oldSnapshot.inputPersonEmployeeNumber || opId;
    const receiptLinkIds = await this.validation.resolveReceiptLinkIds(
      documentType,
      targetPartnerId,
      body.receiptIds,
    );

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.updateRecognition(id, {
      title: body.title || null,
      partnerId: targetPartnerId,
      orderId: body.orderId || null,
      recognitionDate: new Date(body.recognitionDate),
      status: resolvedStatus,
      documentType,
      originalRecognitionId: body.originalRecognitionId || null,
      totalAmount: body.totalAmount || 0,
      taxAmount: body.taxAmount || 0,
      memo: body.memo || null,
      purchasePersonEmployeeNumber: targetPurchasePersonEmployeeNumber,
      inputPersonEmployeeNumber: targetInputPersonEmployeeNumber,
      companyName: body.companyName || null,
      companyDepartment: targetDepartment,
      companyAddress: body.companyAddress || null,
      companyTel: body.companyTel || null,
      companyFax: body.companyFax || null,
      paymentTerms: body.paymentTerms || null,
      projectId: body.projectId ?? oldSnapshot.projectId ?? null,
      updatedBy: opId,
      updatedAt: new Date(),
    });

    await tx.repo.deleteRecognitionItems(id);
    for (const [index, item] of items.entries()) {
      await tx.repo.insertRecognitionItem(
        buildPurchaseRecognitionItemInsertRow(item, id, index),
      );
    }

    if (receiptLinkIds !== undefined) {
      await tx.repo.replaceReceiptLinks(id, receiptLinkIds);
    }

    const existingAttachments = await this.repo.findRecognitionAttachments(id);

    // 2026-10-18(BUG-068): 添付は全件削除して入れ直さず、既存の行(ID・種類・登録者)を保ったまま保存内容に合わせる
    // (保存のたびに添付IDが変わり、取引先へ送ったダウンロードリンクが無効になっていた)
    let keptR2Paths: Array<string | null> = [];
    if (body.attachments && Array.isArray(body.attachments)) {
      ({ keptR2Paths } = await syncAttachments({
        existing: existingAttachments,
        incoming: body.attachments,
        formData,
        bucket: this.scope.env.PURCHASE_RECOGNITIONS_BUCKET,
        keyPrefix: `purchase-recognitions/${id}`,
        operatorId: opId,
        hasFileType: true,
        update: (attachmentId, data) => tx.repo.updateRecognitionAttachment(attachmentId, data),
        insert: (data) => tx.repo.insertRecognitionAttachment({ ...data, purchaseRecognitionId: id }),
        deleteByIds: (attachmentIds) => tx.repo.deleteRecognitionAttachmentsByIds(attachmentIds),
      }));
    }
    await tx.repo.insertHistoryLog({
      id: crypto.randomUUID(),
      purchaseRecognitionId: id,
      version: 1,
      action: "UPDATE",
      snapshotData: JSON.stringify({
        header: {
          ...oldSnapshot,
          recognitionDate: oldSnapshot.recognitionDate
            ? new Date(oldSnapshot.recognitionDate).toISOString()
            : null,
        },
        items: body.items,
      }),
      changedById: opId,
      changedAt: new Date(),
      comment: body.historyComment || "画面編集による更新",
    });
    await tx.commit();

    if (body.attachments && Array.isArray(body.attachments)) {
      await deleteOrphanedR2Attachments(
        this.scope.env.PURCHASE_RECOGNITIONS_BUCKET,
        existingAttachments,
        keptR2Paths,
        this.scope.env.QUATES_BUCKET,
      );
    }

    this.scope.recordAudit(
      "UPDATE_PURCHASE_RECOGNITION", RESOURCE_KEY, id, oldSnapshot, {
      id,
      partnerId: targetPartnerId,
      totalAmount: body.totalAmount,
    },
    );

    return { success: true, message: "仕入情報を更新しました" };
  }
}
