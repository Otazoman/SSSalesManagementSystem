import type { AdvanceDocumentSummary } from "../../../_shared/ui/AdvanceTransactionField";
import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import {
  PurchaseOrderRecord,
  PurchaseOrderItemRecord,
  PurchaseOrderAttachment,
  PurchaseOrderPrefillData,
  DeliveryDateReflection,
} from "../_types";
import { useDocumentAttachmentRows } from "../../../_shared/documents/use-document-attachment-rows";
import { todayJst } from "shared/date/jst-date";
import type { ApplicantDepartmentOption } from "../../../types";

export function usePurchaseOrderForm({
  currentUserEmployeeNumber,
  isPurchaseOrderWfEnabled,
  applicantDepartments = [],
}: {
  currentUserEmployeeNumber?: string;
  isPurchaseOrderWfEnabled: boolean;
  applicantDepartments?: ApplicantDepartmentOption[];
}) {
  const [viewMode, setViewMode] = useState<"LIST" | "FORM">("LIST");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingStatus, setEditingStatus] = useState<string | null>(null);
  // BUG-158: 承認待ちの変更申請があるか(詳細の応答から。新規の時は false)
  const [hasPendingUpdateRequest, setHasPendingUpdateRequest] = useState(false);

  const [showRequisitionPicker, setShowRequisitionPicker] = useState(false);
  // Item9設計確定: 承認機能が無効な場合、購買申請を経由せず受注欠品から直接発注を作成できるようにする
  const [showSalesOrderShortagePicker, setShowSalesOrderShortagePicker] = useState(false);
  // J-2-g: 上記と同じ方針(承認機能が無効な場合、購買申請を経由せず直接発注を作成できる)を
  // 「過去の発注から再発注」「発注点/安全在庫割れ品目から」の2ルートにも展開する
  const [showOrderReorderPicker, setShowOrderReorderPicker] = useState(false);
  const [showReorderSuggestionPicker, setShowReorderSuggestionPicker] = useState(false);

  const [title, setTitle] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [requestId, setRequestId] = useState<string | null>(null);
  const [orderDate, setOrderDate] = useState(() => todayJst());
  const [projectId, setProjectId] = useState("");
  // REQ-005: 直送(仕入先から得意先へ直接納品)の指定と、直送する受注。受注から作成した時に設定する
  const [isDirectShipment, setIsDirectShipment] = useState(false);
  const [directSalesOrderId, setDirectSalesOrderId] = useState<string | null>(null);
  const [memo, setMemo] = useState("");
  const [items, setItems] = useState<PurchaseOrderItemRecord[]>([]);
  const [purchasePersonEmployeeNumber, setPurchasePersonEmployeeNumber] = useState("");
  const [inputPersonEmployeeNumber, setInputPersonEmployeeNumber] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [companyDepartment, setCompanyDepartment] = useState("");
  const [companyAddress, setCompanyAddress] = useState("");
  const [companyTel, setCompanyTel] = useState("");
  const [companyFax, setCompanyFax] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");
  const [deliveryPlace, setDeliveryPlace] = useState("");
  // REQ-009: 納品場所の所在地
  const [deliveryPlaceAddress, setDeliveryPlaceAddress] = useState("");
  const [deliveryLocationId, setDeliveryLocationId] = useState("");
  const [deliveryWarehouseId, setDeliveryWarehouseId] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("");
  const [isPaid, setIsPaid] = useState(false);
  // REQ-030 手順5: 取引区分(通常/前払)
  const [transactionType, setTransactionType] = useState<"NORMAL" | "ADVANCE">("NORMAL");
  // REQ-030 手順6: 保存済みの取引区分と、前払の支払(発注の詳細の値)
  const [savedTransactionType, setSavedTransactionType] = useState<"NORMAL" | "ADVANCE" | null>(null);
  const [advancePayment, setAdvancePayment] = useState<AdvanceDocumentSummary | null>(null);
  const [paidAt, setPaidAt] = useState("");
  // 新規要望(2026-10-18): 回答納期の受注納期への反映方法(保存のたびに指定、既定は「反映しない」)
  const [deliveryDateReflection, setDeliveryDateReflection] = useState<DeliveryDateReflection>({
    mode: "NONE",
    addDays: 0,
  });
  const {
    attachments,
    setAttachments,
    selectedFiles,
    setSelectedFiles,
    handleAddAttachmentRow,
    handleRemoveAttachmentRow,
    handleFileSelection,
    handleAttachmentFileNameChange,
    handleAttachmentExternalUrlChange,
  } = useDocumentAttachmentRows<PurchaseOrderAttachment>();

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 申請部署(複数部門所属時の承認ルート用)。未選択(null)の時は所属部門の先頭を使う(購買申請・見積と同じ既定値)。
  // applicantDepartmentsは非同期に取得されるため、既定値は描画時に決める(effectでsetStateしない)
  const [selectedApplicantDepartmentId, setApplicantDepartmentSurrogateId] = useState<string | null>(null);
  const applicantDepartmentSurrogateId = selectedApplicantDepartmentId ?? applicantDepartments[0]?.surrogateId ?? null;

  // currentUserEmployeeNumberは非同期に取得されるため、購買申請と同じ反映漏れ対策
  useEffect(() => {
    if (!currentUserEmployeeNumber || editingId) return;
    setPurchasePersonEmployeeNumber((prev) => prev || currentUserEmployeeNumber);
    setInputPersonEmployeeNumber((prev) => prev || currentUserEmployeeNumber);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserEmployeeNumber]);

  const handleClearForm = useCallback(() => {
    setEditingId(null);
    setEditingStatus(null);
    setHasPendingUpdateRequest(false);
    setTitle("");
    setPartnerId("");
    setRequestId(null);
    setOrderDate(todayJst());
    setProjectId("");
    setIsDirectShipment(false);
    setDirectSalesOrderId(null);
    setMemo("");
    setItems([]);
    setPurchasePersonEmployeeNumber(currentUserEmployeeNumber || "");
    setInputPersonEmployeeNumber(currentUserEmployeeNumber || "");
    setCompanyName("");
    setCompanyDepartment("");
    setCompanyAddress("");
    setCompanyTel("");
    setCompanyFax("");
    setDeliveryDate("");
    setDeliveryPlace("");
    setDeliveryPlaceAddress("");
    setDeliveryLocationId("");
    setDeliveryWarehouseId("");
    setPaymentTerms("");
    setIsPaid(false);
    setPaidAt("");
    setTransactionType("NORMAL");
    setSavedTransactionType(null);
    setAdvancePayment(null);
    setDeliveryDateReflection({ mode: "NONE", addDays: 0 });
    setAttachments([]);
    setSelectedFiles({});
    setError("");
  }, [currentUserEmployeeNumber, setAttachments, setSelectedFiles]);

  // REQ-008: 保存に成功した時の要約(仕入の画面と同じ SavedSummaryModal で出す)。閉じると null
  const [savedSummary, setSavedSummary] = useState<{ id: string; title: string; partnerName: string; totalAmount: number; status: string | null } | null>(null);

  // 一覧の検索結果(searchOrders)は明細を含まないため、必ず詳細取得(GET /api/purchase-orders/:id)
  // でヘッダー・明細・添付を取り直してからフォームへ反映する(sales/quotesのhandleOpenEditFormと同じ方針)。
  // 一覧の行データをそのまま使うと明細が空のままフォームが開き、上書き保存で明細が全消しされる
  const handleSelectEdit = useCallback(async (record: PurchaseOrderRecord) => {
    setError("");
    let detail: PurchaseOrderRecord;
    try {
      detail = await apiFetch<PurchaseOrderRecord>(`/api/purchase-orders/${record.id}`, {
        defaultErrorMessage: "発注詳細の取得に失敗しました",
      });
    } catch (err) {
      // 詳細取得に失敗した状態でフォームを開くと、明細が空のまま保存されて既存明細を失うため開かない
      setError(err instanceof Error ? err.message : "発注詳細の取得に失敗しました");
      return;
    }

    setEditingId(detail.id);
    setEditingStatus(detail.status);
    // BUG-158: 承認待ちの変更申請があるか
    setHasPendingUpdateRequest(detail.hasPendingUpdateRequest === true);
    setTitle(detail.title || "");
    setPartnerId(detail.partnerId || "");
    setRequestId(detail.requestId || null);
    setOrderDate(detail.orderDate ? detail.orderDate.split("T")[0] : todayJst());
    setProjectId(detail.projectId || "");
    setIsDirectShipment(detail.isDirectShipment === true);
    setDirectSalesOrderId(detail.directSalesOrderId || null);
    setMemo(detail.memo || "");
    setItems(detail.items || []);
    setPurchasePersonEmployeeNumber(detail.purchasePersonEmployeeNumber || "");
    setInputPersonEmployeeNumber(detail.inputPersonEmployeeNumber || "");
    setCompanyName(detail.companyName || "");
    setCompanyDepartment(detail.companyDepartment || "");
    setCompanyAddress(detail.companyAddress || "");
    setCompanyTel(detail.companyTel || "");
    setCompanyFax(detail.companyFax || "");
    setDeliveryDate(detail.deliveryDate || "");
    setDeliveryPlace(detail.deliveryPlace || "");
    setDeliveryPlaceAddress(detail.deliveryPlaceAddress || "");
    setDeliveryLocationId(detail.deliveryLocationId || "");
    setDeliveryWarehouseId(detail.deliveryWarehouseId || "");
    setPaymentTerms(detail.paymentTerms || "");
    setIsPaid(detail.isPaid || false);
    setTransactionType(detail.transactionType === "ADVANCE" ? "ADVANCE" : "NORMAL");
    setSavedTransactionType(detail.transactionType === "ADVANCE" ? "ADVANCE" : "NORMAL");
    setAdvancePayment(detail.advancePayment ?? null);
    setPaidAt(detail.paidAt ? detail.paidAt.split("T")[0] : "");
    setDeliveryDateReflection({ mode: "NONE", addDays: 0 });
    setAttachments(detail.attachments || []);
    setSelectedFiles({});
    setViewMode("FORM");
  }, [setAttachments, setSelectedFiles]);

  // 新規要望(2026-10-19): 過去の発注を複写して新規作成フォームを開く(受注の複写
  // sales/orders/_hooks/useOrderListActions.tsのhandleCopyToNewFormと同じ方針)。この時点ではDBに書き込まない。
  // 番号・ステータス・承認情報・購買申請とのつながり・添付・支払済・明細ID・受注明細/購買申請明細とのつながり・
  // 発注書印字納期・明細の希望納期/回答納期は引き継がない(入力担当者はログインユーザー、発注日は今日にする)。
  // 承認機能が有効な場合は購買申請からしか発注を作れないため複写させない(一覧のボタンも押せない)
  const handleCopyToNewForm = useCallback(
    async (record: PurchaseOrderRecord) => {
      if (isPurchaseOrderWfEnabled) {
        setError(
          "承認機能が有効な場合、発注は「購買申請から発注を作成」より承認済みの購買申請を選択して作成してください",
        );
        return;
      }
      setMessage("");
      let detail: PurchaseOrderRecord;
      try {
        detail = await apiFetch<PurchaseOrderRecord>(`/api/purchase-orders/${record.id}`, {
          defaultErrorMessage: "複写元の発注の取得に失敗しました",
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "複写元の発注の取得に失敗しました");
        return;
      }

      handleClearForm();
      setTitle(`${detail.title || ""}(コピー)`);
      setPartnerId(detail.partnerId || "");
      setProjectId(detail.projectId || "");
      setMemo(detail.memo || "");
      setItems(
        (detail.items || []).map((item) => ({
          ...item,
          id: undefined,
          purchaseRequestItemId: null,
          salesOrderItemId: null,
          requestedDeliveryDate: null,
          answeredDeliveryDate: null,
        })),
      );
      setPurchasePersonEmployeeNumber(detail.purchasePersonEmployeeNumber || "");
      setCompanyName(detail.companyName || "");
      setCompanyDepartment(detail.companyDepartment || "");
      setCompanyAddress(detail.companyAddress || "");
      setCompanyTel(detail.companyTel || "");
      setCompanyFax(detail.companyFax || "");
      setDeliveryPlace(detail.deliveryPlace || "");
      setDeliveryPlaceAddress(detail.deliveryPlaceAddress || "");
      setDeliveryLocationId(detail.deliveryLocationId || "");
      setDeliveryWarehouseId(detail.deliveryWarehouseId || "");
      setPaymentTerms(detail.paymentTerms || "");
      // REQ-030 手順5: 取引区分は複写する(前払の印は複写しない)
      setTransactionType(detail.transactionType === "ADVANCE" ? "ADVANCE" : "NORMAL");
      setViewMode("FORM");
      setMessage(`発注[${detail.id}]を複写しました。内容を確認して保存してください`);
    },
    [isPurchaseOrderWfEnabled, handleClearForm],
  );

  // sales/orders/_hooks/useOrderListActions.tsのhandlePrefillFromQuoteと同じ方針。
  // まだDBには一切書き込まず、フォームへ初期値を反映するだけ。
  // PurchaseRequisitionPickerModal(購買申請から)・SalesOrderShortagePickerModal(受注欠品から、
  // 承認機能OFF時のみ)の両方から共通で呼ばれる汎用prefillハンドラ
  const handlePrefillFromRequisition = useCallback(
    (data: PurchaseOrderPrefillData) => {
      handleClearForm();
      setTitle(data.title);
      setPartnerId(data.partnerId || "");
      setRequestId(data.requestId);
      setOrderDate(data.orderDate);
      setItems(data.items);
      // 追加要望対応: 購買申請・過去の発注からのプロジェクト引き継ぎ
      setProjectId(data.projectId || "");
      // REQ-005: 受注から作成した直送の指定・直送先(購買申請から作成した場合は購買申請の指定)
      setIsDirectShipment(data.isDirectShipment === true);
      setDirectSalesOrderId(data.isDirectShipment ? data.directSalesOrderId || null : null);
      if (data.deliveryPlace) setDeliveryPlace(data.deliveryPlace);
      if (data.deliveryPlaceAddress) setDeliveryPlaceAddress(data.deliveryPlaceAddress);
      setTransactionType(data.transactionType === "ADVANCE" ? "ADVANCE" : "NORMAL");
      setViewMode("FORM");
    },
    [handleClearForm],
  );

  const isApprovedEdit = editingStatus === "APPROVED" && isPurchaseOrderWfEnabled;
  const isLocked =
    isPurchaseOrderWfEnabled && (editingStatus === "PENDING_APPROVAL" || editingStatus === "PENDING_DELETION");

  return {
    viewMode,
    setViewMode,
    editingId,
    setEditingId,
    editingStatus,
    setEditingStatus,
    hasPendingUpdateRequest,
    setHasPendingUpdateRequest,
    showRequisitionPicker,
    setShowRequisitionPicker,
    showSalesOrderShortagePicker,
    setShowSalesOrderShortagePicker,
    showOrderReorderPicker,
    setShowOrderReorderPicker,
    showReorderSuggestionPicker,
    setShowReorderSuggestionPicker,
    title,
    setTitle,
    partnerId,
    setPartnerId,
    requestId,
    orderDate,
    setOrderDate,
    projectId,
    setProjectId,
    isDirectShipment,
    setIsDirectShipment,
    directSalesOrderId,
    memo,
    setMemo,
    items,
    setItems,
    purchasePersonEmployeeNumber,
    setPurchasePersonEmployeeNumber,
    inputPersonEmployeeNumber,
    setInputPersonEmployeeNumber,
    companyName,
    setCompanyName,
    companyDepartment,
    setCompanyDepartment,
    companyAddress,
    setCompanyAddress,
    companyTel,
    setCompanyTel,
    companyFax,
    setCompanyFax,
    deliveryDate,
    setDeliveryDate,
    deliveryPlace,
    setDeliveryPlace,
    deliveryPlaceAddress,
    setDeliveryPlaceAddress,
    deliveryLocationId,
    setDeliveryLocationId,
    deliveryWarehouseId,
    setDeliveryWarehouseId,
    paymentTerms,
    setPaymentTerms,
    isPaid,
    setIsPaid,
    paidAt,
    setPaidAt,
    transactionType,
    setTransactionType,
    savedTransactionType,
    advancePayment,
    setAdvancePayment,
    deliveryDateReflection,
    setDeliveryDateReflection,
    attachments,
    setAttachments,
    selectedFiles,
    setSelectedFiles,
    handleAddAttachmentRow,
    handleRemoveAttachmentRow,
    handleFileSelection,
    handleAttachmentFileNameChange,
    handleAttachmentExternalUrlChange,
    message,
    setMessage,
    error,
    setError,
    isSubmitting,
    setIsSubmitting,
    applicantDepartmentSurrogateId,
    setApplicantDepartmentSurrogateId,
    savedSummary,
    setSavedSummary,
    handleClearForm,
    handleSelectEdit,
    handleCopyToNewForm,
    handlePrefillFromRequisition,
    isApprovedEdit,
    isLocked,
  };
}

export type PurchaseOrderForm = ReturnType<typeof usePurchaseOrderForm>;
