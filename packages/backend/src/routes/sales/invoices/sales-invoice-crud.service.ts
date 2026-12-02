import { assertSalesOrderAdvanceSettled } from "../../../platform/documents/advance-settlement";
import { SalesInvoiceRepository } from "./sales-invoice.repository";
import { SalesInvoicePayload } from "./sales-invoice.schema";
import { RESOURCE_KEY } from "./sales-invoice-constants";
import { assertSalesOrderPartnerMatches } from "./sales-invoice-source-partner";
import {
  buildSalesInvoiceItemInsertRow,
  SalesInvoiceItemInput,
} from "./sales-invoice-item-mapper";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { syncAttachments } from "../../../platform/r2/sync-attachments";
import { deleteOrphanedR2Attachments } from "../../../platform/r2/delete-orphaned-attachments";
import { generateAttachmentKey } from "../../../platform/r2/generate-attachment-key";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { isSalesInvoiceWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { getCompanySettings } from "../../../platform/kv/company-settings-cache";
import { ORIGINAL_REQUIRED_DOCUMENT_TYPES } from "../../../platform/documents/red-slip";
import { recalculateDocumentTotals } from "../../../platform/tax/recalculate-document-totals";
import { allocateDocumentTaxToLines, DEFAULT_TAX_ROUNDING_MODE, type TaxRoundingMode } from "report-renderer/compute-tax-amounts";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { assertPartnerNotSuspended } from "../../../platform/partners/suspended-partner";
import { roundQuantity } from "../../../platform/quantity/quantity";
import type { AppContext } from "../../../platform/http/app-context";

const NON_SALE_DOCUMENT_TYPES = ["RETURN", "DISCOUNT", "CORRECTION"];
const DEFAULT_TAX_RATE = 0.1;

// Item8: quote-crud.service.tsと同じ構成。売上(sales_invoices)の作成・更新(保存)、
// および仕訳の材料の収集(buildJournalInput)を担当する。
// 検索は sales-invoice-query、削除は sales-invoice-delete、承認申請は sales-invoice-approval に分けている
export class SalesInvoiceCrudService {
  private repo: SalesInvoiceRepository;

  constructor(repo: SalesInvoiceRepository) {
    this.repo = repo;
  }

  // Item8: documentType(SALE以外)ではoriginalInvoiceId(対象の元売上)が必須
  private validateDocumentType(body: SalesInvoicePayload) {
    const documentType = body.documentType || "SALE";
    // 追加要望L-2-a: 元伝票が必須なのは返品/値引のみ。赤伝(訂正)は元伝票なしの自由入力も可
    if (ORIGINAL_REQUIRED_DOCUMENT_TYPES.includes(documentType as any) && !body.originalInvoiceId) {
      throw new BadRequestError(
        `伝票種別「${documentType}」を起票するには対象となる元の売上(originalInvoiceId)の指定が必要です`,
      );
    }
    return documentType;
  }

  // Item8: 受注明細単位で売上を起こす場合の残数量検証。会社設定
  // (is_sales_invoice_requires_shipment)により、受注数量基準/出荷済数量基準を切り替える。
  // SALE以外(返品/値引/赤伝)は数量消込の対象外とする
  private async validateRemainingQuantities(
    c: AppContext,
    documentType: string,
    items: SalesInvoiceItemInput[],
  ) {
    if (documentType !== "SALE") return;

    const targetItems = items.filter((item) => !!item.sourceOrderItemId);
    if (targetItems.length === 0) return;

    const settings = (await getCompanySettings(c.env.COMPANY_SETTINGS)) ?? {};
    const requiresShipment = settings.is_sales_invoice_requires_shipment === true;

    const orderItemIds = targetItems.map((item) => item.sourceOrderItemId!);
    const [shippedRows, invoicedByOrderItem] = await Promise.all([
      requiresShipment
        ? this.repo.getShippedQuantitiesByOrderItemIds(orderItemIds)
        : Promise.resolve([]),
      this.repo.getInvoicedQuantitiesByOrderItemIds(orderItemIds),
    ]);
    const shippedByOrderItem = new Map(
      shippedRows.map((r) => [r.salesOrderItemId, r.shippedQuantity]),
    );

    for (const item of targetItems) {
      const orderItemId = item.sourceOrderItemId!;
      const orderItem = await this.repo.findSalesOrderItemById(orderItemId);
      if (!orderItem) {
        throw new NotFoundError(`受注明細が見つかりません: ${orderItemId}`);
      }

      // BUG-065: サービス品目(役務)は設定に関わらず受注数量を基準にする
      const usesFulfilled =
        requiresShipment &&
        orderItem.inputType !== "DIRECT" &&
        !(await this.repo.findServiceItemIds([orderItem.itemId])).has(orderItem.itemId ?? "");
      const basisQuantity = usesFulfilled
        ? shippedByOrderItem.get(orderItemId) || 0
        : orderItem.quantity;
      const alreadyInvoiced = invoicedByOrderItem.get(orderItemId) || 0;
      // TSK-015: 残数量は小数3桁に丸めて比べる
      const remaining = roundQuantity(basisQuantity - alreadyInvoiced);

      if (item.quantity > remaining) {
        const basisLabel = usesFulfilled ? "出荷済数量" : "受注数量";
        throw new BadRequestError(
          `受注明細[${orderItemId}]の残数量(${remaining}、基準: ${basisLabel})を超えています(指定数量: ${item.quantity})`,
        );
      }
    }
  }

  async createInvoice(c: AppContext, formData: FormData, body: SalesInvoicePayload) {
    await assertPartnerNotSuspended(c.env.DB, body.partnerId || (body as any).customerId || null);
    // BUG-042: 保存する合計・消費税は、明細から計算し直す(会社設定の端数処理。画面の計算は表示用)
    body = await recalculateDocumentTotals(c.env.COMPANY_SETTINGS, body, await this.repo.findTaxCategoryRates());
    const documentType = this.validateDocumentType(body);
    // REQ-030 手順7: 前受の受注で入金が済んでいない間は、売上を作れない(返品・値引・赤伝は作れる)
    if (documentType === "SALE") await assertSalesOrderAdvanceSettled(c.env.DB, body.salesOrderId, "売上を登録");
    const items = (body.items || []) as SalesInvoiceItemInput[];
    await this.validateRemainingQuantities(c, documentType, items);
    await assertSalesOrderPartnerMatches(
      this.repo,
      body.partnerId || (body as any).customerId || null,
      body.salesOrderId,
      items.map((item) => item.sourceOrderItemId),
    );

    const opId = await this.repo.getFallbackOperatorId(c);
    let invoiceId = body.id;

    if (!invoiceId) {
      invoiceId = await resolveConfiguredDocumentId(
        c,
        "sales_invoice",
        (id) => this.repo.existsInvoice(id),
        null,
      );
    } else if (await this.repo.existsInvoice(invoiceId)) {
      throw new BadRequestError(`売上番号[${invoiceId}]は既に使用されています`);
    }

    const targetPartnerId = body.partnerId || (body as any).customerId || null;
    const targetDepartment = body.companyDepartment || body.company_department || null;
    const targetSalesPersonEmployeeNumber = body.salesPersonEmployeeNumber || null;
    const targetInputPersonEmployeeNumber = body.inputPersonEmployeeNumber || opId;

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo);
    await tx.repo.insertInvoice({
      id: invoiceId,
      title: body.title || null,
      partnerId: targetPartnerId,
      salesOrderId: body.salesOrderId || null,
      invoiceDate: new Date(body.invoiceDate),
      status: "DRAFT",
      documentType,
      originalInvoiceId: body.originalInvoiceId || null,
      totalAmount: body.totalAmount || 0,
      taxAmount: body.taxAmount || 0,
      memo: body.memo || null,
      salesPersonEmployeeNumber: targetSalesPersonEmployeeNumber,
      inputPersonEmployeeNumber: targetInputPersonEmployeeNumber,
      companyName: body.companyName || null,
      companyDepartment: targetDepartment || null,
      companyAddress: body.companyAddress || null,
      companyTel: body.companyTel || null,
      companyFax: body.companyFax || null,
      paymentTerms: body.paymentTerms || null,
      projectId: body.projectId || null,
      billingStatus: "UNBILLED",
      createdBy: opId,
      updatedBy: opId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    for (const [index, item] of items.entries()) {
      await tx.repo.insertInvoiceItem(
        buildSalesInvoiceItemInsertRow(item, invoiceId, index),
      );
    }

    if (body.attachments && Array.isArray(body.attachments)) {
      for (const att of body.attachments) {
        let r2Path = null;
        let extUrl = null;

        if (att.storageType === "R2") {
          const fileObj = formData.get(`files[${att.fileName}]`) as File;
          if (fileObj) {
            r2Path = generateAttachmentKey(`sales-invoices/${invoiceId}`, fileObj.name);
            await c.env.SALES_INVOICES_BUCKET.put(r2Path, fileObj.stream(), {
              httpMetadata: { contentType: fileObj.type },
            });
          }
        } else {
          extUrl = att.externalUrl || null;
        }

        await tx.repo.insertInvoiceAttachment({
          id: crypto.randomUUID(),
          salesInvoiceId: invoiceId,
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

    c.executionCtx.waitUntil(
      logAuditEvent(c, "CREATE_SALES_INVOICE", RESOURCE_KEY, invoiceId, null, {
        id: invoiceId,
        partnerId: targetPartnerId,
        totalAmount: body.totalAmount,
        documentType,
      }),
    );

    return { success: true, message: "売上情報を新規保存しました", id: invoiceId };
  }

  async updateInvoice(c: AppContext, id: string, formData: FormData, body: SalesInvoicePayload) {
    // BUG-042: 保存する合計・消費税は、明細から計算し直す(会社設定の端数処理。画面の計算は表示用)
    body = await recalculateDocumentTotals(c.env.COMPANY_SETTINGS, body, await this.repo.findTaxCategoryRates());
    const oldSnapshot = await this.repo.findInvoiceById(id);
    if (!oldSnapshot) throw new NotFoundError("対象の売上が見つかりません");

    // 請求明細は作成時点の金額をスナップショットとして持つため、請求済みの売上を編集すると
    // 請求書の金額と食い違う。承認機能のON/OFFに関わらず編集不可とする
    if (oldSnapshot.billingStatus === "BILLED") {
      throw new BadRequestError(
        "請求済みの売上は編集できません。請求を削除して未請求に戻すか、赤伝で訂正してください",
      );
    }

    const wfEnabled = await isSalesInvoiceWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);
    if (wfEnabled) {
      if (
        oldSnapshot.status === "PENDING_APPROVAL" ||
        oldSnapshot.status === "PENDING_DELETION"
      ) {
        throw new BadRequestError("承認処理中の売上は編集できません");
      }
      if (oldSnapshot.status === "APPROVED") {
        throw new BadRequestError(
          "承認済みの売上を編集するには変更申請(/api/approvals/request-update)が必要です",
        );
      }
    }

    const documentType = this.validateDocumentType(body);
    // REQ-030 手順7: 前受の受注で入金が済んでいない間は、売上を作れない(返品・値引・赤伝は作れる)
    if (documentType === "SALE") await assertSalesOrderAdvanceSettled(c.env.DB, body.salesOrderId, "売上を登録");
    const items = (body.items || []) as SalesInvoiceItemInput[];
    await this.validateRemainingQuantities(c, documentType, items);
    await assertSalesOrderPartnerMatches(
      this.repo,
      body.partnerId || (body as any).customerId || null,
      body.salesOrderId,
      items.map((item) => item.sourceOrderItemId),
    );

    const opId = await this.repo.getFallbackOperatorId(c);
    const targetPartnerId = body.partnerId || (body as any).customerId || null;
    const targetDepartment = body.companyDepartment || body.company_department || null;
    const targetSalesPersonEmployeeNumber = body.salesPersonEmployeeNumber || null;
    const targetInputPersonEmployeeNumber =
      body.inputPersonEmployeeNumber || oldSnapshot.inputPersonEmployeeNumber || opId;

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo);
    await tx.repo.updateInvoice(id, {
      title: body.title || null,
      partnerId: targetPartnerId,
      salesOrderId: body.salesOrderId || null,
      invoiceDate: new Date(body.invoiceDate),
      status: body.status || oldSnapshot.status || "DRAFT",
      documentType,
      originalInvoiceId: body.originalInvoiceId || null,
      totalAmount: body.totalAmount || 0,
      taxAmount: body.taxAmount || 0,
      memo: body.memo || null,
      salesPersonEmployeeNumber: targetSalesPersonEmployeeNumber,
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

    await tx.repo.deleteInvoiceItems(id);
    for (const [index, item] of items.entries()) {
      await tx.repo.insertInvoiceItem(buildSalesInvoiceItemInsertRow(item, id, index));
    }

    const existingAttachments = await this.repo.findInvoiceAttachments(id);

    // 2026-10-18(BUG-068): 添付は全件削除して入れ直さず、既存の行(ID・種類・登録者)を保ったまま保存内容に合わせる
    // (保存のたびに添付IDが変わり、取引先へ送ったダウンロードリンクが無効になっていた)
    let keptR2Paths: Array<string | null> = [];
    if (body.attachments && Array.isArray(body.attachments)) {
      ({ keptR2Paths } = await syncAttachments({
        existing: existingAttachments,
        incoming: body.attachments,
        formData,
        bucket: c.env.SALES_INVOICES_BUCKET,
        keyPrefix: `sales-invoices/${id}`,
        operatorId: opId,
        hasFileType: true,
        update: (attachmentId, data) => tx.repo.updateInvoiceAttachment(attachmentId, data),
        insert: (data) => tx.repo.insertInvoiceAttachment({ ...data, salesInvoiceId: id }),
        deleteByIds: (attachmentIds) => tx.repo.deleteInvoiceAttachmentsByIds(attachmentIds),
      }));
    }
    await tx.repo.insertHistoryLog({
      id: crypto.randomUUID(),
      salesInvoiceId: id,
      version: 1,
      action: "UPDATE",
      snapshotData: JSON.stringify({
        header: {
          ...oldSnapshot,
          invoiceDate: oldSnapshot.invoiceDate
            ? new Date(oldSnapshot.invoiceDate).toISOString()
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
        c.env.SALES_INVOICES_BUCKET,
        existingAttachments,
        keptR2Paths,
        c.env.QUATES_BUCKET,
      );
    }

    c.executionCtx.waitUntil(
      logAuditEvent(c, "UPDATE_SALES_INVOICE", RESOURCE_KEY, id, oldSnapshot, {
        id,
        partnerId: targetPartnerId,
        totalAmount: body.totalAmount,
      }),
    );

    return { success: true, message: "売上情報を更新しました" };
  }

  // 仕訳の材料(明細の行・借貸を反転する区分か・受注の前受による充当額)を集める。
  // 「伝票を選んで仕訳を作る」(V-4。routes/admin/journal-sources/document-posting.ts)が使う。
  // 仕訳は承認確定時には自動転記しない(選択して作成する)
  async buildJournalInput(invoiceId: string, roundingMode: TaxRoundingMode = DEFAULT_TAX_ROUNDING_MODE) {
    const invoice = await this.repo.findInvoiceById(invoiceId);
    if (!invoice) return null;

    const items = await this.repo.findInvoiceItems(invoiceId);
    if (items.length === 0) return null;

    const [accountCodes, taxCategoryRates] = await Promise.all([
      this.repo.findItemAccountCodes(items.map((i) => i.itemId).filter((id): id is string => !!id)),
      this.repo.findTaxCategoryRates(),
    ]);

    // 追加要望L-2-a: 返品は金額を正のまま、借貸を反転して起票する(reverse)。
    // V-4: 値引(DISCOUNT)・赤伝(訂正)(CORRECTION)も返品と同じく借貸を反転する(ユーザー確認済み、2026-09-22)
    const isReverse = invoice.documentType !== "SALE";
    // BUG-042: 明細ごとに端数処理せず、伝票の消費税(税率ごとに1回)を明細に割り振る。合計は伝票の消費税と必ず一致させる
    const rateOf = (code: string | null) =>
      code ? (taxCategoryRates.get(code) ?? DEFAULT_TAX_RATE) : DEFAULT_TAX_RATE;
    const lineTaxes = allocateDocumentTaxToLines(
      items.map((item) => ({ amount: item.amount, rate: rateOf(item.taxCategoryCode) })),
      roundingMode,
      invoice.taxAmount || 0,
    );
    const lines = items.map((item, index) => {
      const rate = rateOf(item.taxCategoryCode);
      const amount = item.amount;
      const taxAmount = lineTaxes[index];
      return {
        itemId: item.itemId,
        itemName: item.itemName || "",
        // K-2-b: 明細で個別に指定された勘定科目があれば品目マスタの科目より優先する
        itemAccountCode:
          item.accountCode || (item.itemId ? accountCodes.get(item.itemId) || null : null),
        amount,
        taxCategoryCode: item.taxCategoryCode,
        taxRate: rate,
        taxAmount,
        sourceRefItemId: item.id,
      };
    });

    // 受注がisPrepaid=trueの場合、前受金充当額として今回の売上金額(税込)全額を渡す
    // (前受金額の内訳管理は本Phaseのスコープ外のため、全額前受済みの受注を前提とした簡易対応)
    // BUG-128: 充当は売上(SALE)のときだけ(単体入金の前受金と同じ)。返品・値引・赤伝(訂正)は売上を戻すだけにし、前受金には戻さない
    let orderAdvanceAppliedAmount = 0;
    if (invoice.salesOrderId && !isReverse) {
      const order = await this.repo.findSalesOrderById(invoice.salesOrderId);
      if (order?.isPrepaid) {
        orderAdvanceAppliedAmount = invoice.totalAmount; // BUG-047: totalAmount は税込
      }
    }

    return { invoice, lines, isReverse, orderAdvanceAppliedAmount };
  }
}
