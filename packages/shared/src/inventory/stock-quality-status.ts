// stocks.qualityStatus / stock_transactions.qualityStatus の許容値(backend の constants と frontend・shared で同じ定義を使う)
import * as v from "valibot";

/**
 * stocks.qualityStatus / stock_transactions.qualityStatus の許容値。
 * NORMAL(良品) / DAMAGED(破損品) / QUARANTINE(検品待ち)
 */
export const STOCK_QUALITY_STATUSES = ["NORMAL", "DAMAGED", "QUARANTINE"] as const;

export type StockQualityStatus = (typeof STOCK_QUALITY_STATUSES)[number];

export const stockQualityStatusSchema = v.picklist(STOCK_QUALITY_STATUSES);
