/**
 * stock_transactions.type の許容値。DB側にCHECK制約は設けず(既存規約踏襲)、
 * app層(このファイル)で型・valibot enumを一元管理する。
 *
 * Phase6-2で実際に使用: RECEIPT / SHIPMENT
 * Phase6-1時点でスキーマ・型としてのみ確定させる将来分(Phase6-3以降で使用): ADJUSTMENT / DAMAGE / DISPOSAL / RETURN / TRANSFER
 */
import * as v from "valibot";

export const STOCK_TRANSACTION_TYPES = [
  "RECEIPT",
  "SHIPMENT",
  "ADJUSTMENT",
  "DAMAGE",
  "DISPOSAL",
  "RETURN",
  "TRANSFER",
] as const;

export type StockTransactionType = (typeof STOCK_TRANSACTION_TYPES)[number];

export const stockTransactionTypeSchema = v.picklist(STOCK_TRANSACTION_TYPES);

// stocks.qualityStatus / stock_transactions.qualityStatus の許容値は packages/shared/src/inventory/stock-quality-status.ts に置く(ここは再公開)
export {
  STOCK_QUALITY_STATUSES,
  stockQualityStatusSchema,
  type StockQualityStatus,
} from "shared/inventory/stock-quality-status";
