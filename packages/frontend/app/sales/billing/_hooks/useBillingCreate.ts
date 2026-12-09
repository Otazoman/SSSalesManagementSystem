import { useState } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { useOnDemandData } from "../../../_shared/data/use-on-demand-data";
import { UnbilledSalesInvoice } from "../_types";
import { todayJst } from "shared/date/jst-date";

// K-4-3: 完全手動入力の明細行(入力中は文字列で保持し、送信時に数値変換する)
export interface ManualBillingItemForm {
  itemName: string;
  quantity: string;
  unitPrice: string;
  taxCategoryCode: string;
}

interface CreateBillingForm {
  partnerId: string;
  mode: "PER_TRANSACTION" | "PERIODIC";
  billingDate: string;
  periodStart: string;
  periodEnd: string;
  title: string;
  memo: string;
  salesInvoiceIds: string[];
  manualItems: ManualBillingItemForm[];
}

const EMPTY_MANUAL_ITEM: ManualBillingItemForm = {
  itemName: "",
  quantity: "1",
  unitPrice: "0",
  taxCategoryCode: "",
};

const INITIAL_CREATE_FORM: CreateBillingForm = {
  partnerId: "",
  mode: "PER_TRANSACTION",
  billingDate: todayJst(),
  periodStart: "",
  periodEnd: "",
  title: "",
  memo: "",
  salesInvoiceIds: [],
  manualItems: [],
};

interface UseBillingCreateProps {
  setMessage: (msg: string) => void;
  setError: (msg: string) => void;
  refreshBillings: () => Promise<void>;
}

// 請求の作成モーダル(取引先・売上の候補・手動明細)の state と操作
export function useBillingCreate({ setMessage, setError, refreshBillings }: UseBillingCreateProps) {
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateBillingForm>(INITIAL_CREATE_FORM);

  // 取引先を選んだ時に読む請求対象の売上の候補一覧(取引先が空の間は読まない)。読み込み中は候補を出さない
  const invoiceCandidates = useOnDemandData<UnbilledSalesInvoice[]>(
    createForm.partnerId
      ? `/api/sales-invoices?partnerId=${createForm.partnerId}&status=APPROVED&billingStatus=UNBILLED&billable=true`
      : null,
    {
      onError: (err) => console.error("請求対象の売上一覧取得に失敗しました", err),
    },
  );
  const candidateInvoices: UnbilledSalesInvoice[] =
    invoiceCandidates.loading ? [] : (invoiceCandidates.data ?? []);

  const handleOpenCreateModal = () => {
    setCreateForm(INITIAL_CREATE_FORM);
    setIsCreateModalOpen(true);
  };

  const handleCloseCreateModal = () => {
    setIsCreateModalOpen(false);
  };

  const handleCreateFormPartnerChange = (partnerId: string) => {
    setCreateForm((prev) => ({ ...prev, partnerId, salesInvoiceIds: [], manualItems: [] }));
    // 取引先が変わった時は、候補は新しい取引先の key で読まれる。同じ取引先を選び直した時は読み直す
    if (partnerId && partnerId === createForm.partnerId) void invoiceCandidates.mutate();
  };

  const handleToggleCandidateInvoice = (id: string) => {
    setCreateForm((prev) => {
      const isSelected = prev.salesInvoiceIds.includes(id);
      if (prev.mode === "PER_TRANSACTION") {
        return { ...prev, salesInvoiceIds: isSelected ? [] : [id], manualItems: [] };
      }
      return {
        ...prev,
        salesInvoiceIds: isSelected
          ? prev.salesInvoiceIds.filter((x) => x !== id)
          : [...prev.salesInvoiceIds, id],
      };
    });
  };

  // K-4-3: 完全手動入力の明細行編集
  const handleAddManualItem = () => {
    setCreateForm((prev) => ({
      ...prev,
      manualItems: [...prev.manualItems, { ...EMPTY_MANUAL_ITEM }],
      // PER_TRANSACTIONでは売上選択との排他(合計1件のみ)のため、追加時にクリアする
      salesInvoiceIds: prev.mode === "PER_TRANSACTION" ? [] : prev.salesInvoiceIds,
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
    field: keyof ManualBillingItemForm,
    value: string,
  ) => {
    setCreateForm((prev) => ({
      ...prev,
      manualItems: prev.manualItems.map((item, i) =>
        i === index ? { ...item, [field]: value } : item,
      ),
    }));
  };

  const handleSubmitCreateBilling = async () => {
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string; id?: string }>("/api/sales-billing/register", {
        method: "POST",
        json: {
          partnerId: createForm.partnerId,
          mode: createForm.mode,
          billingDate: createForm.billingDate,
          periodStart: createForm.mode === "PERIODIC" ? createForm.periodStart : null,
          periodEnd: createForm.mode === "PERIODIC" ? createForm.periodEnd : null,
          title: createForm.title || null,
          memo: createForm.memo || null,
          salesInvoiceIds: createForm.salesInvoiceIds,
          manualItems: createForm.manualItems.map((item) => ({
            itemName: item.itemName,
            quantity: Number(item.quantity) || 0,
            unitPrice: Number(item.unitPrice) || 0,
            taxCategoryCode: item.taxCategoryCode || null,
          })),
        },
        defaultErrorMessage: "請求の作成に失敗しました",
      });
      setMessage(data.message || "請求を作成しました");
      setIsCreateModalOpen(false);
      void refreshBillings();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  return {
    isCreateModalOpen,
    createForm,
    candidateInvoices,
    handleOpenCreateModal,
    handleCloseCreateModal,
    handleCreateFormPartnerChange,
    handleToggleCandidateInvoice,
    handleAddManualItem,
    handleRemoveManualItem,
    handleManualItemChange,
    setCreateForm,
    handleSubmitCreateBilling,
  };
}
