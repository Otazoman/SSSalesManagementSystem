import type { ProgressRepository, ProgressRoot } from "./progress.repository";
import { PROGRESS_STAGE_KEYS, type ProgressStageKey, type ProgressStageStatus } from "./progress.schema";
import { computeCaseState, computeStageStatus, isFullyFulfilled } from "./progress-completion";
import { applyCompletionOverride, emptyStages, groupBy, type ProgressCase, type RawDoc } from "./progress-case-model";

  // PERF-11: 案件(起点)ごとに、各工程の伝票と完了の状態(伝票の画面での手動設定を反映)・案件全体の状態を求める。
  // 走査で「進行中/完了」を絞り込むのに必要な分だけで、名前・承認の状況・担当はまだ付けない
export async function buildProgressCases(repo: ProgressRepository, roots: ProgressRoot[]): Promise<ProgressCase[]> {
  const rootIdsOf = (kind: ProgressRoot["kind"]) => roots.filter((r) => r.kind === kind).map((r) => r.id);
  const salesOrderRootIds = rootIdsOf("sales_order");
  const quoteRootIds = rootIdsOf("quote");
  const requestRootIds = rootIdsOf("purchase_request");
  const orderRootIds = rootIdsOf("purchase_order");

  // ---- 販売側 ----
  const salesOrders = await repo.findSalesOrders(salesOrderRootIds);
  const quotes = await repo.findQuotes([
    ...quoteRootIds,
    ...salesOrders.map((o) => o.sourceQuoteId).filter((id): id is string => !!id),
  ]);
  const quoteById = new Map(quotes.map((q) => [q.id, q]));
  const salesOrderById = new Map(salesOrders.map((o) => [o.id, o]));

  const soItems = await repo.findSalesOrderItemIds(salesOrderRootIds);
  const salesOrderIdByItemId = new Map(soItems.map((i) => [i.id, i.salesOrderId]));
  const invoicedQtyByItem = await repo.findInvoicedQuantities(soItems.map((i) => i.id));
  const soItemsBySo = groupBy(soItems, (i) => i.salesOrderId);
  const prLinks = await repo.findPurchaseRequestLinksBySalesOrderItem(soItems.map((i) => i.id));
  // BUG-110: 受注から直接作った発注(直送・受注の欠品から。購買申請を通らない)
  const directOrderLinks = await repo.findDirectOrderLinksBySalesOrderItem(soItems.map((i) => i.id));

  const shipmentInstructionsBySo = groupBy(
    await repo.findShipmentInstructionsBySalesOrder(salesOrderRootIds),
    (s) => s.salesOrderId,
  );
  const shipmentsBySo = groupBy(await repo.findShipmentsBySalesOrder(salesOrderRootIds), (s) => s.salesOrderId);
  const invoices = await repo.findInvoicesBySalesOrder(salesOrderRootIds);
  const invoicesBySo = groupBy(invoices, (i) => i.salesOrderId);
  const billingItems = await repo.findBillingItemsByInvoice(invoices.map((i) => i.id));
  const billingHeaders = await repo.findBillingHeaders(billingItems.map((b) => b.billingHeaderId));
  const billingHeaderById = new Map(billingHeaders.map((h) => [h.id, h]));
  const billingIdsByInvoice = groupBy(billingItems, (b) => b.salesInvoiceId);

  // ---- 購買側 ----
  const requestIdsBySo = new Map<string, Set<string>>();
  for (const link of prLinks) {
    const soId = link.salesOrderItemId ? salesOrderIdByItemId.get(link.salesOrderItemId) : undefined;
    if (!soId) continue;
    if (!requestIdsBySo.has(soId)) requestIdsBySo.set(soId, new Set());
    requestIdsBySo.get(soId)!.add(link.requestId);
  }
  const directOrderIdsBySo = new Map<string, Set<string>>();
  for (const link of directOrderLinks) {
    const soId = link.salesOrderItemId ? salesOrderIdByItemId.get(link.salesOrderItemId) : undefined;
    if (!soId || !link.orderId) continue;
    if (!directOrderIdsBySo.has(soId)) directOrderIdsBySo.set(soId, new Set());
    directOrderIdsBySo.get(soId)!.add(link.orderId);
  }
  const allRequestIds = [...new Set([...prLinks.map((l) => l.requestId), ...requestRootIds])];
  const purchaseRequests = await repo.findPurchaseRequests(allRequestIds);
  const requestById = new Map(purchaseRequests.map((r) => [r.id, r]));

  const ordersByRequest = await repo.findOrdersByRequest(allRequestIds);
  const rootOrders = await repo.findOrdersByIds([
    ...new Set([...orderRootIds, ...[...directOrderIdsBySo.values()].flatMap((ids) => [...ids])]),
  ]);
  const orderById = new Map([...ordersByRequest, ...rootOrders].map((o) => [o.id, o]));
  const allOrderIds = [...orderById.keys()];
  const ordersByRequestId = groupBy(ordersByRequest, (o) => o.requestId);
  const orderItems = await repo.findOrderItems(allOrderIds);
  const recognizedQtyByItem = await repo.findRecognizedQuantities(orderItems.map((i) => i.id));
  const orderItemsByOrder = groupBy(orderItems, (i) => i.orderId);

  const receiptsByOrder = groupBy(await repo.findItemReceiptsByOrder(allOrderIds), (r) => r.orderId);
  const allReceipts = [...receiptsByOrder.values()].flat();
  const receiptInstructions = await repo.findReceiptInstructions(
    allReceipts.map((r) => r.receiptInstructionId).filter((id): id is string => !!id),
  );
  // BUG-090: 入庫経由に加え、発注番号でも入荷指示を探す(入庫がまだ無い入荷指示も入荷指示の欄に出す。同じ番号は最後に1つにまとめる)
  const receiptInstructionsByOrder = groupBy(
    await repo.findReceiptInstructionsByOrder(allOrderIds),
    (i) => i.orderId,
  );
  const receiptInstructionById = new Map(receiptInstructions.map((i) => [i.id, i]));
  const recognitionsByOrder = groupBy(await repo.findRecognitionsByOrder(allOrderIds), (r) => r.orderId);
  const allRecognitions = [...recognitionsByOrder.values()].flat();

  const paymentItems = await repo.findPaymentItemsByRecognitionOrReceipt(
    allRecognitions.map((r) => r.id),
    allReceipts.map((r) => r.id),
  );
  const paymentHeaders = await repo.findPaymentHeaders(paymentItems.map((p) => p.paymentHeaderId));
  const paymentHeaderById = new Map(paymentHeaders.map((h) => [h.id, h]));
  const paymentHeaderIdsByRecognition = groupBy(paymentItems, (p) => p.purchaseRecognitionId);
  const paymentHeaderIdsByReceipt = groupBy(paymentItems, (p) => p.itemReceiptId);

  // ---- 行の組み立て ----
  const uniqueById = (docs: RawDoc[]): RawDoc[] => [...new Map(docs.map((d) => [d.id, d])).values()];

  const addPurchaseSide = (stages: Record<ProgressStageKey, RawDoc[]>, requestIds: string[], directOrderIds: string[]) => {
    for (const requestId of requestIds) {
      const req = requestById.get(requestId);
      if (req) {
        stages.purchase_request.push({
          id: req.id,
          status: req.status,
          assigneeEmployeeNumber: req.inputPersonEmployeeNumber ?? req.applicantId,
          // 発注化済み
          completed: (ordersByRequestId.get(req.id) ?? []).length > 0,
        });
      }
    }
    const orderIds = [
      ...requestIds.flatMap((rid) => (ordersByRequestId.get(rid) ?? []).map((o) => o.id)),
      ...directOrderIds,
    ];
    for (const orderId of new Set(orderIds)) {
      const order = orderById.get(orderId);
      if (!order) continue;
      stages.purchase_order.push({
        id: order.id,
        status: order.status,
        assigneeEmployeeNumber: order.purchasePersonEmployeeNumber ?? order.inputPersonEmployeeNumber,
        // 追加注残なし(全明細の仕入計上数量が発注数量以上)
        completed:
          order.status === "APPROVED" &&
          isFullyFulfilled(orderItemsByOrder.get(orderId) ?? [], recognizedQtyByItem),
      });
      for (const instruction of receiptInstructionsByOrder.get(orderId) ?? []) {
        stages.receipt_instruction.push({
          id: instruction.id,
          status: instruction.status,
          assigneeEmployeeNumber: null,
          completed: instruction.status === "FULFILLED",
        });
      }
      for (const receipt of receiptsByOrder.get(orderId) ?? []) {
        stages.item_receipt.push({
          id: receipt.id,
          status: receipt.status,
          assigneeEmployeeNumber: null,
          completed: receipt.status === "APPROVED",
        });
        const instruction = receipt.receiptInstructionId
          ? receiptInstructionById.get(receipt.receiptInstructionId)
          : undefined;
        if (instruction) {
          stages.receipt_instruction.push({
            id: instruction.id,
            status: instruction.status,
            assigneeEmployeeNumber: null,
            completed: instruction.status === "FULFILLED",
          });
        }
        for (const p of paymentHeaderIdsByReceipt.get(receipt.id) ?? []) {
          const header = paymentHeaderById.get(p.paymentHeaderId);
          if (header) {
            stages.payment.push({
              id: header.id,
              status: header.status,
              assigneeEmployeeNumber: null,
              completed: header.reconciliationStatus === "RECONCILED",
            });
          }
        }
      }
      for (const rec of recognitionsByOrder.get(orderId) ?? []) {
        stages.purchase_recognition.push({
          id: rec.id,
          status: rec.status,
          assigneeEmployeeNumber: rec.purchasePersonEmployeeNumber ?? rec.inputPersonEmployeeNumber,
          completed: rec.status === "APPROVED" && rec.paymentStatus === "PAID",
        });
        for (const p of paymentHeaderIdsByRecognition.get(rec.id) ?? []) {
          const header = paymentHeaderById.get(p.paymentHeaderId);
          if (header) {
            stages.payment.push({
              id: header.id,
              status: header.status,
              assigneeEmployeeNumber: null,
              completed: header.reconciliationStatus === "RECONCILED",
            });
          }
        }
      }
    }
  };

  const rawRows: {
    root: ProgressRoot;
    partnerId: string | null;
    title: string | null;
    projectId: string | null;
    stages: Record<ProgressStageKey, RawDoc[]>;
  }[] = [];

  for (const root of roots) {
    const stages = emptyStages();
    let partnerId: string | null = null;
    let title: string | null = null;
    let projectId: string | null = null;

    if (root.kind === "quote") {
      const quote = quoteById.get(root.id);
      partnerId = quote?.partnerId ?? null;
      title = quote?.title ?? null;
      projectId = quote?.projectId ?? null;
      if (quote) {
        stages.quote.push({
          id: quote.id,
          status: quote.status,
          assigneeEmployeeNumber: quote.salesPersonEmployeeNumber ?? quote.inputPersonEmployeeNumber,
          // 受注化されていない(受注化済みの見積は受注起点の行に載る)。REQ-015: 失注(LOST)の見積は、案件を完了として扱う
          completed: quote.status === "LOST",
        });
      }
    } else if (root.kind === "sales_order") {
      const so = salesOrderById.get(root.id);
      partnerId = so?.partnerId ?? null;
      title = so?.title ?? null;
      projectId = so?.projectId ?? null;
      const quote = so?.sourceQuoteId ? quoteById.get(so.sourceQuoteId) : undefined;
      if (quote) {
        stages.quote.push({
          id: quote.id,
          status: quote.status,
          assigneeEmployeeNumber: quote.salesPersonEmployeeNumber ?? quote.inputPersonEmployeeNumber,
          completed: true, // 受注化済み
        });
      }
      if (so) {
        stages.sales_order.push({
          id: so.id,
          status: so.status,
          assigneeEmployeeNumber: so.salesPersonEmployeeNumber ?? so.inputPersonEmployeeNumber,
          // 追加注残なし(全明細の売上計上数量が受注数量以上)
          completed: so.status === "APPROVED" && isFullyFulfilled(soItemsBySo.get(so.id) ?? [], invoicedQtyByItem),
        });
      }
      for (const s of shipmentInstructionsBySo.get(root.id) ?? []) {
        stages.shipment_instruction.push({
          id: s.id,
          status: s.status,
          assigneeEmployeeNumber: null,
          completed: s.status === "FULFILLED",
        });
      }
      for (const s of shipmentsBySo.get(root.id) ?? []) {
        stages.item_shipment.push({
          id: s.id,
          status: s.status,
          assigneeEmployeeNumber: null,
          completed: s.status === "APPROVED",
        });
      }
      for (const inv of invoicesBySo.get(root.id) ?? []) {
        stages.sales_invoice.push({
          id: inv.id,
          status: inv.status,
          assigneeEmployeeNumber: inv.salesPersonEmployeeNumber ?? inv.inputPersonEmployeeNumber,
          completed: inv.status === "APPROVED" && inv.billingStatus === "BILLED",
        });
        for (const item of billingIdsByInvoice.get(inv.id) ?? []) {
          const header = billingHeaderById.get(item.billingHeaderId);
          if (header) {
            stages.billing.push({
              id: header.id,
              status: header.status,
              assigneeEmployeeNumber: null,
              completed: header.reconciliationStatus === "RECONCILED",
            });
          }
        }
      }
      addPurchaseSide(stages, [...(requestIdsBySo.get(root.id) ?? [])], [...(directOrderIdsBySo.get(root.id) ?? [])]);
    } else if (root.kind === "purchase_request") {
      const req = requestById.get(root.id);
      partnerId = req?.partnerId ?? null;
      title = req?.title ?? null;
      projectId = req?.projectId ?? null;
      addPurchaseSide(stages, [root.id], []);
    } else {
      const order = orderById.get(root.id);
      partnerId = order?.partnerId ?? null;
      title = order?.title ?? null;
      projectId = order?.projectId ?? null;
      addPurchaseSide(stages, [], [root.id]);
    }

    for (const key of PROGRESS_STAGE_KEYS) stages[key] = uniqueById(stages[key]);
    rawRows.push({ root, partnerId, title, projectId, stages });
  }

  // 伝票の画面で手動設定された完了/進行中(工程キー+伝票ID)。進捗確認は表示のみで、設定は各伝票の画面から行う
  const allRawDocs = rawRows.flatMap((r) => PROGRESS_STAGE_KEYS.flatMap((k) => r.stages[k]));
  const overrides = await repo.findDocumentOverrides(allRawDocs.map((d) => d.id));
  const docOverride = new Map(overrides.map((o) => [`${o.stageKey}::${o.documentId}`, o.forcedState]));

  return rawRows.map(({ root, partnerId, title, projectId, stages }): ProgressCase => {
    const completion = Object.fromEntries(
      PROGRESS_STAGE_KEYS.map((key) => [
        key,
        stages[key].map((d) => applyCompletionOverride(docOverride.get(`${key}::${d.id}`), d.completed)),
      ]),
    ) as ProgressCase["completion"];
    const stageStatuses = Object.fromEntries(
      PROGRESS_STAGE_KEYS.map((key) => [key, computeStageStatus(completion[key])]),
    ) as Record<ProgressStageKey, ProgressStageStatus>;
    return {
      root,
      partnerId,
      title,
      projectId,
      stages,
      completion,
      stageStatuses,
      caseState: computeCaseState(stageStatuses),
    };
  });
}
