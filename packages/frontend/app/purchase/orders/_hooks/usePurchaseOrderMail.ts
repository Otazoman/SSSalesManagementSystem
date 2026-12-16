import { useState } from "react";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { bulkConfirmMessage, bulkSelectLimitError } from "../../../_shared/hooks/bulk-select-guard";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { PartnerContactOption } from "../_types";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { sendWithIssuedPdf, bulkSendWithIssuedPdf } from "../../../_shared/report-pdf/issue-report-pdf";
import type { PurchaseOrderForm } from "./usePurchaseOrderForm";
import type { PurchaseOrderList } from "./usePurchaseOrderList";

export function usePurchaseOrderMail({ form, list }: { form: PurchaseOrderForm; list: PurchaseOrderList }) {
  const { partnerId, setMessage, setError } = form;
  const { selectedOrderIds, orderSelection } = list;
  const confirm = useConfirm();

  const [isMailSending, setIsMailSending] = useState(false);
  const [mailModalOrderId, setMailModalOrderId] = useState<string | null>(null);
  const [recipientEmail, setRecipientEmail] = useState("");
  // J-2-a: 見積(useQuoteForm.ts)と同じ「連絡先マスタから選択」機能を発注にも揃える
  const [supplierContacts, setSupplierContacts] = useState<PartnerContactOption[]>([]);
  const [selectedContactId, setSelectedContactId] = useState("");
  // 仕入先の連絡先(取引先担当者マスタ)が読めなかったか(モーダルの中の通知と「再読み込み」に使う)
  const [contactsFailed, setContactsFailed] = useState(false);
  const loadSupplierContacts = (targetPartnerId: string) => {
    setContactsFailed(false);
    return apiFetch<PartnerContactOption[] | { data: PartnerContactOption[] }>(
      `/api/partner-contacts?partnerId=${targetPartnerId}`,
    )
      .then((data) => {
        const contactsList = Array.isArray(data) ? data : data.data || [];
        setSupplierContacts(contactsList);
      })
      .catch((err) => {
        console.error("取引先担当者マスタの取得に失敗しました", err);
        setSupplierContacts([]);
        setContactsFailed(true);
      });
  };
  const masterLoadFailures = useMasterLoadErrors([
    {
      label: "取引先担当者マスタ",
      error: contactsFailed ? true : undefined,
      retry: () => (partnerId ? loadSupplierContacts(partnerId) : undefined),
    },
  ]);

  const handleOpenMailModal = (orderId: string) => {
    setMailModalOrderId(orderId);
    setRecipientEmail("");
    setSelectedContactId("");
    setSupplierContacts([]);
    // フォームの現在の仕入先(partnerId state)に紐づく連絡先マスタを取得する
    // (このモーダルはPurchaseOrderForm.tsx編集中のみ開けるため、partnerIdは常に対象発注の仕入先)
    if (partnerId) {
      void loadSupplierContacts(partnerId);
    }
  };

  const handleContactSelect = (contactId: string) => {
    setSelectedContactId(contactId);
    if (!contactId) return;
    const contact = supplierContacts.find((c) => c.id === contactId);
    if (contact && contact.email) {
      setRecipientEmail(contact.email);
    }
  };

  const handleSendSingleMail = async () => {
    if (!mailModalOrderId || !recipientEmail) return;
    setIsMailSending(true);
    setError("");
    try {
      const data = await sendWithIssuedPdf("/api/purchase-orders", mailModalOrderId, () =>
        apiFetch<{ message?: string }>(`/api/purchase-orders/${mailModalOrderId}/send-email`, {
        method: "POST",
        json: { recipientEmail },
        defaultErrorMessage: "メール送信に失敗しました",
      }),
      );
      setMessage(data.message || "📧 メールの送信を予約しました");
      setMailModalOrderId(null);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsMailSending(false);
    }
  };

  const handleBulkMailSend = async () => {
    if (selectedOrderIds.length === 0) return;
    const limitError = bulkSelectLimitError(selectedOrderIds.length);
    if (limitError) {
      setError(limitError);
      return;
    }
    // 送信の前に件数を確認する(これまでの一括メール送信には確認が無かったため新設)
    if (!(await confirm(bulkConfirmMessage(selectedOrderIds.length)))) return;
    setIsMailSending(true);
    setError("");
    try {
      const data = await bulkSendWithIssuedPdf("/api/purchase-orders", selectedOrderIds, (targetIds) =>
        apiFetch<{ message?: string }>("/api/purchase-orders/bulk-send-email", {
        method: "POST",
        json: { orderIds: targetIds },
        defaultErrorMessage: "一括送信リレーに失敗しました",
      }),
      );
      setMessage(data.message || "一括送信を予約しました");
      orderSelection.clear();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsMailSending(false);
    }
  };

  return {
    masterLoadFailures,
    isMailSending,
    mailModalOrderId,
    setMailModalOrderId,
    recipientEmail,
    setRecipientEmail,
    supplierContacts,
    selectedContactId,
    handleContactSelect,
    handleOpenMailModal,
    handleSendSingleMail,
    handleBulkMailSend,
  };
}
