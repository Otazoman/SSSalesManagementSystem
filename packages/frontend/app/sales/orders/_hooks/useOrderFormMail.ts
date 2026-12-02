import { useState } from "react";
import { sendDocumentMail } from "../../../_shared/documents/send-document-mail";
import { useConfirm } from "../../../_shared/hooks/use-confirm";

interface UseOrderFormMailProps {
  orderId: string;
  handleSingleMailSend?: (params: { orderId: string; recipientEmail: string }) => Promise<boolean>;
  confirm: ReturnType<typeof useConfirm>;
}

/**
 * 受注の個別メール送信(送信先メールアドレス・送信モーダルの開閉・送信)。
 * 送信先の自動セットや取引先連絡先の取得は useOrderFormPartnerLinks で行う。
 */
export function useOrderFormMail({ orderId, handleSingleMailSend, confirm }: UseOrderFormMailProps) {
  const [recipientEmail, setRecipientEmail] = useState("");
  const [showMailModal, setShowMailModal] = useState(false);

  const handleSingleMailSendAction = () =>
    sendDocumentMail({
      documentLabel: "注文請書",
      documentId: orderId,
      recipientEmail,
      confirm,
      send: handleSingleMailSend
        ? (email) => handleSingleMailSend({ orderId, recipientEmail: email })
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

export type OrderFormMail = ReturnType<typeof useOrderFormMail>;
