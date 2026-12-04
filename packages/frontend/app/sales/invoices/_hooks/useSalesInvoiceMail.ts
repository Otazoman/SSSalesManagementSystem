import { useState } from "react";
import { sendDocumentMail } from "../../../_shared/documents/send-document-mail";
import { useConfirm } from "../../../_shared/hooks/use-confirm";

interface UseSalesInvoiceMailProps {
  invoiceId: string;
  handleSingleMailSend?: (params: { invoiceId: string; recipientEmail: string }) => Promise<boolean>;
  confirm: ReturnType<typeof useConfirm>;
}

/**
 * 売上の個別メール送信(送信先メールアドレス・送信モーダルの開閉・送信)。
 * 連絡先の候補の取得と選択は useSalesInvoicePartnerContacts で行う。
 */
export function useSalesInvoiceMail({ invoiceId, handleSingleMailSend, confirm }: UseSalesInvoiceMailProps) {
  // K-4-1: 個別メール送信モーダルの状態(useQuoteForm.tsと同型)
  const [recipientEmail, setRecipientEmail] = useState("");
  const [showMailModal, setShowMailModal] = useState(false);

  // K-4-1: 単独メール送信ハンドラー(useQuoteForm.tsと同型)
  const handleSingleMailSendAction = () =>
    sendDocumentMail({
      documentLabel: "売上関連書類",
      documentId: invoiceId,
      recipientEmail,
      confirm,
      send: handleSingleMailSend
        ? (email) => handleSingleMailSend({ invoiceId, recipientEmail: email })
        : undefined,
      closeModal: () => setShowMailModal(false),
    });

  return {
    recipientEmail,
    setRecipientEmail,
    showMailModal,
    setShowMailModal,
    handleSingleMailSendAction,
  };
}

export type SalesInvoiceMail = ReturnType<typeof useSalesInvoiceMail>;
