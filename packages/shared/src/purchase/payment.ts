import * as v from "valibot";
import { paginationMetaSchema } from "../master/units";
import { receiptHeaderRecordSchema } from "../inventory/receipts";
import { purchaseOrderRecordSchema } from "./orders";
import { purchaseRecognitionHeaderRecordSchema } from "./recognitions";
import { purchaseRefundRecordSchema } from "./refunds";


// Item10 Phase5: billing.schema.tsと同じヘルパー方針
const optionalString = v.optional(v.nullable(v.string()));

export const SearchPaymentQuerySchema = v.object({
  id: v.optional(v.string()),
  title: v.optional(v.string()),
  partnerId: v.optional(v.string()),
  mode: v.optional(v.string()),
  status: v.optional(v.string()),
  reconciliationStatus: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

const numberish = v.union([
  v.number(),
  v.pipe(
    v.string(),
    v.transform((val) => Number(val) || 0),
  ),
]);

// K-5-1: 検収記録(item_receipt_headers)を仕入計上を介さず直接支払対象にする際の選択行。
// 発注紐付きの検収は金額をサービス層で自動計算するためamount/taxAmountは省略可。発注非依存の検収
// (単価情報を持たない)の場合はサービス層が必須とし、未指定なら400を返す
export const ItemReceiptPaymentItemSchema = v.object({
  id: v.string(),
  amount: v.optional(numberish),
  taxAmount: v.optional(numberish),
});

// K-5-3: 完全手動入力の明細行(購買申請・発注・検収・仕入いずれにも紐づかない支払)。
// billing_itemsと異なり数量×単価の内訳は持たず、支払金額(税込)とその内消費税を直接入力する
// (支払側は対外文書を発行しないため、税区分マスタからの計算は不要という基本方針による)
export const ManualPaymentItemSchema = v.object({
  itemName: v.pipe(v.string(), v.minLength(1, "品目名は必須です")),
  amount: numberish,
  taxAmount: v.optional(numberish, 0),
});

// 支払確定ペイロード。mode=PER_TRANSACTIONはpurchaseRecognitionIds/itemReceipts/manualItemsの
// 合計が1件のみ許可(サービス層で検証)、PERIODICはperiodStart/periodEndが必須(サービス層で検証)。
// K-5-1/K-5-3: 3つの起点(仕入計上/検収記録/完全手動)は排他ではなく併用可能(合計1件以上あればよい)
export const CreatePaymentPayloadSchema = v.object({
  partnerId: v.string(),
  mode: v.picklist(["PER_TRANSACTION", "PERIODIC"]),
  paymentDate: v.string(),
  periodStart: optionalString,
  periodEnd: optionalString,
  title: optionalString,
  memo: optionalString,
  purchaseRecognitionIds: v.optional(v.array(v.string()), []),
  itemReceipts: v.optional(v.array(ItemReceiptPaymentItemSchema), []),
  manualItems: v.optional(v.array(ManualPaymentItemSchema), []),
});

// 手動消込(支払実績記録)ペイロード
export const PaymentDisbursementPayloadSchema = v.object({
  paidDate: v.string(),
  amount: v.union([
    v.number(),
    v.pipe(
      v.string(),
      v.transform((val) => Number(val) || 0),
    ),
  ]),
  method: v.optional(v.picklist(["BANK_TRANSFER", "CASH", "OTHER"])),
  memo: optionalString,
  // REQ-030 手順4b: 支払が未消込額より少ない時、差額を理由つきで消込に含めて消込済みにする(FEE=振込手数料、DISCOUNT=値引、OTHER=その他)。
  // 差額(税込)は「未消込額 − 支払額」と同じにする
  adjustment: v.optional(
    v.object({
      reason: v.picklist(["FEE", "DISCOUNT", "OTHER"], "差額の理由は 振込手数料・値引・その他 のいずれかです"),
      amount: v.pipe(v.number("差額は数値で指定してください"), v.integer("差額は整数で指定してください"), v.minValue(1, "差額は1円以上で指定してください")),
    }),
  ),
});

// ファームバンキング: 全銀「総合振込」フォーマットの振込データファイル作成ペイロード
export const ExportFirmBankingPayloadSchema = v.object({
  paymentHeaderIds: v.pipe(
    v.array(v.string()),
    v.minLength(1, "振込対象の支払を1件以上選択してください"),
  ),
  transferDate: v.string(),
});

export type SearchPaymentQuery = v.InferOutput<typeof SearchPaymentQuerySchema>;
export type ExportFirmBankingPayload = v.InferOutput<typeof ExportFirmBankingPayloadSchema>;
export type CreatePaymentPayload = v.InferOutput<typeof CreatePaymentPayloadSchema>;
export type PaymentDisbursementPayload = v.InferOutput<typeof PaymentDisbursementPayloadSchema>;

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す(units.ts と同じ作り)
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 支払1件(DB の payment_headers 行。監査列を含む)
export const paymentRecordSchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  title: v.nullable(v.string()),
  paymentDate: jsonDateTime,
  mode: v.string(),
  periodStart: v.nullable(jsonDateTime),
  periodEnd: v.nullable(jsonDateTime),
  status: v.string(),
  totalAmount: v.number(),
  taxAmount: v.number(),
  reconciledAmount: v.number(),
  reconciliationStatus: v.string(),
  memo: v.nullable(v.string()),
  paymentType: v.string(),
  orderId: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 支払の明細1行(payment_header_items 行)。参照先(仕入・検収・前払の発注)は詳細の応答だけに付く
const paymentHeaderItemRecordSchema = v.object({
  id: v.string(),
  paymentHeaderId: v.string(),
  purchaseRecognitionId: v.nullable(v.string()),
  itemReceiptId: v.nullable(v.string()),
  itemName: v.nullable(v.string()),
  amount: v.number(),
  taxAmount: v.number(),
  sortOrder: v.number(),
});

// 詳細の明細1行: 明細の行 + 参照先の仕入・検収・前払の発注(参照が無ければ null)。参照先は DB の行そのもの
// 参照先の仕入・検収・発注は、DB の行そのもの(全列)。前払の発注は isPaid=true の時だけ付く
const paymentDetailItemSchema = v.object({
  ...paymentHeaderItemRecordSchema.entries,
  purchaseRecognition: v.nullable(purchaseRecognitionHeaderRecordSchema),
  itemReceipt: v.nullable(receiptHeaderRecordSchema),
  advanceOrder: v.nullable(purchaseOrderRecordSchema),
});

// 支払消込(payment_disbursements 行)。詳細の応答に付く
const paymentDisbursementRecordSchema = v.object({
  id: v.string(),
  paymentHeaderId: v.string(),
  paidDate: jsonDateTime,
  amount: v.number(),
  // BANK_TRANSFER=銀行振込、CASH=現金、OTHER=その他
  method: v.string(),
  memo: v.nullable(v.string()),
  reconciledById: v.string(),
  reconciledAt: jsonDateTime,
  adjustmentAmount: v.number(),
  adjustmentReason: v.nullable(v.string()),
  cashDisbursementId: v.nullable(v.string()),
  approvalStatus: v.string(),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/purchase-payments)
export const paymentListResponseSchema = v.union([
  v.array(paymentRecordSchema),
  v.object({
    data: v.array(paymentRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 詳細(GET /api/purchase-payments/:id): 支払 + 明細 + 手動消込 + 仕入先からの返金
export const paymentDetailResponseSchema = v.object({
  ...paymentRecordSchema.entries,
  items: v.array(paymentDetailItemSchema),
  disbursements: v.array(paymentDisbursementRecordSchema),
  refunds: v.array(purchaseRefundRecordSchema),
});

// 支払作成モーダル「検収から選択」の候補一覧(GET /api/purchase-payments/candidate-item-receipts)
export const candidateItemReceiptsResponseSchema = v.array(
  v.object({
    id: v.string(),
    partnerId: v.string(),
    receivedDate: v.string(),
    supplierInvoiceNumber: v.nullable(v.string()),
    computedAmount: v.nullable(v.number()),
    computedTaxAmount: v.nullable(v.number()),
    requiresManualAmount: v.boolean(),
    linkedRecognitionIds: v.array(v.string()),
    linkedRecognitionPaid: v.boolean(),
  }),
);

// 支払作成モーダル「仕入から選択」の候補一覧(GET /api/purchase-payments/candidate-recognitions)
export const candidateRecognitionsResponseSchema = v.array(
  v.object({
    id: v.string(),
    title: v.nullable(v.string()),
    partnerId: v.string(),
    recognitionDate: v.string(),
    documentType: v.string(),
    totalAmount: v.number(),
    taxAmount: v.number(),
    linkedReceiptIds: v.array(v.string()),
    linkedReceiptPaid: v.boolean(),
    isAdvancePrepaid: v.boolean(),
    advanceOrderId: v.nullable(v.string()),
    advancePaidAt: v.nullable(v.string()),
  }),
);

export type PaymentRecord = v.InferInput<typeof paymentRecordSchema>;
/** backend の service が返す支払1件(DB の行。日時は Date) */
export type PaymentRecordRow = v.InferOutput<typeof paymentRecordSchema>;
