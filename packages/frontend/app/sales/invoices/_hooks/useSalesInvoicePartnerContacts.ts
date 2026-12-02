import { useState, useEffect } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";

// K-4-1: useQuoteForm.tsのPartnerContactOptionと同型
export interface PartnerContactOption {
  id: string;
  name: string;
  email?: string;
  department?: string;
  position?: string;
}

interface UseSalesInvoicePartnerContactsProps {
  partnerId: string;
  setRecipientEmail: (value: string) => void;
}

/**
 * 取引先担当者マスタから連絡先候補を取得し、選択された連絡先のメールアドレスを送信先へ入れる。
 */
export function useSalesInvoicePartnerContacts({
  partnerId,
  setRecipientEmail,
}: UseSalesInvoicePartnerContactsProps) {
  const [partnerContacts, setPartnerContacts] = useState<PartnerContactOption[]>([]);
  const [selectedContactId, setSelectedContactId] = useState<string>("");

  // K-4-1: 取引先変更時、取引先担当者マスタから連絡先候補を取得(useQuoteForm.tsと同型)
  useEffect(() => {
    if (partnerId) {
      apiFetch<PartnerContactOption[] | { data: PartnerContactOption[] }>(
        `/api/partner-contacts?partnerId=${partnerId}`,
      )
        .then((data) => {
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
  }, [partnerId]);

  // K-4-1: 連絡先プルダウン選択時の処理(useQuoteForm.tsと同型)
  const handleContactSelect = (contactId: string) => {
    setSelectedContactId(contactId);
    if (!contactId) return;
    const contact = partnerContacts.find((c) => c.id === contactId);
    if (contact && contact.email) {
      setRecipientEmail(contact.email);
    }
  };

  return {
    partnerContacts,
    selectedContactId,
    handleContactSelect,
  };
}

export type SalesInvoicePartnerContacts = ReturnType<typeof useSalesInvoicePartnerContacts>;
