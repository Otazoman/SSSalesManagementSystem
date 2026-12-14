import { assertAdvanceDocumentUnchanged, findAdvanceBillingOfOrder } from "../../../platform/documents/advance-settlement";
import { SalesOrderRepository } from "./sales-order.repository";
import { assertQuoteNotLost, QUOTE_LOST_STATUS } from "../quotes/quote-lost.service";
import { SalesOrderPayload } from "./sales-order.schema";
import { RESOURCE_KEY } from "./sales-order-constants";
import {
  SalesOrderItemInput,
  buildSalesOrderItemInsertRow,
  buildSalesOrderItemsFromQuote,
} from "./sales-order-item-mapper";
import { syncAttachments } from "../../../platform/r2/sync-attachments";
import { deleteOrphanedR2Attachments } from "../../../platform/r2/delete-orphaned-attachments";
import { generateAttachmentKey } from "../../../platform/r2/generate-attachment-key";
import { BadRequestError } from "../../../platform/http/http-error";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { isSalesOrderWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import {
  WarehouseStockReservationRepository,
  reserveOrderItemsWarehouseAware,
} from "../../../platform/inventory/warehouse-stock-reservation.repository";
import { recalculateDocumentTotals } from "../../../platform/tax/recalculate-document-totals";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { assertPartnerNotSuspended } from "../../../platform/partners/suspended-partner";
import { SalesOrderWarningService } from "./sales-order-warning.service";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item7: quote-crud.service.tsと同じ分割方針(検索・詳細取得・CRUD・承認申請/削除申請の状態遷移)。
// 受注固有の差分は「見積からの明細組み立て」(createOrder)と「与信確認」(下書き保存・確定の両方)の2点
// 受注の作成・更新(保存)。検索は sales-order-query、承認申請は sales-order-approval、
// 削除は sales-order-delete、在庫は sales-order-stock、警告は sales-order-warning に分けている
export class SalesOrderCrudService {
  private repo: SalesOrderRepository;
  private scope: RequestScope;
  private warning: SalesOrderWarningService;

  constructor(repo: SalesOrderRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
    this.warning = new SalesOrderWarningService(repo, scope);
  }

  // Item7: 見積から作成する場合、body.itemsが未指定ならbody.sourceQuoteIdの見積明細から
  // 組み立てる(quoteItemSelections未指定=見積全体コピー、指定=選択行+数量のみコピー)。
  // body.itemsが指定されていればそちらを優先する(フロント側で組み立て済みのケース、白紙作成を含む)
  private async resolveItemsForCreate(body: SalesOrderPayload) {
    if (body.items && Array.isArray(body.items)) return body.items;
    if (!body.sourceQuoteId) return [];

    const quoteItems = await this.repo.findQuoteItemsForOrderCreation(body.sourceQuoteId);
    const selections = body.quoteItemSelections as
      | Array<{ quoteItemId: string; quantity?: number | null }>
      | undefined;
    return buildSalesOrderItemsFromQuote(quoteItems, selections ?? null);
  }

  // BUG-148: 受注にできる見積は承認済みのものだけ。失注は従来どおり(REQ-015)、それ以外の未承認は別の文言で止める。
  // 見積は、ヘッダーの見積番号・明細の見積明細(sourceQuoteItemId)・明細の選択(quoteItemSelections。明細を見積から組み立てる時だけ)
  // から集め、まとめて読む。見つからない見積は従来どおり止めない
  private async assertQuotesOrderable(body: SalesOrderPayload) {
    const quoteIds: string[] = body.sourceQuoteId ? [body.sourceQuoteId] : [];
    const quoteItemIds: string[] = [];
    if (Array.isArray(body.items)) {
      for (const item of body.items as Array<{ sourceQuoteItemId?: string | null }>) {
        if (item.sourceQuoteItemId) quoteItemIds.push(item.sourceQuoteItemId);
      }
    } else if (body.sourceQuoteId) {
      const selections = body.quoteItemSelections as Array<{ quoteItemId: string }> | undefined;
      for (const selection of selections ?? []) {
        if (selection.quoteItemId) quoteItemIds.push(selection.quoteItemId);
      }
    }

    const itemQuoteRows = quoteItemIds.length > 0 ? await this.repo.findQuoteItemsQuoteIdsByIds(quoteItemIds) : [];
    const allQuoteIds = [...new Set([...quoteIds, ...itemQuoteRows.map((row) => row.quoteId)])];
    const statusByQuoteId = new Map(
      (allQuoteIds.length > 0 ? await this.repo.findQuotesStatusByIds(allQuoteIds) : []).map((q) => [q.id, q.status]),
    );
    // ヘッダーの見積を先に確かめる(従来の文言・順番を保つ)
    for (const quoteId of allQuoteIds) {
      const status = statusByQuoteId.get(quoteId);
      if (status === undefined) continue;
      if (status === QUOTE_LOST_STATUS) {
        assertQuoteNotLost({ status }, "受注にすることは");
      } else if (status !== "APPROVED") {
        throw new BadRequestError(`承認済みではない見積[${quoteId}]からは受注を作れません`);
      }
    }
  }

  async createOrder(formData: FormData, body: SalesOrderPayload) {
    await assertPartnerNotSuspended(this.scope.env.DB, body.partnerId);
    // REQ-015: 失注の見積からは受注を作れない。BUG-148: 承認済みでない見積からも作れない
    await this.assertQuotesOrderable(body);
    // BUG-042: 保存する合計・消費税は、明細から計算し直す(会社設定の端数処理。画面の計算は表示用)
    body = await recalculateDocumentTotals(this.scope.env.COMPANY_SETTINGS, body, await this.repo.findTaxCategoryRates());
    const opId = await this.scope.operatorId();
    let orderId = body.id;

    if (orderId) {
      const exists = await this.repo.existsOrder(orderId);
      if (exists) {
        let isUnique = false;
        let revNumber = 1;
        let baseId = orderId;
        const lastHyphenIndex = orderId.lastIndexOf("-");
        if (lastHyphenIndex !== -1) {
          const trailingPart = orderId.substring(lastHyphenIndex + 1);
          if (/^\d+$/.test(trailingPart)) {
            baseId = orderId.substring(0, lastHyphenIndex);
          }
        }
        while (!isUnique) {
          const checkId = `${baseId}-${revNumber}`;
          const dupCheck = await this.repo.existsOrder(checkId);
          if (!dupCheck) {
            orderId = checkId;
            isUnique = true;
          } else {
            revNumber++;
          }
        }
      }
    } else {
      orderId = await resolveConfiguredDocumentId(
        this.scope.env,
        "sales_order",
        (id) => this.repo.existsOrder(id),
        null,
      );
    }

    const fallbackId = await this.scope.operatorId();

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.insertOrder({
      id: orderId,
      title: body.title || null,
      partnerId: body.partnerId,
      sourceQuoteId: body.sourceQuoteId || null,
      orderDate: new Date(body.orderDate),
      status: "DRAFT",
      totalAmount: body.totalAmount || 0,
      taxAmount: body.taxAmount || 0,
      memo: body.memo || null,
      terms: body.terms || null,
      salesPersonEmployeeNumber: body.salesPersonEmployeeNumber || null,
      // Item7残課題: 未指定時はログイン操作者(fallbackId)を入力担当者の既定値とする
      inputPersonEmployeeNumber: body.inputPersonEmployeeNumber || fallbackId,
      companyName: body.companyName || null,
      companyDepartment: body.companyDepartment || null,
      companyAddress: body.companyAddress || null,
      companyTel: body.companyTel || null,
      companyFax: body.companyFax || null,
      deliveryDate: body.deliveryDate || null,
      deliveryPlace: body.deliveryPlace || null,
      deliveryDestinationId: body.deliveryDestinationId || null,
      paymentTerms: body.paymentTerms || null,
      projectId: body.projectId || null,
      // REQ-030 手順7: 前受済は前受請求の入金消込の完了で自動で付ける(画面・API から送られた値は使わない)
      isPrepaid: false,
      prepaidAt: null,
      transactionType: body.transactionType ?? "NORMAL",
      createdBy: fallbackId,
      updatedBy: fallbackId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const items = await this.resolveItemsForCreate(body);
    for (const [index, item] of items.entries()) {
      await tx.repo.insertOrderItem(
        buildSalesOrderItemInsertRow(item, orderId, index),
      );
    }

    if (body.attachments && Array.isArray(body.attachments)) {
      for (const att of body.attachments) {
        let r2Path = null;
        let extUrl = null;

        if (att.storageType === "R2") {
          const fileObj = formData.get(`files[${att.fileName}]`) as File;
          if (fileObj) {
            r2Path = generateAttachmentKey(`orders/${orderId}`, fileObj.name);
            await this.scope.env.SALES_ORDERS_BUCKET.put(r2Path, fileObj.stream(), {
              httpMetadata: { contentType: fileObj.type },
            });
          }
        } else {
          extUrl = att.externalUrl || null;
        }

        await tx.repo.insertOrderAttachment({
          id: crypto.randomUUID(),
          salesOrderId: orderId,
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

    this.scope.recordAudit("CREATE_SALES_ORDER", RESOURCE_KEY, orderId, null, {
      id: orderId,
      partnerId: body.partnerId,
      sourceQuoteId: body.sourceQuoteId,
      totalAmount: body.totalAmount,
    });

    const creditWarning = await this.warning.buildCreditWarning(body.partnerId, body.totalAmount || 0);
    const stockWarning = await this.warning.buildStockPreviewWarning(items);

    return {
      success: true,
      message: "受注情報を新規保存しました",
      id: orderId,
      warning: [creditWarning, stockWarning].filter(Boolean).join(" / ") || undefined,
    };
  }

  async updateOrder(
    id: string,
    formData: FormData,
    body: SalesOrderPayload,
  ) {
    // BUG-042: 保存する合計・消費税は、明細から計算し直す(会社設定の端数処理。画面の計算は表示用)
    body = await recalculateDocumentTotals(this.scope.env.COMPANY_SETTINGS, body, await this.repo.findTaxCategoryRates());
    const opId = await this.scope.operatorId();
    const oldSnapshot = await this.repo.findOrderById(id);

    const wfEnabled = await isSalesOrderWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
    if (oldSnapshot) {
      if (wfEnabled) {
        if (
          oldSnapshot.status === "PENDING_APPROVAL" ||
          oldSnapshot.status === "PENDING_DELETION"
        ) {
          throw new BadRequestError("承認処理中の受注は編集できません");
        }
        if (oldSnapshot.status === "APPROVED") {
          throw new BadRequestError(
            "承認済みの受注を編集するには変更申請(/api/approvals/request-update)が必要です",
          );
        }
      }
    }

    const fallbackId = await this.scope.operatorId();
    // Item7残課題2-5フォローアップ2: 承認機能OFF時はAPPROVED済み受注もこのメソッドで直接編集できてしまう
    // (上のガードはwfEnabled時のみ)。その場合、明細を差し替えても在庫引当が再計算されないまま
    // 放置される不整合があったため、更新後の状態がAPPROVEDになる場合は引当を再実行する
    // 承認機能が有効な時は body.status を無視し、既存のステータスを保つ(PUTでAPPROVEDを指定して承認を飛ばさせないため)
    const resolvedStatus = wfEnabled
      ? oldSnapshot?.status || "DRAFT"
      : body.status || oldSnapshot?.status || "DRAFT";
    // REQ-030 手順6: 前受請求を作った後は、金額・明細・取引区分を変えられない
    if (oldSnapshot) {
      assertAdvanceDocumentUnchanged({
        documentId: (await findAdvanceBillingOfOrder(this.scope.env.DB, id))?.id ?? null,
        label: "前受請求",
        old: oldSnapshot,
        next: {
          totalAmount: body.totalAmount || 0,
          taxAmount: body.taxAmount || 0,
          transactionType: body.transactionType ?? oldSnapshot.transactionType,
        },
      });
    }

    // BUG-049: ここから commit() までの DB への書き込み(明細の削除に伴う引当の解放を含む)は記録だけして、1回の batch で書き込む
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.updateOrder(id, {
      title: body.title || null,
      partnerId: body.partnerId,
      sourceQuoteId: body.sourceQuoteId || oldSnapshot?.sourceQuoteId || null,
      orderDate: new Date(body.orderDate),
      status: resolvedStatus,
      totalAmount: body.totalAmount || 0,
      taxAmount: body.taxAmount || 0,
      memo: body.memo || null,
      terms: body.terms || null,
      salesPersonEmployeeNumber: body.salesPersonEmployeeNumber || null,
      inputPersonEmployeeNumber:
        body.inputPersonEmployeeNumber || oldSnapshot?.inputPersonEmployeeNumber || fallbackId,
      companyName: body.companyName || null,
      companyDepartment: body.companyDepartment || null,
      companyAddress: body.companyAddress || null,
      companyTel: body.companyTel || null,
      companyFax: body.companyFax || null,
      deliveryDate: body.deliveryDate || null,
      deliveryPlace: body.deliveryPlace || null,
      deliveryDestinationId: body.deliveryDestinationId || null,
      paymentTerms: body.paymentTerms || null,
      projectId: body.projectId ?? oldSnapshot?.projectId ?? null,
      // REQ-030 手順7: 前受済は自動で付けるため、今の値のまま
      isPrepaid: oldSnapshot?.isPrepaid ?? false,
      prepaidAt: oldSnapshot?.prepaidAt ?? null,
      transactionType: body.transactionType ?? oldSnapshot?.transactionType ?? "NORMAL",
      updatedBy: fallbackId,
      updatedAt: new Date(),
    });

    // 2026-10-18: 明細IDを保ったまま、保存内容に合わせて明細を更新・追加・削除する(以前は全件削除して入れ直して
    // いたため、発注・出荷・売上などから参照されている受注を保存するとFK制約違反になっていた)。既存の倉庫単位の
    // 引当は従来のdeleteOrderItemsと同じく解放し、下のAPPROVED時の再引当でやり直す。参照されている明細を
    // 削除しようとした場合は400で、commit() しないので何も書き込まれない
    const syncedRows = await this.repo.buildSyncedItemRows(
      id,
      Array.isArray(body.items) ? (body.items as Array<SalesOrderItemInput & { id?: string | null }>) : [],
    );
    for (const write of await tx.repo.buildItemSyncWrites(id, syncedRows, { releaseReservations: true })) {
      await write;
    }

    const existingAttachments = await this.repo.findOrderAttachments(id);
    // 2026-10-18(BUG-068): 添付は全件削除して入れ直さず、既存の行(ID・種類・登録者)を保ったまま保存内容に合わせる
    // (保存のたびに添付IDが変わり、取引先へ送ったダウンロードリンクが無効になっていた)
    let keptR2Paths: Array<string | null> = [];
    if (body.attachments && Array.isArray(body.attachments)) {
      ({ keptR2Paths } = await syncAttachments({
        existing: existingAttachments,
        incoming: body.attachments,
        formData,
        bucket: this.scope.env.SALES_ORDERS_BUCKET,
        keyPrefix: `orders/${id}`,
        operatorId: opId,
        hasFileType: true,
        update: (attachmentId, data) => tx.repo.updateOrderAttachment(attachmentId, data),
        insert: (data) => tx.repo.insertOrderAttachment({ ...data, salesOrderId: id }),
        deleteByIds: (attachmentIds) => tx.repo.deleteOrderAttachmentsByIds(attachmentIds),
      }));
    }
    await tx.repo.insertHistoryLog({
      id: crypto.randomUUID(),
      salesOrderId: id,
      version: 1,
      action: "UPDATE",
      snapshotData: JSON.stringify({
        header: {
          ...oldSnapshot,
          orderDate: oldSnapshot?.orderDate
            ? new Date(oldSnapshot.orderDate).toISOString()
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
        this.scope.env.SALES_ORDERS_BUCKET,
        existingAttachments,
        keptR2Paths,
        this.scope.env.QUATES_BUCKET,
      );
    }

    this.scope.recordAudit("UPDATE_SALES_ORDER", RESOURCE_KEY, id, oldSnapshot, {
      id,
      partnerId: body.partnerId,
      totalAmount: body.totalAmount,
    });

    const creditWarning = await this.warning.buildCreditWarning(body.partnerId, body.totalAmount || 0, id);

    // Item7残課題2-5フォローアップ2: 更新後もAPPROVEDのままの場合(承認機能OFF時の直接編集)は
    // 明細更新後の実際の数量で在庫を再引当する(既存の引当はbuildItemSyncWritesで解放済み)。
    // それ以外(DRAFT等、まだ実引当を行わない状態)は与信警告と同じ非破壊のプレビューに留める
    let stockWarning: string | undefined;
    if (resolvedStatus === "APPROVED") {
      const orderItems = await this.repo.findOrderItems(id);
      const warehouseReservationRepo = new WarehouseStockReservationRepository(this.scope.env.DB);
      const reservationResults = await reserveOrderItemsWarehouseAware(
        warehouseReservationRepo,
        orderItems,
        new Date(),
      );
      for (const [orderItemId, result] of reservationResults) {
        await this.repo.updateOrderItemBackorder(orderItemId, result.backorderedQuantity);
      }
      stockWarning = this.warning.buildBackorderWarning(reservationResults);
    } else {
      stockWarning = await this.warning.buildStockPreviewWarning(body.items || []);
    }

    return {
      success: true,
      message: "受注情報を更新しました",
      warning: [creditWarning, stockWarning].filter(Boolean).join(" / ") || undefined,
    };
  }
}
