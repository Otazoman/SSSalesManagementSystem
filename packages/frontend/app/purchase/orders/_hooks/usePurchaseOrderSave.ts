import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { PurchaseOrderRecord } from "../_types";
import { buildDocumentFormData } from "../../../_shared/documents/build-document-form-data";
import type { PurchaseOrderForm } from "./usePurchaseOrderForm";
import { requestMasterRowById } from "../../../_shared/hooks/master-row-batch";
import { PARTNER_BY_IDS_PATH } from "../../../_shared/hooks/use-master-names";
import type { PartnerListRow } from "../../../_shared/types/master-rows";
import type { PurchaseOrderList } from "./usePurchaseOrderList";
import type { PurchaseOrderLineItems } from "./usePurchaseOrderItems";

export function usePurchaseOrderSave({
  form,
  list,
  lineItems,
  isPurchaseOrderWfEnabled,
}: {
  form: PurchaseOrderForm;
  list: PurchaseOrderList;
  lineItems: PurchaseOrderLineItems;
  isPurchaseOrderWfEnabled: boolean;
}) {
  const {
    items,
    setItems,
    editingId,
    editingStatus,
    setEditingId,
    setEditingStatus,
    isApprovedEdit,
    title,
    partnerId,
    requestId,
    orderDate,
    projectId,
    isDirectShipment,
    directSalesOrderId,
    purchasePersonEmployeeNumber,
    inputPersonEmployeeNumber,
    companyName,
    companyDepartment,
    companyAddress,
    companyTel,
    companyFax,
    deliveryDate,
    deliveryPlace,
    deliveryPlaceAddress,
    deliveryLocationId,
    deliveryWarehouseId,
    paymentTerms,
    isPaid,
    paidAt,
    transactionType,
    memo,
    attachments,
    selectedFiles,
    deliveryDateReflection,
    setDeliveryDateReflection,
    setMessage,
    setError,
    setIsSubmitting,
    applicantDepartmentSurrogateId,
    setViewMode,
    handleClearForm,
    setSavedSummary,
  } = form;
  const { syncOrders, filterStatus } = list;
  const { totalAmount, taxAmount } = lineItems;

  // 新規要望(2026-10-18): 反映指定をAPIへ送る形にする(反映しない場合はnull)
  const buildDeliveryDateReflectionPayload = () =>
    deliveryDateReflection.mode === "NONE"
      ? null
      : {
          mode: deliveryDateReflection.mode,
          addDays:
            deliveryDateReflection.mode === "ADD_DAYS"
              ? Math.max(0, Math.trunc(deliveryDateReflection.addDays || 0))
              : 0,
        };

  const buildOrderJson = () => ({
    id: editingId || undefined,
    title,
    partnerId: partnerId || null,
    requestId: requestId || null,
    orderDate,
    projectId: projectId || null,
    isDirectShipment,
    directSalesOrderId: isDirectShipment ? directSalesOrderId : null,
    purchasePersonEmployeeNumber: purchasePersonEmployeeNumber || null,
    inputPersonEmployeeNumber: inputPersonEmployeeNumber || null,
    companyName: companyName || null,
    companyDepartment: companyDepartment || null,
    companyAddress: companyAddress || null,
    companyTel: companyTel || null,
    companyFax: companyFax || null,
    deliveryDate: deliveryDate || null,
    deliveryPlace: deliveryPlace || null,
    deliveryPlaceAddress: deliveryPlaceAddress || null,
    deliveryLocationId: deliveryLocationId || null,
    deliveryWarehouseId: deliveryWarehouseId || null,
    paymentTerms: paymentTerms || null,
    isPaid,
    paidAt: paidAt || null,
    transactionType,
    totalAmount,
    taxAmount,
    memo: memo.trim() === "" ? null : memo,
    deliveryDateReflection: buildDeliveryDateReflectionPayload(),
    items: items.map((it) => ({
      // 明細ID。サーバー側で明細IDを保ったまま更新し、入庫・仕入・受注とのつながりを保つ(新しい明細は無視される)
      id: it.id ?? null,
      itemId: it.itemId,
      itemName: it.itemName || null,
      inputType: it.inputType || "MASTER",
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      unitCode: it.unitCode || null,
      taxCategoryCode: it.taxCategoryCode || null,
      memo: it.memo || null,
      purchaseRequestItemId: it.purchaseRequestItemId || null,
      // 新規要望(2026-10-18)の関連修正: 受注明細との紐付けを送っていなかったため、受注欠品から作成した
      // 発注を保存すると紐付けが失われていた(回答納期を受注へ反映するのに必要)
      salesOrderItemId: it.salesOrderItemId || null,
      requestedDeliveryDate: it.requestedDeliveryDate || null,
      answeredDeliveryDate: it.answeredDeliveryDate || null,
    })),
    attachments: attachments.map((att) => ({
      // 2026-10-18: 既存の添付のIDと種類を送り、サーバー側で行(ID・種類・登録者)を保ったまま更新させる
      // (送らないと保存のたびに添付IDが変わり、取引先へ送ったダウンロードリンクが無効になっていた)
      id: att.id ?? null,
      fileType: att.fileType || null,
      fileName: att.fileName,
      storageType: att.storageType,
      attachmentR2Path: att.attachmentR2Path || null,
      externalUrl: att.externalUrl || null,
    })),
  });

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError("");
    setMessage("");

    const hasInvalidItem = items.some((it) => !it.itemId || (it.inputType === "DIRECT" && !it.itemName));
    if (hasInvalidItem) {
      setError("品目(またはマスタ外品目の品目名)が未入力の明細行があります");
      return;
    }
    if (!partnerId) {
      setError("仕入先を選択してください");
      return;
    }
    if (isPurchaseOrderWfEnabled && !requestId && !editingId) {
      setError(
        "承認機能が有効な場合、発注は「購買申請から発注を作成」より承認済みの購買申請を選択して作成してください",
      );
      return;
    }

    setIsSubmitting(true);
    try {
      if (isApprovedEdit) {
        await apiFetch("/api/approvals/request-update", {
          method: "POST",
          json: {
            targetType: "purchase_orders",
            targetId: editingId,
            requestType: "UPDATE",
            payload: {
              header: {
                title,
                partnerId: partnerId || null,
                requestId: requestId || null,
                projectId: projectId || null,
                isDirectShipment,
                directSalesOrderId: isDirectShipment ? directSalesOrderId : null,
                purchasePersonEmployeeNumber: purchasePersonEmployeeNumber || null,
                inputPersonEmployeeNumber: inputPersonEmployeeNumber || null,
                companyName: companyName || null,
                companyDepartment: companyDepartment || null,
                companyAddress: companyAddress || null,
                companyTel: companyTel || null,
                companyFax: companyFax || null,
                deliveryDate: deliveryDate || null,
                deliveryPlace: deliveryPlace || null,
                deliveryPlaceAddress: deliveryPlaceAddress || null,
                deliveryLocationId: deliveryLocationId || null,
                deliveryWarehouseId: deliveryWarehouseId || null,
                paymentTerms: paymentTerms || null,
                isPaid,
                paidAt: paidAt || null,
                transactionType,
                totalAmount,
                taxAmount,
                memo: memo.trim() === "" ? null : memo,
                // 新規要望(2026-10-18): 変更が承認確定した時点で回答納期を受注へ反映する
                deliveryDateReflection: buildDeliveryDateReflectionPayload(),
              },
              items: items.map((it) => ({
                // 明細ID。承認確定時に明細IDを保ったまま更新するため送る(2026-10-18)
                id: it.id ?? null,
                itemId: it.itemId,
                itemName: it.itemName || null,
                inputType: it.inputType || "MASTER",
                quantity: it.quantity,
                unitPrice: it.unitPrice,
                unitCode: it.unitCode || null,
                taxCategoryCode: it.taxCategoryCode || null,
                memo: it.memo || null,
                // 新規要望(2026-10-18)の関連修正: 承認確定時に明細を入れ替えるため、購買申請・受注との
                // 紐付けと納期も送る(送らないと承認確定で紐付けが失われる)
                purchaseRequestItemId: it.purchaseRequestItemId || null,
                salesOrderItemId: it.salesOrderItemId || null,
                requestedDeliveryDate: it.requestedDeliveryDate || null,
                answeredDeliveryDate: it.answeredDeliveryDate || null,
              })),
            },
            comment: `発注[${editingId}]の変更申請`,
          },
          defaultErrorMessage: "変更の申請に失敗しました",
        });
        setMessage("発注の変更を申請しました");
        setViewMode("LIST");
        handleClearForm();
        void syncOrders(filterStatus);
        return;
      }

      const formData = buildDocumentFormData("orderData", buildOrderJson(), selectedFiles);

      const url = editingId ? `/api/purchase-orders/${editingId}` : "/api/purchase-orders/register";
      const data = await apiFetch<{ id?: string; message?: string }>(url, {
        method: editingId ? "PUT" : "POST",
        body: formData,
        defaultErrorMessage: "発注の保存に失敗しました",
      });

      // 新規要望(2026-10-18): 受注への納期反映の結果はサーバーのメッセージに含まれるため、反映を指定した場合はそちらを出す
      setMessage(
        deliveryDateReflection.mode !== "NONE" && data.message
          ? data.message
          : editingId
            ? "発注を更新しました"
            : "発注を新規登録しました",
      );
      if (!editingId && data.id) {
        setEditingId(data.id);
        setEditingStatus("DRAFT");
      }
      setDeliveryDateReflection({ mode: "NONE", addDays: 0 });
      // 新規要望(2026-10-18): 追加した行の明細IDはサーバー側で採番されるため、続けて
      // 「納期のみ保存」ができるよう保存後の明細(ID込み)を取り直す
      const savedId = editingId || data.id;
      if (savedId) {
        // 保存した取引先の名前だけを by-ids で読む(PERF-13)
        const savedPartner = partnerId
          ? await requestMasterRowById<PartnerListRow>(PARTNER_BY_IDS_PATH, partnerId).catch(() => null)
          : null;
        setSavedSummary({
          id: savedId,
          title: title || "(件名なし)",
          partnerName: savedPartner?.name ?? partnerId ?? "(未設定)",
          totalAmount: Number(totalAmount) || 0,
          // 新規登録はBackendで必ずDRAFT。更新は承認機能の有無に関わらず既存のステータスが保たれる(画面のステータス)
          status: editingId ? editingStatus : "DRAFT",
        });
        try {
          const saved = await apiFetch<PurchaseOrderRecord>(`/api/purchase-orders/${savedId}`);
          setItems(saved.items || []);
        } catch {
          // 取り直しに失敗しても保存自体は完了しているため、画面はそのままにする
        }
      }
      void syncOrders(filterStatus);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // 新規要望(2026-10-18): 明細の希望納期・回答納期のみを保存する(承認済みでも変更申請不要)。
  // 金額・数量等の他の変更はここでは保存されない(通常の保存/変更申請で行う)
  const handleSaveDeliveryDatesOnly = async () => {
    if (!editingId) return;
    setError("");
    setMessage("");
    if (items.some((it) => !it.id)) {
      setError(
        "保存されていない明細行があります。納期のみ保存は保存済みの明細が対象です(行の追加は通常の保存で行ってください)",
      );
      return;
    }
    setIsSubmitting(true);
    try {
      const data = await apiFetch<{ message?: string }>(`/api/purchase-orders/${editingId}/delivery-dates`, {
        method: "PUT",
        json: {
          items: items.map((it) => ({
            id: it.id,
            requestedDeliveryDate: it.requestedDeliveryDate || null,
            answeredDeliveryDate: it.answeredDeliveryDate || null,
          })),
          deliveryDateReflection: buildDeliveryDateReflectionPayload(),
        },
        defaultErrorMessage: "納期の保存に失敗しました",
      });
      setMessage(data.message || "納期を保存しました");
      setDeliveryDateReflection({ mode: "NONE", addDays: 0 });
      void syncOrders(filterStatus);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitForApproval = async () => {
    if (!editingId) return;
    setIsSubmitting(true);
    setError("");
    try {
      const data = await apiFetch<{ message?: string }>(`/api/purchase-orders/${editingId}/submit-for-approval`, {
        method: "POST",
        json: { applicantDepartmentSurrogateId: applicantDepartmentSurrogateId || null },
        defaultErrorMessage: "承認申請に失敗しました",
      });
      setMessage(data.message || "承認を申請しました");
      setViewMode("LIST");
      handleClearForm();
      void syncOrders(filterStatus);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteLink = async (record: PurchaseOrderRecord) => {
    setIsSubmitting(true);
    setError("");
    try {
      const data = await apiFetch<{ message?: string }>(`/api/purchase-orders/${record.id}/request-deletion`, {
        method: "POST",
        defaultErrorMessage: "削除処理に失敗しました",
      });
      setMessage(data.message || "削除処理が完了しました");
      void syncOrders(filterStatus);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return {
    handleSubmit,
    handleSaveDeliveryDatesOnly,
    handleSubmitForApproval,
    handleDeleteLink,
  };
}
