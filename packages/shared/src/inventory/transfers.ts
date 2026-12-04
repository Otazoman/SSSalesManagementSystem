// 倉庫間移動(stock_transfers / stock_transfer_items)の入力チェック・応答の定義。backend の入力チェック・service の型・frontend の型が同じ定義を使う。
// 本文(入力チェック)は backend の <name>.schema.ts から移した(ルールとメッセージは変えていない)。

import * as v from "valibot";
import { documentDateTime } from "./document-response";
import { quantityDecimals } from "../validation/quantity-decimals";

// REQ-006: 倉庫間移動の入力
export const CreateStockTransferSchema = v.object({
  sourceWarehouseId: v.pipe(v.string("移動元の倉庫は必須です"), v.minLength(1, "移動元の倉庫は必須です")),
  destinationWarehouseId: v.pipe(v.string("移動先の倉庫は必須です"), v.minLength(1, "移動先の倉庫は必須です")),
  shippedDate: v.pipe(v.string("出庫日は必須です"), v.minLength(1, "出庫日は必須です")),
  memo: v.optional(v.nullable(v.string())),
  items: v.pipe(
    v.array(
      v.object({
        itemId: v.pipe(v.string("品目は必須です"), v.minLength(1, "品目は必須です")),
        // 移動元が自社倉庫の時は必須(外部倉庫の時は、出荷指示の実績で決まる)
        locationId: v.optional(v.nullable(v.string())),
        lotNumber: v.optional(v.nullable(v.string())),
        qualityStatus: v.optional(v.nullable(v.string())),
        quantity: v.pipe(v.number("数量は数値で指定してください"), v.minValue(0.001, "数量は0より大きい値を指定してください"), quantityDecimals()),
      }),
    ),
    v.minLength(1, "明細を1件以上指定してください"),
  ),
  applicantDepartmentSurrogateId: v.optional(v.nullable(v.string())),
});
export type CreateStockTransferInput = v.InferOutput<typeof CreateStockTransferSchema>;

// 移動先(自社倉庫)での入庫。輸送中の残りまで、何回かに分けてできる
export const ReceiveStockTransferSchema = v.object({
  receivedDate: v.pipe(v.string("入庫日は必須です"), v.minLength(1, "入庫日は必須です")),
  items: v.pipe(
    v.array(
      v.object({
        transferItemId: v.pipe(v.string(), v.minLength(1, "移動の明細は必須です")),
        locationId: v.pipe(v.string("ロケーションは必須です"), v.minLength(1, "ロケーションは必須です")),
        quantity: v.pipe(v.number("数量は数値で指定してください"), v.minValue(0.001, "数量は0より大きい値を指定してください"), quantityDecimals()),
        inspectionStatus: v.optional(v.picklist(["PASSED", "DAMAGED", "QUARANTINE"]), "PASSED"),
      }),
    ),
    v.minLength(1, "明細を1件以上指定してください"),
  ),
  applicantDepartmentSurrogateId: v.optional(v.nullable(v.string())),
});
export type ReceiveStockTransferInput = v.InferOutput<typeof ReceiveStockTransferSchema>;

export const CloseStockTransferSchema = v.object({
  reason: v.pipe(v.string("理由は必須です"), v.trim(), v.minLength(1, "差異で完了する理由は必須です")),
});
export type CloseStockTransferInput = v.InferOutput<typeof CloseStockTransferSchema>;

export const SearchStockTransfersQuerySchema = v.object({
  status: v.optional(v.string()),
  warehouseId: v.optional(v.string()),
  keyword: v.optional(v.string()),
});
export type SearchStockTransfersQuery = v.InferOutput<typeof SearchStockTransfersQuerySchema>;

// ---- 応答 ----

// 倉庫間移動の明細1件(stock_transfer_items の全列)
export const stockTransferItemRecordSchema = v.object({
  id: v.string(),
  transferId: v.string(),
  itemId: v.string(),
  lotNumber: v.string(),
  accountCode: v.nullable(v.string()),
  sourceLocationId: v.nullable(v.string()),
  quantity: v.number(),
  receivedQuantity: v.number(),
  differenceQuantity: v.number(),
  sortOrder: v.number(),
});

// 倉庫間移動の伝票1件(stock_transfers の全列)
export const stockTransferRecordSchema = v.object({
  id: v.string(),
  sourceWarehouseId: v.string(),
  destinationWarehouseId: v.string(),
  shippedDate: documentDateTime,
  status: v.string(),
  shipmentId: v.nullable(v.string()),
  shipmentInstructionId: v.nullable(v.string()),
  receiptInstructionId: v.nullable(v.string()),
  closedReason: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: documentDateTime,
  updatedBy: v.string(),
  updatedAt: documentDateTime,
});

// 一覧(GET /api/stock-transfers): 伝票の行の配列。各行に明細(items)が付く(ページ送りは無い)
export const stockTransferListResponseSchema = v.array(
  v.object({
    ...stockTransferRecordSchema.entries,
    items: v.array(stockTransferItemRecordSchema),
  }),
);

// 詳細(GET /api/stock-transfers/:id): 伝票+明細(承認待ちの入庫数量つき)+出庫の状態+この移動の入庫
export const stockTransferDetailResponseSchema = v.object({
  ...stockTransferRecordSchema.entries,
  items: v.array(
    v.object({
      ...stockTransferItemRecordSchema.entries,
      pendingReceiptQuantity: v.number(),
    }),
  ),
  shipment: v.nullable(v.object({ id: v.string(), status: v.string() })),
  receipts: v.array(
    v.object({
      id: v.string(),
      status: v.string(),
      receivedDate: documentDateTime,
    }),
  ),
});

// 輸送中の在庫(GET /api/stock-transfers/in-transit): 在庫照会に出す行
export const stockTransferInTransitResponseSchema = v.array(
  v.object({
    transferId: v.string(),
    shippedDate: documentDateTime,
    sourceWarehouseId: v.string(),
    destinationWarehouseId: v.string(),
    itemId: v.string(),
    lotNumber: v.string(),
    quantity: v.number(),
  }),
);

// 作成の応答
export const stockTransferCreateResponseSchema = v.object({
  success: v.boolean(),
  id: v.string(),
  status: v.string(),
  message: v.string(),
});

// 入庫の応答(移動先での入庫の伝票のID と、入庫後の伝票の状態)
export const stockTransferReceiveResponseSchema = v.object({
  success: v.boolean(),
  receiptId: v.string(),
  status: v.string(),
  message: v.string(),
});

// 差異で完了の応答
export const stockTransferCloseResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

export type StockTransferRecord = v.InferInput<typeof stockTransferRecordSchema>;
export type StockTransferItemRecord = v.InferInput<typeof stockTransferItemRecordSchema>;
export type StockTransferDetailResponse = v.InferInput<typeof stockTransferDetailResponseSchema>;
/** 輸送中の在庫の1行(JSON で受け取る形) */
export type StockTransferInTransitRow = v.InferInput<typeof stockTransferInTransitResponseSchema>[number];
