import { useState, useEffect, useCallback } from "react";
import type { Dispatch, SetStateAction } from "react";
import type {
  PurchaseRequisitionCategory,
  PurchaseRequisitionAttachment,
  PurchaseRequisitionItemRecord,
} from "../_types";
import type { ApplicantDepartmentOption } from "../../../types";
import { useDocumentAttachmentRows } from "../../../_shared/documents/use-document-attachment-rows";

// 購買申請フォームのヘッダ項目・添付・申請者/入力者の状態と、フォームの初期化(handleClearForm)
export function usePurchaseRequisitionForm({
  departments,
  currentUserEmployeeNumber,
  setError,
}: {
  departments: ApplicantDepartmentOption[];
  // Item7残課題(見積へも展開)と同じ、申請者/入力者欄の新規作成時の既定値
  currentUserEmployeeNumber?: string;
  setError: Dispatch<SetStateAction<string>>;
}) {
  // 見積(useQuoteListActions.ts)と同じ「LIST/FORM完全切替」パターン
  // 明細(items)の編集ロジックは usePurchaseRequisitionItems、ここは状態の保持とフォームの初期化
  const [items, setItems] = useState<PurchaseRequisitionItemRecord[]>([]);
  const [viewMode, setViewMode] = useState<"LIST" | "FORM">("LIST");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingStatus, setEditingStatus] = useState<string | null>(null);
  // BUG-158: 承認待ちの変更申請があるか(詳細の応答から。新規・複写の時は false)
  const [hasPendingUpdateRequest, setHasPendingUpdateRequest] = useState(false);

  const [title, setTitle] = useState("");
  const [departmentSurrogateId, setDepartmentSurrogateId] = useState("");
  const [requestType, setRequestType] = useState<PurchaseRequisitionCategory>("ONE_TIME");
  const [memo, setMemo] = useState("");
  // Phase3フォローアップ: 仕入先(マスタ選択/手入力両対応、品目と同じパターン)
  const [partnerId, setPartnerId] = useState("");
  const [partnerName, setPartnerName] = useState("");
  const [partnerInputType, setPartnerInputType] = useState<"MASTER" | "DIRECT">("MASTER");
  // Phase3フォローアップ: 見積との項目整合。勘定科目はヘッダー1件につき1つ
  const [projectId, setProjectId] = useState("");
  // REQ-005: 直送の指定と、直送する受注。受注から作成した時に設定し、発注を作る時に引き継ぐ
  const [isDirectShipment, setIsDirectShipment] = useState(false);
  const [directSalesOrderId, setDirectSalesOrderId] = useState<string | null>(null);
  // 見積のsalesPersonEmployeeNumber/inputPersonEmployeeNumberと同じ2担当者分離
  const [applicantId, setApplicantId] = useState("");
  const [inputPersonEmployeeNumber, setInputPersonEmployeeNumber] = useState("");

  // Phase3フォローアップ: 添付ファイル(R2/共有リンク両対応、quote_attachmentsと同じ行配列モデル)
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
  } = useDocumentAttachmentRows<PurchaseRequisitionAttachment>();

  const [applicantDepartmentSurrogateId, setApplicantDepartmentSurrogateId] = useState<
    string | null
  >(null);

  // departmentsはusePagePermissions()から非同期に取得されるため、useState初期値の反映漏れ対策
  // (追加要望F実装時に発見した既存パターン、受注/購買申請とも同じ対策を踏襲)
  useEffect(() => {
    if (applicantDepartmentSurrogateId === null && departments.length > 0) {
      setApplicantDepartmentSurrogateId(departments[0].surrogateId);
      if (!departmentSurrogateId) {
        setDepartmentSurrogateId(departments[0].surrogateId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [departments]);

  // currentUserEmployeeNumberも非同期に取得されるため、departmentsと同じ反映漏れ対策
  // (新規作成時の申請者/入力者の既定値。ユーザーが既に選択済みの値は上書きしない)
  useEffect(() => {
    if (!currentUserEmployeeNumber || editingId) return;
    setApplicantId((prev) => prev || currentUserEmployeeNumber);
    setInputPersonEmployeeNumber((prev) => prev || currentUserEmployeeNumber);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserEmployeeNumber]);

  const handleClearForm = useCallback(() => {
    setEditingId(null);
    setEditingStatus(null);
    setHasPendingUpdateRequest(false);
    setTitle("");
    // REQ-027: 申請部署の初期値は申請者(ログインしているユーザー)の所属部署。選択肢の値は surrogateId のため id ではなく surrogateId を入れる
    setDepartmentSurrogateId(departments[0]?.surrogateId ?? "");
    setRequestType("ONE_TIME");
    setMemo("");
    setItems([]);
    setPartnerId("");
    setPartnerName("");
    setPartnerInputType("MASTER");
    setProjectId("");
    setIsDirectShipment(false);
    setDirectSalesOrderId(null);
    setApplicantId(currentUserEmployeeNumber || "");
    setInputPersonEmployeeNumber(currentUserEmployeeNumber || "");
    setAttachments([]);
    setSelectedFiles({});
    setError("");
  }, [departments, currentUserEmployeeNumber, setError, setAttachments, setSelectedFiles]);

  // 品目のonItemTypeChangeと同じ方針: 仕入先の形式(マスタ選択/手入力)切替時は
  // partnerId/partnerNameをクリアする(切替前の値を引きずらないため)
  const onPartnerTypeChange = useCallback((type: "MASTER" | "DIRECT") => {
    setPartnerInputType(type);
    setPartnerId("");
    setPartnerName("");
  }, []);

  return {
    items,
    setItems,
    viewMode,
    setViewMode,
    editingId,
    setEditingId,
    editingStatus,
    setEditingStatus,
    hasPendingUpdateRequest,
    setHasPendingUpdateRequest,
    title,
    setTitle,
    departmentSurrogateId,
    setDepartmentSurrogateId,
    requestType,
    setRequestType,
    memo,
    setMemo,
    partnerId,
    setPartnerId,
    partnerName,
    setPartnerName,
    partnerInputType,
    setPartnerInputType,
    projectId,
    setProjectId,
    isDirectShipment,
    setIsDirectShipment,
    directSalesOrderId,
    setDirectSalesOrderId,
    applicantId,
    setApplicantId,
    inputPersonEmployeeNumber,
    setInputPersonEmployeeNumber,
    attachments,
    setAttachments,
    handleAddAttachmentRow,
    handleRemoveAttachmentRow,
    handleFileSelection,
    handleAttachmentFileNameChange,
    handleAttachmentExternalUrlChange,
    selectedFiles,
    setSelectedFiles,
    applicantDepartmentSurrogateId,
    setApplicantDepartmentSurrogateId,
    handleClearForm,
    onPartnerTypeChange,
  };
}
