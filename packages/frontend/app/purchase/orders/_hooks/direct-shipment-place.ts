import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { requestMasterRowById } from "../../../_shared/hooks/master-row-batch";
import { PARTNER_BY_IDS_PATH } from "../../../_shared/hooks/use-master-names";
import type { PartnerListRow } from "../../../_shared/types/master-rows";

// REQ-005: 直送の発注の納品場所(発注書に印字する直送先)。「直送: 得意先名 納品先 〒郵便番号 住所」の形にする。
// 納品先は、受注で選んだ得意先の納品先 → 受注の納品場所(自由入力) → 得意先の住所 の順で使う

interface AddressParts {
  name?: string | null;
  postalCode?: string | null;
  address?: string | null;
}

export function formatDirectShipmentPlace(
  partner: AddressParts | null,
  destination: AddressParts | null,
  salesOrderDeliveryPlace: string | null | undefined,
): string {
  const postal = (zip: string | null | undefined) => (zip ? `〒${zip}` : "");
  let place: string[];
  if (destination) {
    place = [destination.name || "", postal(destination.postalCode), destination.address || ""];
  } else if (salesOrderDeliveryPlace) {
    place = [salesOrderDeliveryPlace];
  } else {
    place = [postal(partner?.postalCode), partner?.address || ""];
  }
  const text = [partner?.name || "", ...place].filter(Boolean).join(" ");
  return text ? `直送: ${text}` : "直送";
}

// REQ-009: 納品場所を名称と所在地に分けた形。名称は「直送: 得意先名(納品先名)」、所在地は納品先の住所
// (納品先が無ければ受注の納品場所(自由入力)、それも無ければ得意先の住所)
export function splitDirectShipmentPlace(
  partner: AddressParts | null,
  destination: AddressParts | null,
  salesOrderDeliveryPlace: string | null | undefined,
): { name: string; address: string } {
  const postal = (zip: string | null | undefined) => (zip ? `〒${zip}` : "");
  const name = ["直送:", partner?.name || "", destination?.name || ""].filter(Boolean).join(" ");
  const address = destination
    ? [postal(destination.postalCode), destination.address || ""].filter(Boolean).join(" ")
    : salesOrderDeliveryPlace || [postal(partner?.postalCode), partner?.address || ""].filter(Boolean).join(" ");
  return { name: name === "直送:" ? "直送" : name, address };
}

/** 受注から直送先を組み立てる(REQ-009: 名称と所在地に分けて返す)。取得できなかった部分は空欄のまま(画面で直せる) */
export async function fetchDirectShipmentPlace(salesOrderId: string): Promise<{ name: string; address: string }> {
  const order = await apiFetch<{
    partnerId: string;
    deliveryPlace?: string | null;
    deliveryDestinationId?: string | null;
  }>(`/api/sales-orders/${encodeURIComponent(salesOrderId)}`);
  // 取引先は ID で1件だけ読む(by-ids。一覧の部分一致検索はしない・PERF-13)
  const [partner, destinations] = await Promise.all([
    requestMasterRowById<PartnerListRow>(PARTNER_BY_IDS_PATH, order.partnerId).catch(() => null),
    order.deliveryDestinationId
      ? apiFetch<Array<AddressParts & { id: string }>>(
          `/api/partner-delivery-destinations?partnerId=${encodeURIComponent(order.partnerId)}&status=all`,
        ).catch(() => [])
      : Promise.resolve([]),
  ]);
  const destination = destinations.find((d) => d.id === order.deliveryDestinationId) ?? null;
  return splitDirectShipmentPlace(partner, destination, order.deliveryPlace);
}
