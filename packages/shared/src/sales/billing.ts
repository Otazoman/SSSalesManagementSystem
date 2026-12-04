import * as v from "valibot";
import { quantityDecimals } from "../validation/quantity-decimals";
import { salesInvoiceHeaderRecordSchema, salesInvoiceLineRecordSchema } from "./invoices";
import { refundRecordSchema } from "./refunds";

// TSK-019 段階D(文書): 請求(billing_headers)の入力・応答の定義。
// backend の billing.schema.ts はここから再公開する(検証の内容は変えない)。

// Item8 Phase4: 他の文書と同じヘルパー方針
const optionalString = v.optional(v.nullable(v.string()));

export const SearchBillingQuerySchema = v.object({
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
export type SearchBillingQuery = v.InferOutput<typeof SearchBillingQuerySchema>;

// K-4-3: 完全手動入力の明細行(売上計上を介さない請求)
export const ManualBillingItemSchema = v.object({
  itemName: v.pipe(v.string(), v.minLength(1, "品目名は必須です")),
  quantity: v.pipe(
    v.union([
      v.number(),
      v.pipe(v.string(), v.transform((val) => Number(val) || 0)),
    ]),
    quantityDecimals(),
  ),
  unitPrice: v.union([
    v.number(),
    v.pipe(v.string(), v.transform((val) => Number(val) || 0)),
  ]),
  taxCategoryCode: optionalString,
});

// 請求作成ペイロード。mode=PER_TRANSACTIONは明細(salesInvoiceIds/manualItems合計)が1件のみ許可
// (サービス層で検証)、PERIODICはperiodStart/periodEndが必須(サービス層で検証)。
// K-4-3: salesInvoiceIds(売上から選択)/manualItems(明細を直接入力)は排他ではなく併用も許可する
// (どちらか一方が最低1件あればよい、サービス層で検証)
export const CreateBillingPayloadSchema = v.object({
  partnerId: v.string(),
  mode: v.picklist(["PER_TRANSACTION", "PERIODIC"]),
  billingDate: v.string(),
  periodStart: optionalString,
  periodEnd: optionalString,
  title: optionalString,
  memo: optionalString,
  salesInvoiceIds: v.optional(v.array(v.string()), []),
  manualItems: v.optional(v.array(ManualBillingItemSchema), []),
});
export type CreateBillingPayload = v.InferOutput<typeof CreateBillingPayloadSchema>;

// 手動消込(入金記録)ペイロード
export const PaymentReceiptPayloadSchema = v.object({
  receivedDate: v.string(),
  amount: v.union([
    v.number(),
    v.pipe(
      v.string(),
      v.transform((val) => Number(val) || 0),
    ),
  ]),
  method: v.optional(v.picklist(["BANK_TRANSFER", "CASH", "OTHER"])),
  memo: optionalString,
  // REQ-030 手順4a: 入金が未消込額より少ない時、差額を理由つきで消込に含めて消込済みにする(FEE=振込手数料、DISCOUNT=値引、OTHER=その他)。
  // 差額(税込)は「未消込額 − 入金額」と同じにする
  adjustment: v.optional(
    v.object({
      reason: v.picklist(["FEE", "DISCOUNT", "OTHER"], "差額の理由は 振込手数料・値引・その他 のいずれかです"),
      amount: v.pipe(v.number("差額は数値で指定してください"), v.integer("差額は整数で指定してください"), v.minValue(1, "差額は1円以上で指定してください")),
    }),
  ),
});
export type PaymentReceiptPayload = v.InferOutput<typeof PaymentReceiptPayloadSchema>;

// K-4-4: 請求書の再送付(個別送信、quote.schema.tsのSingleSendEmailSchemaと同型)
export const SingleSendEmailSchema = v.looseObject({
  recipientEmail: v.pipe(
    v.string(),
    v.nonEmpty("送信先メールアドレスは必須です"),
    v.email("有効なメールアドレスの形式で入力してください"),
  ),
  fallbackOperatorId: v.optional(v.string()),
});

// 追加要望: 請求の一覧からの一括メール送信(sales-invoice.schema.tsのBulkSendEmailSchemaと同型)
export const BulkSendEmailSchema = v.looseObject({
  billingHeaderIds: v.array(v.string()),
  fallbackOperatorId: v.optional(v.string()),
});
export type BulkSendEmailInput = v.InferOutput<typeof BulkSendEmailSchema>;

// 追加要望: 請求書PDFのOTPダウンロード(外部公開エンドポイント用、sales-invoice.schema.tsと同型)
export const RequestDownloadOtpSchema = v.object({
  email: v.optional(v.pipe(v.string(), v.email("有効なメールアドレス形式で入力してください"))),
});
export type RequestDownloadOtpInput = v.InferOutput<typeof RequestDownloadOtpSchema>;

export const VerifyDownloadOtpSchema = v.object({
  email: v.optional(v.pipe(v.string(), v.email("有効なメールアドレス形式で入力してください"))),
  otp: v.pipe(
    v.string(),
    v.regex(/^\d{4,8}$/, "確認コードは4〜8桁の数字で入力してください"),
  ),
});
export type VerifyDownloadOtpInput = v.InferOutput<typeof VerifyDownloadOtpSchema>;

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 請求1件(billing_headers の行。監査列を含む)
export const billingHeaderRecordSchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  title: v.nullable(v.string()),
  billingDate: jsonDateTime,
  mode: v.string(),
  periodStart: v.nullable(jsonDateTime),
  periodEnd: v.nullable(jsonDateTime),
  status: v.string(),
  totalAmount: v.number(),
  taxAmount: v.number(),
  reconciledAmount: v.number(),
  reconciliationStatus: v.string(),
  invoicePdfR2Path: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  billingType: v.string(),
  salesOrderId: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
const paginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/sales-billing)
export const billingListResponseSchema = v.union([
  v.array(billingHeaderRecordSchema),
  v.object({
    data: v.array(billingHeaderRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 入金消込(payment_receipts の全列)。詳細の応答に付く
export const paymentReceiptRecordSchema = v.object({
  id: v.string(),
  billingHeaderId: v.string(),
  receivedDate: jsonDateTime,
  amount: v.number(),
  method: v.string(),
  memo: v.nullable(v.string()),
  cashReceiptId: v.nullable(v.string()),
  adjustmentAmount: v.number(),
  adjustmentReason: v.nullable(v.string()),
  reconciledById: v.string(),
  reconciledAt: jsonDateTime,
  approvalStatus: v.string(),
});

// 請求の明細1行(billing_items の全列)。売上を介する行は salesInvoice と invoiceItems が付く
// (売上を介さない完全手動の行は salesInvoice が null、invoiceItems は空)
export const billingItemDetailSchema = v.object({
  id: v.string(),
  billingHeaderId: v.string(),
  salesInvoiceId: v.nullable(v.string()),
  amount: v.number(),
  taxAmount: v.number(),
  sortOrder: v.number(),
  itemName: v.nullable(v.string()),
  quantity: v.nullable(v.number()),
  unitPrice: v.nullable(v.number()),
  taxCategoryCode: v.nullable(v.string()),
  salesInvoice: v.nullable(salesInvoiceHeaderRecordSchema),
  invoiceItems: v.array(salesInvoiceLineRecordSchema),
});

// 詳細(GET /api/sales-billing/:id): 請求の行に、明細・入金消込履歴・返金を加えたもの。
export const billingDetailSchema = v.object({
  ...billingHeaderRecordSchema.entries,
  items: v.array(billingItemDetailSchema),
  paymentReceipts: v.array(paymentReceiptRecordSchema),
  refunds: v.array(refundRecordSchema),
});

/** JSON で受け取る請求1件(frontend が使う型) */
export type BillingHeaderRecord = v.InferInput<typeof billingHeaderRecordSchema>;
/** backend の service が返す請求1件(DB の行。日時は Date) */
export type BillingHeaderRecordRow = v.InferOutput<typeof billingHeaderRecordSchema>;
