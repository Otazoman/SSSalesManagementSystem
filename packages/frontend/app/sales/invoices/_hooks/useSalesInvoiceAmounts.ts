import { SalesInvoiceItem, TaxCategoryLookup } from "../_types";
import { useTaxRoundingMode } from "../../../_shared/app/use-tax-rounding-mode";
import {
  computeDiscountTotal,
  computeGrossSubTotal,
  computeTaxBreakdown,
  computeTaxTotal,
} from "../../../_shared/documents/compute-document-amounts";

interface UseSalesInvoiceAmountsProps {
  items: SalesInvoiceItem[];
  taxCategories: TaxCategoryLookup[];
}

/**
 * 売上の金額計算(値引き・小計・消費税・合計)。計算本体は _shared/documents の共通関数を使う。
 */
export function useSalesInvoiceAmounts({ items, taxCategories }: UseSalesInvoiceAmountsProps) {
  const calcDiscountTotal = () => computeDiscountTotal(items);
  const calcGrossSubTotal = () => computeGrossSubTotal(items);
  const calcSubTotal = () => calcGrossSubTotal() + calcDiscountTotal();

  // BUG-042: 消費税の端数処理(会社設定)
  const taxRoundingMode = useTaxRoundingMode();
  const calcTaxBreakdown = () => computeTaxBreakdown(items, taxCategories, taxRoundingMode);
  const calcTax = () => computeTaxTotal(calcTaxBreakdown());
  const calcTotal = () => calcSubTotal() + calcTax();

  return {
    calcSubTotal,
    calcGrossSubTotal,
    calcDiscountTotal,
    calcTax,
    calcTaxBreakdown,
    calcTotal,
  };
}
