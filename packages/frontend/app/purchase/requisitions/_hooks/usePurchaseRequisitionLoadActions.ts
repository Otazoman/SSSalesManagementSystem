import { useState, useCallback } from "react";
import type { Dispatch, SetStateAction } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import type {
  PurchaseRequisitionRecord,
  PurchaseRequisitionItemRecord,
  PurchaseRequisitionPrefillData,
} from "../_types";
import type { usePurchaseRequisitionForm } from "./usePurchaseRequisitionForm";
import type { usePurchaseRequisitionItems } from "./usePurchaseRequisitionItems";

// 一覧からの「内容確認」「編集」「コピーして下書き作成」と、起票トリガーからのプレフィル
export function usePurchaseRequisitionLoadActions({
  form,
  items,
  setError,
}: {
  form: ReturnType<typeof usePurchaseRequisitionForm>;
  items: ReturnType<typeof usePurchaseRequisitionItems>;
  setError: Dispatch<SetStateAction<string>>;
}) {
  const {
    setEditingId,
    setEditingStatus,
    setHasPendingUpdateRequest,
    setTitle,
    setDepartmentSurrogateId,
    setRequestType,
    setMemo,
    setPartnerId,
    setPartnerName,
    setPartnerInputType,
    setProjectId,
    setIsDirectShipment,
    setDirectSalesOrderId,
    setApplicantId,
    setInputPersonEmployeeNumber,
    setAttachments,
    setSelectedFiles,
    setViewMode,
    handleClearForm,
  } = form;
  const { setItems } = items;

  // BUG-099: 一覧の「内容確認」。一覧の行は明細を含まないため、詳細を取得してから参照用パネルに出す
  const [previewRequisition, setPreviewRequisition] = useState<PurchaseRequisitionRecord | null>(null);
  const handleOpenPreview = useCallback(async (record: PurchaseRequisitionRecord) => {
    setError("");
    try {
      setPreviewRequisition(
        await apiFetch<PurchaseRequisitionRecord>(`/api/purchase-requisitions/${record.id}`, {
          defaultErrorMessage: "購買申請詳細の取得に失敗しました",
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "購買申請詳細の取得に失敗しました");
    }
  }, [setError]);

  // 一覧の検索結果(searchRequisitions)は明細を含まないため、必ず詳細取得
  // (GET /api/purchase-requisitions/:id)でヘッダー・明細・添付を取り直してからフォームへ反映する。
  // 一覧の行データをそのまま使うと明細が空のままフォームが開き、上書き保存で明細が全消しされる
  const handleSelectEdit = useCallback(async (record: PurchaseRequisitionRecord) => {
    setError("");
    let detail: PurchaseRequisitionRecord;
    try {
      detail = await apiFetch<PurchaseRequisitionRecord>(
        `/api/purchase-requisitions/${record.id}`,
        { defaultErrorMessage: "購買申請詳細の取得に失敗しました" },
      );
    } catch (err) {
      // 詳細取得に失敗した状態でフォームを開くと、明細が空のまま保存されて既存明細を失うため開かない
      setError(err instanceof Error ? err.message : "購買申請詳細の取得に失敗しました");
      return;
    }

    setEditingId(detail.id);
    setEditingStatus(detail.status);
    // BUG-158: 承認待ちの変更申請があるか
    setHasPendingUpdateRequest(detail.hasPendingUpdateRequest === true);
    setTitle(detail.title);
    setDepartmentSurrogateId(detail.departmentSurrogateId);
    setRequestType(detail.requestType);
    setMemo(detail.memo || "");
    setItems(detail.items || []);
    setPartnerId(detail.partnerId || "");
    setPartnerName(detail.partnerName || "");
    setPartnerInputType(detail.partnerInputType || "MASTER");
    setProjectId(detail.projectId || "");
    setIsDirectShipment(detail.isDirectShipment === true);
    setDirectSalesOrderId(detail.directSalesOrderId || null);
    setApplicantId(detail.applicantId || "");
    setInputPersonEmployeeNumber(detail.inputPersonEmployeeNumber || "");
    setAttachments(detail.attachments || []);
    setSelectedFiles({});
    setViewMode("FORM");
  }, [
    setError,
    setEditingId,
    setEditingStatus,
    setHasPendingUpdateRequest,
    setTitle,
    setDepartmentSurrogateId,
    setRequestType,
    setMemo,
    setItems,
    setPartnerId,
    setPartnerName,
    setPartnerInputType,
    setProjectId,
    setIsDirectShipment,
    setDirectSalesOrderId,
    setApplicantId,
    setInputPersonEmployeeNumber,
    setAttachments,
    setSelectedFiles,
    setViewMode,
  ]);

  // Phase4: 起票トリガー②③・「コピーして下書き作成」共通。purchase/orders/_hooks/usePurchaseOrderOperations.ts
  // のhandlePrefillFromRequisitionと同じ方針。この時点ではDBに一切書き込まず、フォームへ初期値を反映するのみ
  // (確定は通常の保存操作/申請操作で行う)
  const applyPrefillData = useCallback(
    (data: PurchaseRequisitionPrefillData) => {
      handleClearForm();
      setTitle(data.title);
      setPartnerId(data.partnerId || "");
      setPartnerName(data.partnerName || "");
      setPartnerInputType(data.partnerInputType || "MASTER");
      setProjectId(data.projectId || "");
      setMemo(data.memo || "");
      setItems(data.items);
      setIsDirectShipment(data.isDirectShipment === true);
      setDirectSalesOrderId(data.isDirectShipment ? data.directSalesOrderId || null : null);
      setViewMode("FORM");
    },
    [
      handleClearForm,
      setTitle,
      setPartnerId,
      setPartnerName,
      setPartnerInputType,
      setProjectId,
      setMemo,
      setItems,
      setIsDirectShipment,
      setDirectSalesOrderId,
      setViewMode,
    ],
  );

  // 起票トリガー②: 受注の欠品明細から購買申請を起票する(SalesOrderPickerModal経由)
  const handlePrefillFromSalesOrder = useCallback(
    (data: PurchaseRequisitionPrefillData) => applyPrefillData(data),
    [applyPrefillData],
  );

  // 起票トリガー③: 過去の発注を選び直して再発注する(PurchaseOrderPickerModal経由)
  const handlePrefillFromPurchaseOrder = useCallback(
    (data: PurchaseRequisitionPrefillData) => applyPrefillData(data),
    [applyPrefillData],
  );

  // Item9 Phase7: 起票トリガー①(欠品自動提案②、発注点/安全在庫方式、ReorderSuggestionPickerModal経由)
  const handlePrefillFromReorderSuggestion = useCallback(
    (data: PurchaseRequisitionPrefillData) => applyPrefillData(data),
    [applyPrefillData],
  );

  // 「コピーして下書き作成」: 既存の購買申請(ステータス問わず)を別レコードとしてコピーする。
  // 一覧の検索結果(searchRequisitions)は明細を含まないため、明細のみ詳細取得で補う
  // (ヘッダー項目は一覧の行データで揃っているため再取得しない)
  const handleCopyToNewDraft = useCallback(
    async (record: PurchaseRequisitionRecord) => {
      setError("");
      try {
        const detail = await apiFetch<{ items?: PurchaseRequisitionItemRecord[] }>(
          `/api/purchase-requisitions/${record.id}`,
        );
        applyPrefillData({
          title: `${record.title}(コピー)`,
          partnerId: record.partnerId,
          partnerName: record.partnerName,
          partnerInputType: record.partnerInputType || "MASTER",
          projectId: record.projectId,
          memo: record.memo,
          items: (detail.items || []).map((it) => ({
            itemId: it.itemId,
            itemName: it.itemName,
            inputType: it.inputType || "MASTER",
            quantity: it.quantity,
            estimatedUnitPrice: it.estimatedUnitPrice,
            unitCode: it.unitCode,
            taxCategoryCode: it.taxCategoryCode,
            memo: it.memo,
            // コピー元の受注紐付けトレーサビリティは引き継がない(新規に独立した申請のため)
            salesOrderItemId: null,
          })),
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "購買申請明細の取得に失敗しました");
      }
    },
    [applyPrefillData, setError],
  );

  return {
    previewRequisition,
    setPreviewRequisition,
    handleOpenPreview,
    handleSelectEdit,
    handlePrefillFromSalesOrder,
    handlePrefillFromPurchaseOrder,
    handlePrefillFromReorderSuggestion,
    handleCopyToNewDraft,
  };
}
