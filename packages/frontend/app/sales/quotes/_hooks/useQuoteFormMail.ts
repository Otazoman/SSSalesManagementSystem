import { useState, useEffect, useMemo } from "react";
import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { DOCUMENT_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { PartnerMaster } from "../_types";
import { useMasterRowById } from "../../../_shared/hooks/use-master-search";
import { PARTNER_BY_IDS_PATH } from "../../../_shared/hooks/use-master-names";
import { sendDocumentMail } from "../../../_shared/documents/send-document-mail";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";

export interface PartnerContactOption {
  id: string;
  name: string;
  email?: string;
  department?: string;
  position?: string;
}

const NO_CONTACTS: PartnerContactOption[] = [];

interface UseQuoteFormMailProps {
  customerId: string;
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
  quoteId,
  handleSingleMailSend,
  confirm,
}: UseQuoteFormMailProps) {
  const [recipientEmail, setRecipientEmail] = useState("");
  const [showMailModal, setShowMailModal] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState<string>("");

  // 取引先連絡先マスタから対象得意先の連絡先を取得(SWR。得意先が変わると新しいキーを読む)
  const { data: contactData, error: contactsError, mutate: mutateContacts } = useSWR<PartnerContactOption[] | { data: PartnerContactOption[] }>(
    customerId ? `/api/partner-contacts?customerId=${customerId}` : null,
    (url: string) => apiFetch<PartnerContactOption[] | { data: PartnerContactOption[] }>(url),
    {
      ...DOCUMENT_SWR_OPTIONS,
      onError: (err) => console.error("取引先担当者マスタの取得に失敗しました", err),
    },
  );
  // 送信先の候補が読めなかった時は、メールのモーダルの中で通知する
  const masterLoadFailures = useMasterLoadErrors([
    { label: "取引先担当者マスタ", error: contactsError, retry: mutateContacts },
  ]);
  // レスポンス形式が配列の場合、または { data: [...] } の場合に対応
  const partnerContacts = useMemo<PartnerContactOption[]>(() => {
    if (!contactData) return NO_CONTACTS;
    return Array.isArray(contactData) ? contactData : contactData.data || NO_CONTACTS;
  }, [contactData]);

  // 選ばれている得意先の行(メールアドレスを送信先に入れるため。id で1件読む)
  const { row: customerRow } = useMasterRowById<PartnerMaster>(PARTNER_BY_IDS_PATH, customerId || null);

  // 得意先が選択・変更された際、得意先マスタのメールアドレスを自動セット
  useEffect(() => {
    if (customerId) {
      if (customerRow?.email) {
        setRecipientEmail(customerRow.email);
      }
    }
    setSelectedContactId("");
  }, [customerId, customerRow]);

  // 連絡先プルダウン選択時の処理
  const handleContactSelect = (contactId: string) => {
    setSelectedContactId(contactId);
    if (!contactId) return;

    const contact = partnerContacts.find((c) => c.id === contactId);
    if (contact && contact.email) {
      setRecipientEmail(contact.email);
    }
  };

  // 単独メール送信ハンドラー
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
    masterLoadFailures,
    selectedContactId,
    handleContactSelect,
    handleSingleMailSendAction,
  };
}

export type QuoteFormMail = ReturnType<typeof useQuoteFormMail>;
