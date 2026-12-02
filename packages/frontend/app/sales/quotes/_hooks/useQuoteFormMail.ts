import { useState, useEffect } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { PartnerMaster } from "../_types";
import { sendDocumentMail } from "../../../_shared/documents/send-document-mail";
import { useConfirm } from "../../../_shared/hooks/use-confirm";

export interface PartnerContactOption {
  id: string;
  name: string;
  email?: string;
  department?: string;
  position?: string;
}

interface UseQuoteFormMailProps {
  customerId: string;
  partners: PartnerMaster[];
  quoteId: string;
  handleSingleMailSend?: (params: {
    quoteId: string;
    recipientEmail: string;
  }) => Promise<boolean>;
  confirm: ReturnType<typeof useConfirm>;
}

/**
 * 見積の個別メール送信(送信先メールアドレス・取引先担当者の選択・送信モーダルの開閉)。
 * 得意先が変わったときの連絡先マスタの取得もここで行う。
 */
export function useQuoteFormMail({
  customerId,
  partners,
  quoteId,
  handleSingleMailSend,
  confirm,
}: UseQuoteFormMailProps) {
  const [recipientEmail, setRecipientEmail] = useState("");
  const [showMailModal, setShowMailModal] = useState(false);
  const [partnerContacts, setPartnerContacts] = useState<
    PartnerContactOption[]
  >([]);
  const [selectedContactId, setSelectedContactId] = useState<string>("");

  // 得意先が選択・変更された際、得意先マスタのメールアドレスを自動セット
  useEffect(() => {
    if (customerId) {
      const selectedPartner = partners.find(
        (c) => c.id === customerId,
      );
      if (selectedPartner?.email) {
        setRecipientEmail(selectedPartner.email);
      }

      // 💡 取引先連絡先マスタから対象得意先の連絡先を取得
      apiFetch<PartnerContactOption[] | { data: PartnerContactOption[] }>(
        `/api/partner-contacts?customerId=${customerId}`,
      )
        .then((data) => {
          // レスポンス形式が配列の場合、または { data: [...] } の場合に対応
          const contactsList = Array.isArray(data) ? data : data.data || [];
          setPartnerContacts(contactsList);
        })
        .catch((err) => {
          console.error("取引先担当者マスタの取得に失敗しました", err);
          setPartnerContacts([]);
        });
    } else {
      setPartnerContacts([]);
    }
    setSelectedContactId("");
  }, [customerId, partners]);

  // 💡 連絡先プルダウン選択時の処理
  const handleContactSelect = (contactId: string) => {
    setSelectedContactId(contactId);
    if (!contactId) return;

    const contact = partnerContacts.find((c) => c.id === contactId);
    if (contact && contact.email) {
      setRecipientEmail(contact.email);
    }
  };

  // 👇 単独メール送信ハンドラー
  const handleSingleMailSendAction = () =>
    sendDocumentMail({
      documentLabel: "見積書",
      documentId: quoteId,
      recipientEmail,
      confirm,
      send: handleSingleMailSend
        ? (email) => handleSingleMailSend({ quoteId, recipientEmail: email })
        : undefined,
      closeModal: () => setShowMailModal(false),
    });

  return {
    recipientEmail,
    setRecipientEmail,
    showMailModal,
    setShowMailModal,
    partnerContacts,
    selectedContactId,
    handleContactSelect,
    handleSingleMailSendAction,
  };
}

export type QuoteFormMail = ReturnType<typeof useQuoteFormMail>;
