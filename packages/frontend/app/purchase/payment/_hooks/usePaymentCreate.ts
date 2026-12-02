import { useState } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import {
  UnpaidPurchaseRecognition,
  CandidateItemReceipt,
} from "../_types";
import { todayJst } from "../../../_shared/jst-date";

// K-5-1: 検収から選択した際の選択行(発注非依存の検収はamount/taxAmountを画面側で入力する)
export interface ItemReceiptSelectionForm {
  id: string;
  amount: string;
  taxAmount: string;
  requiresManualAmount: boolean;
}

// K-5-3: 完全手動入力の明細行(入力中は文字列で保持し、送信時に数値変換する)
export interface ManualPaymentItemForm {
  itemName: string;
  amount: string;
  taxAmount: string;
}

interface CreatePaymentForm {
  partnerId: string;
  mode: "PER_TRANSACTION" | "PERIODIC";
  paymentDate: string;
  periodStart: string;
  periodEnd: string;
  title: string;
  memo: string;
  purchaseRecognitionIds: string[];
  itemReceiptSelections: ItemReceiptSelectionForm[];
  manualItems: ManualPaymentItemForm[];
}

const EMPTY_MANUAL_ITEM: ManualPaymentItemForm = {
  itemName: "",
  amount: "0",
  taxAmount: "0",
};

const INITIAL_CREATE_FORM: CreatePaymentForm = {
  partnerId: "",
  mode: "PER_TRANSACTION",
  paymentDate: todayJst(),
  periodStart: "",
  periodEnd: "",
  title: "",
  memo: "",
  purchaseRecognitionIds: [],
  itemReceiptSelections: [],
  manualItems: [],
};

interface UsePaymentCreateProps {
  setMessage: (msg: string) => void;
  setError: (msg: string) => void;
  refreshPayments: () => Promise<void>;
}

// 支払の作成モーダル(取引先・仕入/検収の候補・手動明細)の state と操作
export function usePaymentCreate({ setMessage, setError, refreshPayments }: UsePaymentCreateProps) {
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreatePaymentForm>(INITIAL_CREATE_FORM);
  const [candidateRecognitions, setCandidateRecognitions] = useState<UnpaidPurchaseRecognition[]>([]);
  const [candidateItemReceipts, setCandidateItemReceipts] = useState<CandidateItemReceipt[]>([]);

  // K-5-2: 支払モジュール側で発注の前払実績(isAdvancePrepaid)まで判定した候補一覧を返す
  // 専用エンドポイントに切り替え(汎用の/api/purchase-recognitionsは前払判定を持たないため)
  const fetchCandidateRecognitions = async (partnerId: string) => {
    if (!partnerId) {
      setCandidateRecognitions([]);
      return;
    }
    try {
      const data = await apiFetch<UnpaidPurchaseRecognition[]>(
        `/api/purchase-payments/candidate-recognitions?partnerId=${partnerId}`,
      );
      setCandidateRecognitions(data);
    } catch (err) {
      console.error("支払対象の仕入一覧取得に失敗しました", err);
      setCandidateRecognitions([]);
    }
  };

  // K-5-1: 「検収から選択」タブ用の候補一覧取得
  const fetchCandidateItemReceipts = async (partnerId: string) => {
    if (!partnerId) {
      setCandidateItemReceipts([]);
      return;
    }
    try {
      const data = await apiFetch<CandidateItemReceipt[]>(
        `/api/purchase-payments/candidate-item-receipts?partnerId=${partnerId}`,
      );
      setCandidateItemReceipts(data);
    } catch (err) {
      console.error("支払対象の検収記録一覧取得に失敗しました", err);
      setCandidateItemReceipts([]);
    }
  };

  const handleOpenCreateModal = () => {
    setCreateForm(INITIAL_CREATE_FORM);
    setCandidateRecognitions([]);
    setCandidateItemReceipts([]);
    setIsCreateModalOpen(true);
  };

  const handleCloseCreateModal = () => {
    setIsCreateModalOpen(false);
  };

  const handleCreateFormPartnerChange = (partnerId: string) => {
    setCreateForm((prev) => ({
      ...prev,
      partnerId,
      purchaseRecognitionIds: [],
      itemReceiptSelections: [],
      manualItems: [],
    }));
    void fetchCandidateRecognitions(partnerId);
    void fetchCandidateItemReceipts(partnerId);
  };

  const handleToggleCandidateRecognition = (id: string) => {
    setCreateForm((prev) => {
      const isSelected = prev.purchaseRecognitionIds.includes(id);
      if (prev.mode === "PER_TRANSACTION") {
        return {
          ...prev,
          purchaseRecognitionIds: isSelected ? [] : [id],
          itemReceiptSelections: isSelected ? prev.itemReceiptSelections : [],
          manualItems: isSelected ? prev.manualItems : [],
        };
      }
      return {
        ...prev,
        purchaseRecognitionIds: isSelected
          ? prev.purchaseRecognitionIds.filter((x) => x !== id)
          : [...prev.purchaseRecognitionIds, id],
      };
    });
  };

  // K-5-1: 検収記録の選択トグル(候補一覧の自動計算可否をそのままフォームへ引き継ぐ)
  const handleToggleCandidateItemReceipt = (candidate: CandidateItemReceipt) => {
    setCreateForm((prev) => {
      const isSelected = prev.itemReceiptSelections.some((s) => s.id === candidate.id);
      const newSelection: ItemReceiptSelectionForm = {
        id: candidate.id,
        amount: candidate.computedAmount != null ? String(candidate.computedAmount) : "0",
        taxAmount: candidate.computedTaxAmount != null ? String(candidate.computedTaxAmount) : "0",
        requiresManualAmount: candidate.requiresManualAmount,
      };
      if (prev.mode === "PER_TRANSACTION") {
        return {
          ...prev,
          itemReceiptSelections: isSelected ? [] : [newSelection],
          purchaseRecognitionIds: isSelected ? prev.purchaseRecognitionIds : [],
          manualItems: isSelected ? prev.manualItems : [],
        };
      }
      return {
        ...prev,
        itemReceiptSelections: isSelected
          ? prev.itemReceiptSelections.filter((s) => s.id !== candidate.id)
          : [...prev.itemReceiptSelections, newSelection],
      };
    });
  };

  // K-5-1: 発注非依存の検収記録の金額を画面側で直接入力する
  const handleItemReceiptAmountChange = (
    id: string,
    field: "amount" | "taxAmount",
    value: string,
  ) => {
    setCreateForm((prev) => ({
      ...prev,
      itemReceiptSelections: prev.itemReceiptSelections.map((s) =>
        s.id === id ? { ...s, [field]: value } : s,
      ),
    }));
  };

  // K-5-3: 完全手動入力の明細行編集
  const handleAddManualItem = () => {
    setCreateForm((prev) => ({
      ...prev,
      manualItems: [...prev.manualItems, { ...EMPTY_MANUAL_ITEM }],
      // PER_TRANSACTIONでは他の選択との排他(合計1件のみ)のため、追加時にクリアする
      purchaseRecognitionIds: prev.mode === "PER_TRANSACTION" ? [] : prev.purchaseRecognitionIds,
      itemReceiptSelections: prev.mode === "PER_TRANSACTION" ? [] : prev.itemReceiptSelections,
    }));
  };

  const handleRemoveManualItem = (index: number) => {
    setCreateForm((prev) => ({
      ...prev,
      manualItems: prev.manualItems.filter((_, i) => i !== index),
    }));
  };

  const handleManualItemChange = (
    index: number,
    field: keyof ManualPaymentItemForm,
    value: string,
  ) => {
    setCreateForm((prev) => ({
      ...prev,
      manualItems: prev.manualItems.map((item, i) => (i === index ? { ...item, [field]: value } : item)),
    }));
  };

  const handleSubmitCreatePayment = async () => {
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string; id?: string }>("/api/purchase-payments/register", {
        method: "POST",
        json: {
          partnerId: createForm.partnerId,
          mode: createForm.mode,
          paymentDate: createForm.paymentDate,
          periodStart: createForm.mode === "PERIODIC" ? createForm.periodStart : null,
          periodEnd: createForm.mode === "PERIODIC" ? createForm.periodEnd : null,
          title: createForm.title || null,
          memo: createForm.memo || null,
          purchaseRecognitionIds: createForm.purchaseRecognitionIds,
          itemReceipts: createForm.itemReceiptSelections.map((s) => ({
            id: s.id,
            amount: s.requiresManualAmount ? Number(s.amount) || 0 : undefined,
            taxAmount: s.requiresManualAmount ? Number(s.taxAmount) || 0 : undefined,
          })),
          manualItems: createForm.manualItems.map((item) => ({
            itemName: item.itemName,
            amount: Number(item.amount) || 0,
            taxAmount: Number(item.taxAmount) || 0,
          })),
        },
        defaultErrorMessage: "支払の作成に失敗しました",
      });
      setMessage(data.message || "支払を作成しました");
      setIsCreateModalOpen(false);
      void refreshPayments();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  return {
    isCreateModalOpen,
    createForm,
    candidateRecognitions,
    candidateItemReceipts,
    handleOpenCreateModal,
    handleCloseCreateModal,
    handleCreateFormPartnerChange,
    handleToggleCandidateRecognition,
    handleToggleCandidateItemReceipt,
    handleItemReceiptAmountChange,
    handleAddManualItem,
    handleRemoveManualItem,
    handleManualItemChange,
    setCreateForm,
    handleSubmitCreatePayment,
  };
}
