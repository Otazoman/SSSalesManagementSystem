import * as v from "valibot";

// TSK-019 段階D(文書): 単体入金(cash_receipts)の入力・応答の定義。
// backend の cash-receipts.schema.ts はここから再公開する(検証の内容は変えない)。

// 追加要望L-1-a: 単体入金(請求を介さない入金。後から請求へ紐づけて消込する)
export const CASH_RECEIPT_METHODS = ["BANK_TRANSFER", "CASH", "OTHER"] as const;

export const SearchCashReceiptsQuerySchema = v.object({
  partnerId: v.optional(v.string()),
  // UNLINKED(未紐づけ) / LINKED(請求に紐づけ済み) / all
  status: v.optional(v.picklist(["UNLINKED", "LINKED", "all"])),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
});
export type SearchCashReceiptsQuery = v.InferOutput<typeof SearchCashReceiptsQuerySchema>;

export const RegisterCashReceiptSchema = v.object({
  partnerId: v.pipe(v.string(), v.minLength(1, "取引先は必須です")),
  receiptDate: v.pipe(v.string(), v.minLength(1, "入金日は必須です")),
  amount: v.pipe(v.number("金額は数値で指定してください"), v.integer("金額は整数で指定してください"), v.minValue(1, "金額は1円以上で指定してください")),
  method: v.optional(v.picklist(CASH_RECEIPT_METHODS), "BANK_TRANSFER"),
  memo: v.optional(v.nullable(v.string())),
});
export type RegisterCashReceiptPayload = v.InferOutput<typeof RegisterCashReceiptSchema>;

export const LinkCashReceiptSchema = v.object({
  billingHeaderId: v.pipe(v.string(), v.minLength(1, "紐づけ先の請求は必須です")),
});
export type LinkCashReceiptPayload = v.InferOutput<typeof LinkCashReceiptSchema>;

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 単体入金1件(DB の cash_receipts 行。監査列を含む)。詳細(GET /:id)の応答
export const cashReceiptRecordSchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  receiptDate: jsonDateTime,
  amount: v.number(),
  method: v.string(),
  memo: v.nullable(v.string()),
  status: v.string(),
  billingHeaderId: v.nullable(v.string()),
  linkedAt: v.nullable(jsonDateTime),
  approvalStatus: v.string(),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧の1件: 単体入金の行に、返金した額(承認申請中を含む)を添える
export const cashReceiptListItemSchema = v.object({
  ...cashReceiptRecordSchema.entries,
  refundedAmount: v.number(),
});

// 一覧(GET /api/sales-cash-receipts): 入金の配列
export const cashReceiptListResponseSchema = v.array(cashReceiptListItemSchema);

// 登録の応答(POST /register)。承認が有効な時は journalPosted が無い
export const registerCashReceiptResponseSchema = v.object({
  success: v.boolean(),
  id: v.string(),
  message: v.string(),
  journalPosted: v.optional(v.boolean()),
});

// 削除の応答(DELETE /:id)
export const deleteCashReceiptResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

/** JSON で受け取る単体入金1件(frontend が使う型) */
export type CashReceiptRecord = v.InferInput<typeof cashReceiptRecordSchema>;
/** JSON で受け取る一覧の1件(返金した額つき・frontend が使う型) */
export type CashReceiptListRecord = v.InferInput<typeof cashReceiptListItemSchema>;
/** backend の service が返す単体入金1件(DB の行。日時は Date) */
export type CashReceiptRecordRow = v.InferOutput<typeof cashReceiptRecordSchema>;

// 単体入金の請求への紐づけ(消込)の応答。承認待ちの時は approvalPending、仕訳を作れた時は journalPosted つき
export const cashReceiptLinkResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  reconciledAmount: v.number(),
  reconciliationStatus: v.string(),
  advanceAmount: v.number(),
  advanceCashReceiptId: v.nullable(v.string()),
  approvalPending: v.optional(v.literal(true)),
  journalPosted: v.optional(v.boolean()),
});
