import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { requestMasterRowById } from "../../../_shared/hooks/master-row-batch";
import { PARTNER_BY_IDS_PATH } from "../../../_shared/hooks/use-master-names";
import type { PartnerListRow } from "../../../_shared/types/master-rows";
import { buildDocumentFormData } from "../../../_shared/documents/build-document-form-data";
import type {
  PurchaseRequisitionRecord,
  PurchaseRequisitionItemRecord,
} from "../_types";
import type { usePurchaseRequisitionForm } from "./usePurchaseRequisitionForm";
import type { usePurchaseRequisitionItems } from "./usePurchaseRequisitionItems";
import type { usePurchaseRequisitionList } from "./usePurchaseRequisitionList";

// 購買申請の保存・承認申請(変更申請含む)・削除申請
export function usePurchaseRequisitionSaveActions({
  form,
  items: itemsState,
  list,
  isPurchaseRequisitionWfEnabled,
  setMessage,
  setError,
  setIsSubmitting,
}: {
  form: ReturnType<typeof usePurchaseRequisitionForm>;
  items: ReturnType<typeof usePurchaseRequisitionItems>;
  list: ReturnType<typeof usePurchaseRequisitionList>;
  isPurchaseRequisitionWfEnabled: boolean;
  setMessage: Dispatch<SetStateAction<string>>;
  setError: Dispatch<SetStateAction<string>>;
  setIsSubmitting: Dispatch<SetStateAction<boolean>>;
}) {
  const {
    editingId,
    editingStatus,
    title,
    departmentSurrogateId,
    requestType,
    partnerId,
    partnerName,
    partnerInputType,
    projectId,
    isDirectShipment,
    directSalesOrderId,
    applicantId,
    inputPersonEmployeeNumber,
    memo,
    attachments,
    selectedFiles,
    applicantDepartmentSurrogateId,
    setEditingId,
    setEditingStatus,
    setViewMode,
    handleClearForm,
  } = form;
  const { items, totalAmount, taxAmount, setItems } = itemsState;
  const { syncRequisitions, filterStatus } = list;

  // REQ-008: 保存に成功した時の要約(仕入の画面と同じ SavedSummaryModal で出す)。閉じると null
  const [savedSummary, setSavedSummary] = useState<{ id: string; title: string; partnerName: string; totalAmount: number; status: string | null } | null>(null);

  const isApprovedEdit = editingStatus === "APPROVED" && isPurchaseRequisitionWfEnabled;
  const isLocked =
    isPurchaseRequisitionWfEnabled &&
    (editingStatus === "PENDING_APPROVAL" || editingStatus === "PENDING_DELETION");

  // REQ-019: 保存する仕入先名はマスタの名称(選んだ1件を by-ids で読む・PERF-13)。読めなければ ""
  const resolveSupplierName = async (id: string): Promise<string> => {
    if (!id) return "";
    const row = await requestMasterRowById<PartnerListRow>(PARTNER_BY_IDS_PATH, id).catch(() => null);
    return row?.name ?? "";
  };

  const buildRequisitionJson = (supplierName: string) => ({
    id: editingId || undefined,
    title,
    departmentSurrogateId,
    requestType,
    partnerId: partnerId || null,
    partnerName: supplierName || partnerName || null,
    partnerInputType: "MASTER" as const,
    projectId: projectId || null,
    isDirectShipment,
    directSalesOrderId: isDirectShipment ? directSalesOrderId : null,
    applicantId: applicantId || null,
    inputPersonEmployeeNumber: inputPersonEmployeeNumber || null,
    totalAmount,
    taxAmount,
    memo: memo.trim() === "" ? null : memo,
    items: items.map((it) => ({
      // 2026-10-18(BUG-069): 明細ID。サーバー側で明細IDを保ったまま更新し、発注とのつながりを保つ(新しい明細は無視される)
      id: it.id ?? null,
      itemId: it.itemId,
      itemName: it.itemName || null,
      inputType: it.inputType || "MASTER",
      quantity: it.quantity,
      estimatedUnitPrice: it.estimatedUnitPrice,
      unitCode: it.unitCode || null,
      taxCategoryCode: it.taxCategoryCode || null,
      memo: it.memo || null,
      // 2026-10-18(BUG-069の関連修正): 受注明細とのつながりを送っていなかったため、受注欠品から作った
      // 購買申請を保存するとつながりが失われていた(発注の回答納期を受注へ反映するのに必要)
      salesOrderItemId: it.salesOrderItemId || null,
    })),
    attachments: attachments.map((att) => ({
      // 2026-10-18(BUG-068): 既存の添付のID。サーバー側で行(ID・登録者・登録日時)を保ったまま更新させる
      id: att.id ?? null,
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

    const hasInvalidItem = items.some(
      (it) => !it.itemId || (it.inputType === "DIRECT" && !it.itemName),
    );
    if (hasInvalidItem) {
      setError("品目(またはマスタ外品目の品目名)が未入力の明細行があります");
      return;
    }
    if (!departmentSurrogateId) {
      setError("申請部署(所属部署)を選択してください");
      return;
    }
    // REQ-019: 仕入先はマスタからの選択だけ(以前の自由入力で保存した申請も、保存する時はマスタから選び直す)
    if (!partnerId) {
      setError("仕入先をマスタから選択してください");
      return;
    }
    if (!projectId) {
      setError("勘定科目を選択してください");
      return;
    }

    setIsSubmitting(true);
    try {
      const supplierName = await resolveSupplierName(partnerId);
      if (isApprovedEdit) {
        await apiFetch("/api/approvals/request-update", {
          method: "POST",
          json: {
            targetType: "purchase_requisitions",
            targetId: editingId,
            requestType: "UPDATE",
            payload: {
              header: {
                title,
                departmentSurrogateId,
                requestType,
                partnerId: partnerId || null,
                partnerName: supplierName || partnerName || null,
                partnerInputType: "MASTER",
                projectId: projectId || null,
                isDirectShipment,
                directSalesOrderId: isDirectShipment ? directSalesOrderId : null,
                applicantId: applicantId || null,
                inputPersonEmployeeNumber: inputPersonEmployeeNumber || null,
                totalAmount,
                taxAmount,
                memo: memo.trim() === "" ? null : memo,
              },
              items: items.map((it) => ({
                // 2026-10-18(BUG-069): 承認確定時に明細IDを保ったまま更新するため、明細IDと受注とのつながりも送る
                id: it.id ?? null,
                itemId: it.itemId,
                itemName: it.itemName || null,
                inputType: it.inputType || "MASTER",
                quantity: it.quantity,
                estimatedUnitPrice: it.estimatedUnitPrice,
                unitCode: it.unitCode || null,
                taxCategoryCode: it.taxCategoryCode || null,
                memo: it.memo || null,
                salesOrderItemId: it.salesOrderItemId || null,
              })),
            },
            applicantDepartmentSurrogateId,
            comment: `購買申請[${editingId}]の変更申請`,
          },
          defaultErrorMessage: "変更の申請に失敗しました",
        });
        setMessage("購買申請の変更を申請しました");
        setViewMode("LIST");
        handleClearForm();
        void syncRequisitions(filterStatus);
        return;
      }

      const formData = buildDocumentFormData("requisitionData", buildRequisitionJson(supplierName), selectedFiles);

      const url = editingId
        ? `/api/purchase-requisitions/${editingId}`
        : "/api/purchase-requisitions/register";
      const data = await apiFetch<{ id?: string }>(url, {
        method: editingId ? "PUT" : "POST",
        body: formData,
        defaultErrorMessage: "購買申請の保存に失敗しました",
      });

      setMessage(editingId ? "購買申請を更新しました" : "購買申請を新規登録しました");
      if (!editingId && data.id) {
        setEditingId(data.id);
        setEditingStatus("DRAFT");
      }
      // 2026-10-18(BUG-069): 追加した行の明細IDはサーバー側で採番されるため、続けて保存しても
      // 同じ明細として更新されるよう、保存後の明細(ID込み)を取り直す
      const savedId = editingId || data.id;
      if (savedId) {
        const summaryPartnerName =
          partnerInputType === "DIRECT"
            ? partnerName
            : (supplierName || partnerName);
        setSavedSummary({
          id: savedId,
          title: title || "(件名なし)",
          partnerName: summaryPartnerName || "(未設定)",
          totalAmount: Number(totalAmount) || 0,
          // 新規登録はBackendで必ずDRAFT。更新は承認機能の有無に関わらず既存のステータスが保たれる(画面のステータス)
          status: editingId ? editingStatus : "DRAFT",
        });
        try {
          const saved = await apiFetch<{ items?: PurchaseRequisitionItemRecord[] }>(
            `/api/purchase-requisitions/${savedId}`,
          );
          if (saved.items) setItems(saved.items);
        } catch {
          // 取り直しに失敗しても保存自体は完了しているため、画面はそのままにする
        }
      }
      void syncRequisitions(filterStatus);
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
      const data = await apiFetch<{ message?: string }>(
        `/api/purchase-requisitions/${editingId}/submit-for-approval`,
        {
          method: "POST",
          json: { applicantDepartmentSurrogateId: applicantDepartmentSurrogateId || null },
          defaultErrorMessage: "承認申請に失敗しました",
        },
      );
      setMessage(data.message || "承認を申請しました");
      setViewMode("LIST");
      handleClearForm();
      void syncRequisitions(filterStatus);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteLink = async (record: PurchaseRequisitionRecord) => {
    setIsSubmitting(true);
    setError("");
    try {
      const data = await apiFetch<{ message?: string }>(
        `/api/purchase-requisitions/${record.id}/request-deletion`,
        { method: "POST", defaultErrorMessage: "削除処理に失敗しました" },
      );
      setMessage(data.message || "削除処理が完了しました");
      void syncRequisitions(filterStatus);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return {
    savedSummary,
    setSavedSummary,
    isApprovedEdit,
    isLocked,
    handleSubmit,
    handleSubmitForApproval,
    handleDeleteLink,
  };
}
