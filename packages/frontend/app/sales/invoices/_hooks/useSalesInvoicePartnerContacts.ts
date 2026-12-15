import { useState, useEffect, useMemo } from "react";
import useSWR from "swr";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";

// K-4-1: useQuoteForm.tsのPartnerContactOptionと同型
export interface PartnerContactOption {
  id: string;
  name: string;
  email?: string;
  department?: string;
  position?: string;
}

const NO_CONTACTS: PartnerContactOption[] = [];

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
  const [selectedContactId, setSelectedContactId] = useState<string>("");

  // K-4-1: 取引先変更時、取引先担当者マスタから連絡先候補を取得(useQuoteForm.tsと同型)。
  // 取引先が変わると新しい key を読む(取得に失敗した時は空の一覧)
  const { data: contactData, error: contactsError, mutate: mutateContacts } = useSWR<PartnerContactOption[] | { data: PartnerContactOption[] }>(
    partnerId ? `/api/partner-contacts?partnerId=${partnerId}` : null,
    (url: string) => swrFetcher(url) as Promise<PartnerContactOption[] | { data: PartnerContactOption[] }>,
    {
      ...DOCUMENT_SWR_OPTIONS,
      onError: (err) => console.error("取引先担当者マスタの取得に失敗しました", err),
    },
  );
  const masterLoadFailures = useMasterLoadErrors([
    { label: "取引先担当者マスタ", error: contactsError, retry: mutateContacts },
  ]);
  const partnerContacts = useMemo<PartnerContactOption[]>(() => {
    if (!contactData) return NO_CONTACTS;
    return Array.isArray(contactData) ? contactData : contactData.data || NO_CONTACTS;
  }, [contactData]);

  useEffect(() => {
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
    masterLoadFailures,
    selectedContactId,
    handleContactSelect,
  };
}

export type SalesInvoicePartnerContacts = ReturnType<typeof useSalesInvoicePartnerContacts>;
