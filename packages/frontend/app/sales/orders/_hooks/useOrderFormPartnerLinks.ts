import { useState, useEffect } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { PartnerMaster, PartnerDeliveryDestinationLookup } from "../_types";

export interface PartnerContactOption {
  id: string;
  name: string;
  email?: string;
  department?: string;
  position?: string;
}

interface UseOrderFormPartnerLinksProps {
  partnerId: string;
  partners: PartnerMaster[];
  setRecipientEmail: (value: string) => void;
}

/**
 * 取引先に紐づく選択肢(連絡先・納品先)の取得と選択。取引先が変わったときに、
 * 取引先マスタのメールアドレスを送信先へ自動セットし、連絡先・納品先の一覧を取り直す。
 */
export function useOrderFormPartnerLinks({
  partnerId,
  partners,
  setRecipientEmail,
}: UseOrderFormPartnerLinksProps) {
  const [partnerContacts, setPartnerContacts] = useState<PartnerContactOption[]>([]);
  const [selectedContactId, setSelectedContactId] = useState<string>("");
  // 新規要望(2026-09-23): 取引先ごとの複数納品先からの選択
  const [deliveryDestinationId, setDeliveryDestinationId] = useState("");
  const [deliveryDestinations, setDeliveryDestinations] = useState<
    PartnerDeliveryDestinationLookup[]
  >([]);

  useEffect(() => {
    if (partnerId) {
      const selectedPartner = partners.find((p) => p.id === partnerId);
      if (selectedPartner?.email) {
        setRecipientEmail(selectedPartner.email);
      }

      apiFetch<PartnerContactOption[] | { data: PartnerContactOption[] }>(
        `/api/partner-contacts?customerId=${partnerId}`,
      )
        .then((data) => {
          const contactsList = Array.isArray(data) ? data : data.data || [];
          setPartnerContacts(contactsList);
        })
        .catch((err) => {
          console.error("取引先担当者マスタの取得に失敗しました", err);
          setPartnerContacts([]);
        });

      apiFetch<PartnerDeliveryDestinationLookup[]>(
        `/api/partner-delivery-destinations?partnerId=${partnerId}&status=active`,
      )
        .then((data) => {
          const list = Array.isArray(data) ? data : [];
          setDeliveryDestinations(list);
          // 編集データ読み込み(initialData)でセット済みのdeliveryDestinationIdが、
          // この取引先の納品先一覧に含まれていれば保持し、含まれなければ(=手動で取引先を
          // 変更した場合)クリアする(setPartnerIdはinitialData読み込み時にも呼ばれるため、
          // 常にクリアしてしまうと編集時の復元値まで消えてしまう)
          setDeliveryDestinationId((prev) =>
            prev && list.some((d) => d.id === prev) ? prev : "",
          );
        })
        .catch((err) => {
          console.error("取引先納品先マスタの取得に失敗しました", err);
          setDeliveryDestinations([]);
        });
    } else {
      setPartnerContacts([]);
      setDeliveryDestinations([]);
      setDeliveryDestinationId("");
    }
    setSelectedContactId("");
  }, [partnerId, partners, setRecipientEmail]);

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
    deliveryDestinationId,
    setDeliveryDestinationId,
    deliveryDestinations,
    handleContactSelect,
  };
}

export type OrderFormPartnerLinks = ReturnType<typeof useOrderFormPartnerLinks>;
