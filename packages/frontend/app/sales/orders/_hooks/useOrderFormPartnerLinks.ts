import { useState, useEffect, useMemo } from "react";
import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { DOCUMENT_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { PartnerDeliveryDestinationLookup, PartnerMaster } from "../_types";
import { useMasterRowById } from "../../../_shared/hooks/use-master-search";
import { PARTNER_BY_IDS_PATH } from "../../../_shared/hooks/use-master-names";

export interface PartnerContactOption {
  id: string;
  name: string;
  email?: string;
  department?: string;
  position?: string;
}

const NO_CONTACTS: PartnerContactOption[] = [];
const NO_DESTINATIONS: PartnerDeliveryDestinationLookup[] = [];

interface UseOrderFormPartnerLinksProps {
  partnerId: string;
  setRecipientEmail: (value: string) => void;
}

/**
 * 取引先に紐づく選択肢(連絡先・納品先)の取得と選択。取引先が変わったときに、
 * 取引先マスタのメールアドレスを送信先へ自動セットし、連絡先・納品先の一覧を取り直す。
 */
export function useOrderFormPartnerLinks({
  partnerId,
  setRecipientEmail,
}: UseOrderFormPartnerLinksProps) {
  const [selectedContactId, setSelectedContactId] = useState<string>("");
  // 選ばれている取引先の行(メールアドレスを送信先に入れるため。id で1件読む)
  const { row: partnerRow } = useMasterRowById<PartnerMaster>(PARTNER_BY_IDS_PATH, partnerId || null);
  // 新規要望(2026-09-23): 取引先ごとの複数納品先からの選択
  const [deliveryDestinationId, setDeliveryDestinationId] = useState("");

  // 取引先連絡先・納品先の一覧(SWR。取引先が変わると新しいキーを読む。取得に失敗したら空の一覧)
  const { data: contactData, error: contactsError, mutate: mutateContacts } = useSWR<PartnerContactOption[] | { data: PartnerContactOption[] }>(
    partnerId ? `/api/partner-contacts?customerId=${partnerId}` : null,
    (url: string) => apiFetch<PartnerContactOption[] | { data: PartnerContactOption[] }>(url),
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

  const { data: destinationData } = useSWR<PartnerDeliveryDestinationLookup[]>(
    partnerId ? `/api/partner-delivery-destinations?partnerId=${partnerId}&status=active` : null,
    (url: string) => apiFetch<PartnerDeliveryDestinationLookup[]>(url),
    {
      ...DOCUMENT_SWR_OPTIONS,
      onError: (err) => console.error("取引先納品先マスタの取得に失敗しました", err),
    },
  );
  const deliveryDestinations = useMemo<PartnerDeliveryDestinationLookup[]>(
    () => (Array.isArray(destinationData) ? destinationData : NO_DESTINATIONS),
    [destinationData],
  );

  // 取引先が空になったら、納品先の選択も空にする(描画中に調整する。effect の中で setState しない)
  const [prevPartnerId, setPrevPartnerId] = useState(partnerId);
  if (prevPartnerId !== partnerId) {
    setPrevPartnerId(partnerId);
    if (!partnerId) setDeliveryDestinationId("");
  }

  useEffect(() => {
    if (partnerId) {
      if (partnerRow?.email) {
        setRecipientEmail(partnerRow.email);
      }
    }
    setSelectedContactId("");
  }, [partnerId, partnerRow, setRecipientEmail]);

  // 納品先の一覧が届いた時: 編集データ読み込み(initialData)でセット済みのdeliveryDestinationIdが、
  // この取引先の納品先一覧に含まれていれば保持し、含まれなければ(=手動で取引先を
  // 変更した場合)クリアする(setPartnerIdはinitialData読み込み時にも呼ばれるため、
  // 常にクリアしてしまうと編集時の復元値まで消えてしまう)
  // (描画中に調整する。新しい一覧が届いた時だけ、選択中の納品先を確かめる)
  const [checkedDestinationData, setCheckedDestinationData] = useState<
    PartnerDeliveryDestinationLookup[] | undefined
  >(undefined);
  if (destinationData !== checkedDestinationData) {
    setCheckedDestinationData(destinationData);
    if (partnerId && destinationData) {
      const list = Array.isArray(destinationData) ? destinationData : [];
      setDeliveryDestinationId((prev) => (prev && list.some((d) => d.id === prev) ? prev : ""));
    }
  }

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
    deliveryDestinationId,
    setDeliveryDestinationId,
    deliveryDestinations,
    handleContactSelect,
  };
}

export type OrderFormPartnerLinks = ReturnType<typeof useOrderFormPartnerLinks>;
