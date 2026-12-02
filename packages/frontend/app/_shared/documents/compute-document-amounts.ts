// 伝票(見積・受注・請求・発注・購買申請)の金額計算。画面の表示用で、保存時の金額は Backend で計算し直す。
// 明細の金額は 数量×単価。値引き行(金額がマイナスの明細)は専用の列を設けず、既存の数量・単価がマイナスを
// 許容する仕様をそのまま利用する。

import { roundTaxAmount, type TaxRoundingMode } from "../tax-amounts";

export interface DocumentAmountLine {
  quantity: number;
  unitPrice: number;
  taxCategoryCode?: string | null;
}

export interface DocumentTaxCategory {
  code: string;
  taxRate: number;
}

export interface DocumentTaxBreakdown {
  rate10: { excl: number; tax: number };
  rate8: { excl: number; tax: number };
  rate0: { excl: number; tax: number };
}

function lineAmount(line: DocumentAmountLine): number {
  return (line.quantity || 0) * (line.unitPrice || 0);
}

/** 値引き行(金額がマイナスの明細)の合計 */
export function computeDiscountTotal(lines: readonly DocumentAmountLine[]): number {
  return lines.reduce((sum, line) => {
    const amount = lineAmount(line);
    return amount < 0 ? sum + amount : sum;
  }, 0);
}

/** 値引き行を除いた明細の合計(税抜の小計の前半) */
export function computeGrossSubTotal(lines: readonly DocumentAmountLine[]): number {
  return lines.reduce((sum, line) => {
    const amount = lineAmount(line);
    return amount >= 0 ? sum + amount : sum;
  }, 0);
}

/**
 * 税率ごとの税抜金額と消費税。明細ごとの taxCategoryCode を見て10%/8%/非課税に振り分ける
 * (未選択時は10%扱い、10%/8%以外の税率は非課税バケットにまとめる。PDF 生成用の Backend と同じ分類方式)。
 * 端数処理は税率ごとに1回(BUG-042)。
 */
export function computeTaxBreakdown(
  lines: readonly DocumentAmountLine[],
  taxCategories: readonly DocumentTaxCategory[],
  taxRoundingMode: TaxRoundingMode,
): DocumentTaxBreakdown {
  const buckets: DocumentTaxBreakdown = {
    rate10: { excl: 0, tax: 0 },
    rate8: { excl: 0, tax: 0 },
    rate0: { excl: 0, tax: 0 },
  };
  for (const line of lines) {
    const amount = lineAmount(line);
    const rate = line.taxCategoryCode
      ? (taxCategories.find((t) => t.code === line.taxCategoryCode)?.taxRate ?? 0.1)
      : 0.1;
    const bucket =
      Math.abs(rate - 0.1) < 1e-9 ? "rate10" : Math.abs(rate - 0.08) < 1e-9 ? "rate8" : "rate0";
    buckets[bucket].excl += amount;
  }
  // BUG-042: 税率ごとに1回、会社設定の方法で端数処理する(保存時の Backend の計算と同じ)
  buckets.rate10.tax = roundTaxAmount(buckets.rate10.excl, 0.1, taxRoundingMode);
  buckets.rate8.tax = roundTaxAmount(buckets.rate8.excl, 0.08, taxRoundingMode);
  buckets.rate0.tax = 0;
  return buckets;
}

/** 税率ごとの消費税の合計 */
export function computeTaxTotal(breakdown: DocumentTaxBreakdown): number {
  return breakdown.rate10.tax + breakdown.rate8.tax + breakdown.rate0.tax;
}
