import { useState } from "react";
import type {
  PurchaseRecognitionRecord,
  PurchaseRecognitionItem,
  PurchaseRecognitionAttachment,
} from "../_types";

// 仕入フォームの画面の状態(ヘッダ項目・会社情報・明細・添付・ピッカーの開閉)。更新は各役割のフックが行う
export function usePurchaseRecognitionFormState() {
  const [recognitionTitle, setRecognitionTitle] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [orderId, setOrderId] = useState<string>("");
  const [recognitionDate, setRecognitionDate] = useState("");
  const [status, setStatus] = useState<PurchaseRecognitionRecord["status"]>("DRAFT");
  // BUG-158: 承認待ちの変更申請があるか(詳細の応答から。新規・赤伝・複写の時は false)
  const [hasPendingUpdateRequest, setHasPendingUpdateRequest] = useState(false);
  const [documentType, setDocumentType] =
    useState<PurchaseRecognitionRecord["documentType"]>("PURCHASE");
  const [originalRecognitionId, setOriginalRecognitionId] = useState<string>("");
  const [purchasePersonEmployeeNumber, setPurchasePersonEmployeeNumber] = useState("");
  const [purchasePersonDepartment, setPurchasePersonDepartment] = useState("");
  const [inputPersonEmployeeNumber, setInputPersonEmployeeNumber] = useState("");
  const [memo, setMemo] = useState("");
  // 追加要望: プロジェクト。発注からそのまま引き継ぐ。発注に依存しない単独仕入は手動選択できる
  const [projectId, setProjectId] = useState("");
  // L-1-b: この仕入の対象となる検収記録(入庫)のid(任意。二重支払の警告用の紐づけ)
  const [receiptIds, setReceiptIds] = useState<string[]>([]);

  const [companyName, setCompanyName] = useState("");
  const [companyAddress, setCompanyAddress] = useState("");
  const [companyTel, setCompanyTel] = useState("");
  const [companyFax, setCompanyFax] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("貴社お支払基準に準拠");

  const [items, setItems] = useState<PurchaseRecognitionItem[]>([]);
  const [attachments, setAttachments] = useState<PurchaseRecognitionAttachment[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<{ [key: string]: File }>({});

  // Item10: 「発注から選択」ピッカーの状態
  const [showOrderPicker, setShowOrderPicker] = useState(false);

  return {
    recognitionTitle, setRecognitionTitle,
    partnerId, setPartnerId,
    orderId, setOrderId,
    recognitionDate, setRecognitionDate,
    status, setStatus,
    hasPendingUpdateRequest, setHasPendingUpdateRequest,
    documentType, setDocumentType,
    originalRecognitionId, setOriginalRecognitionId,
    purchasePersonEmployeeNumber, setPurchasePersonEmployeeNumber,
    purchasePersonDepartment, setPurchasePersonDepartment,
    inputPersonEmployeeNumber, setInputPersonEmployeeNumber,
    memo, setMemo,
    projectId, setProjectId,
    receiptIds, setReceiptIds,
    companyName, setCompanyName,
    companyAddress, setCompanyAddress,
    companyTel, setCompanyTel,
    companyFax, setCompanyFax,
    paymentTerms, setPaymentTerms,
    items, setItems,
    attachments, setAttachments,
    selectedFiles, setSelectedFiles,
    showOrderPicker, setShowOrderPicker,
  };
}
