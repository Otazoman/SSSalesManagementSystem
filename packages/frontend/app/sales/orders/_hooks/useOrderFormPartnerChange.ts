import { PartnerMaster, ProductMaster } from "../_types";
import { OrderFormHeader } from "./useOrderFormHeader";
import { OrderFormItems } from "./useOrderFormItems";

interface UseOrderFormPartnerChangeProps {
  partners: PartnerMaster[];
  products: ProductMaster[];
  fetchSpecialPrice: (partnerId: string, prodID: string, quantity: number) => Promise<number | null>;
  header: OrderFormHeader;
  items: OrderFormItems;
}

/**
 * 取引先を変えたときの処理。取引先・納品場所・支払条件を更新し、明細の単価を取り直す(BUG-054)。
 */
export function useOrderFormPartnerChange({
  partners,
  products,
  fetchSpecialPrice,
  header,
  items,
}: UseOrderFormPartnerChangeProps) {
  const {
    setPartnerId,
    setDeliveryDate,
    setDeliveryPlace,
    setPaymentTerms,
  } = header;
  const { setItems, setAutoDeliveryDate } = items;

  const handlePartnerChange = async (newPartnerId: string) => {
    setPartnerId(newPartnerId);
    if (!newPartnerId) return;

    const targetPartner = partners.find((p) => p.id === newPartnerId);
    if (targetPartner) {
      setDeliveryDate("注文確定後、約2週間でお届け");
      setAutoDeliveryDate(null);
      if (targetPartner.address && targetPartner.address.trim() !== "") {
        setDeliveryPlace(targetPartner.address);
      } else {
        setDeliveryPlace("貴社指定場所");
      }

      const partner = targetPartner;
      const rawClosing = partner.closingDay ?? partner.closing_day;
      const rawPayment = partner.paymentDay ?? partner.payment_day;
      const rawOffset = partner.paymentMonthOffset ?? partner.payment_month_offset;
      const rawMethod = partner.paymentMethod ?? partner.payment_method;

      if (rawClosing !== undefined && rawClosing !== null) {
        const cDay = Number(rawClosing);
        const closing = cDay === 31 || cDay === 99 || cDay === 0 ? "末" : String(cDay);
        const pDay = Number(rawPayment);
        const payment = pDay === 31 || pDay === 99 || pDay === 0 ? "末" : String(pDay);

        let offset = "当";
        const offsetNum = Number(rawOffset);
        if (offsetNum === 1) offset = "翌";
        if (offsetNum === 2) offset = "翌々";

        const method = rawMethod && String(rawMethod).trim() !== "" ? String(rawMethod) : "振込";
        setPaymentTerms(`${closing}日締め / ${offset}月${payment}日 ${method}払い`);
      } else {
        setPaymentTerms("貴社お支払基準に準拠");
      }
    }

    const updatedItems = await Promise.all(
      items.items.map(async (item) => {
        if (item.inputType === "MASTER" && item.itemId) {
          const specialPriceVal = await fetchSpecialPrice(newPartnerId, item.itemId, item.quantity);
          if (specialPriceVal !== null) {
            return { ...item, unitPrice: specialPriceVal };
          }
          const originalProd = products.find((p) => p.id === item.itemId);
          if (originalProd) {
            return { ...item, unitPrice: originalProd.price ?? 0 };
          }
        }
        return item;
      }),
    );
    // BUG-054: 単価の取得中に明細が変わっていても上書きしない(取得した時点と品目・数量が同じ明細にだけ単価を反映する)
    setItems((prev) =>
      prev.map((item, i) => {
        const priced = updatedItems[i];
        return priced &&
          item.inputType === priced.inputType &&
          item.itemId === priced.itemId &&
          item.quantity === priced.quantity
          ? { ...item, unitPrice: priced.unitPrice }
          : item;
      }),
    );
  };

  return { handlePartnerChange };
}

export type OrderFormPartnerChange = ReturnType<typeof useOrderFormPartnerChange>;
