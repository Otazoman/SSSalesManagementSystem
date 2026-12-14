// TSK-019 段階D(文書): 売上計上書(sales_invoices)の入力・応答の定義。
// 下の入力の定義は backend の sales-invoice.schema.ts から移した(中身は変えていない)。
// backend の sales-invoice.schema.ts はここから再公開する。
import * as v from "valibot";
import { quantityDecimals } from "../validation/quantity-decimals";

// Item8: quote.schema.tsと同じヘルパー方針
const optionalString = v.optional(v.nullable(v.string()));

const optionalNumber = v.optional(
  v.nullable(
    v.union([
      v.number(),
      v.pipe(
        v.string(),
        v.transform((val) => (val === "" ? 0 : Number(val))),
      ),
    ]),
  ),
);

// 一覧検索クエリのバリデーション
export const SearchSalesInvoicesQuerySchema = v.object({
  id: v.optional(v.string()),
  title: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  partnerId: v.optional(v.string()),
  salesOrderId: v.optional(v.string()),
  status: v.optional(v.string()),
  documentType: v.optional(v.string()),
  billingStatus: v.optional(v.string()),
  // BUG-127: "true" なら、請求に載せられる売上だけにする(前受済みの受注から作った売上(SALE)は、前受金で充当済みのため除く)
  billable: v.optional(v.string()),
  itemName: v.optional(v.string()),
  salesPerson: v.optional(v.string()),
  // BUG-162: 番号(id)または件名(title)の部分一致(伝票を一覧から選ぶ画面用。他の条件とは AND)
  keyword: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

// 明細行の型(v.looseObjectで未知プロパティを許容)
// Item8: sourceOrderItemIdは受注明細単位で売上を起こす場合の参照(単独売上/受注ヘッダー単位の場合はnull)
export const SalesInvoiceItemSchema = v.looseObject({
  itemId: v.string(),
  itemName: optionalString,
  sourceOrderItemId: optionalString,
  quantity: v.pipe(
    v.union([
      v.number(),
      v.pipe(
        v.string(),
        v.transform((val) => Number(val) || 0),
      ),
    ]),
    quantityDecimals(),
  ),
  unitPrice: v.union([
    v.number(),
    v.pipe(
      v.string(),
      v.transform((val) => Number(val) || 0),
    ),
  ]),
  costPrice: optionalNumber,
  memo: optionalString,
  unitCode: optionalString,
  taxCategoryCode: optionalString,
  // K-2-b: 明細単位で個別セットする勘定科目(未設定なら品目マスタのaccountCodeを使う)
  accountCode: optionalString,
});

export const SalesInvoiceAttachmentInputSchema = v.looseObject({
  fileName: v.string(),
  storageType: v.string(),
  attachmentR2Path: optionalString,
  externalUrl: optionalString,
  fileType: v.optional(v.string()),
});

// 売上登録・更新 JSONペイロード
export const SalesInvoicePayloadSchema = v.looseObject({
  id: optionalString,
  title: optionalString,
  // 取引先は必須(sales_invoices.partner_id は NOT NULL)。未指定・空欄は 400 にする。
  // キーが無い時も日本語の文言を返すよう、optional に既定値 "" を付けて下の必須チェックを通す
  partnerId: v.optional(
    v.pipe(
      v.string("取引先を選択してください"),
      v.trim(),
      v.minLength(1, "取引先を選択してください"),
    ),
    "",
  ),
  customerId: optionalString,
  salesOrderId: optionalString,
  invoiceDate: v.string(),
  status: optionalString,
  // SALE(既定)/RETURN/DISCOUNT/CORRECTION
  documentType: optionalString,
  originalInvoiceId: optionalString,
  totalAmount: optionalNumber,
  taxAmount: optionalNumber,
  memo: optionalString,
  companyDepartment: optionalString,
  company_department: optionalString,
  salesPersonEmployeeNumber: optionalString,
  inputPersonEmployeeNumber: optionalString,
  companyName: optionalString,
  companyZip: optionalString,
  companyAddress: optionalString,
  companyTel: optionalString,
  companyFax: optionalString,
  paymentTerms: optionalString,
  // 追加要望: プロジェクト。受注からそのまま引き継ぐ。受注に依存しない単独売上の場合は手動選択できる
  projectId: optionalString,
  updatedBy: optionalString,
  historyComment: optionalString,
  items: v.optional(v.array(SalesInvoiceItemSchema)),
  attachments: v.optional(v.array(SalesInvoiceAttachmentInputSchema)),
});

// K-4-1: OTPダウンロードリクエスト(外部公開エンドポイント用、quote.schema.tsと同型)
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

// メール一括送信リクエスト
export const BulkSendEmailSchema = v.looseObject({
  invoiceIds: v.array(v.string()),
  fallbackOperatorId: v.optional(v.string()),
});

// 単独メール送信リクエスト
export const SingleSendEmailSchema = v.looseObject({
  recipientEmail: v.pipe(
    v.string(),
    v.nonEmpty("送信先メールアドレスは必須です"),
    v.email("有効なメールアドレスの形式で入力してください"),
  ),
  fallbackOperatorId: v.optional(v.string()),
});

export type SearchSalesInvoicesQuery = v.InferOutput<
  typeof SearchSalesInvoicesQuerySchema
>;
export type SalesInvoicePayload = v.InferOutput<typeof SalesInvoicePayloadSchema>;
export type BulkSendEmailInput = v.InferOutput<typeof BulkSendEmailSchema>;

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 売上1件のヘッダー(sales_invoices の全列。監査列を含む)。添付は含まない
export const salesInvoiceHeaderRecordSchema = v.object({
  id: v.string(),
  title: v.nullable(v.string()),
  partnerId: v.string(),
  salesOrderId: v.nullable(v.string()),
  invoiceDate: jsonDateTime,
  status: v.string(),
  documentType: v.string(),
  originalInvoiceId: v.nullable(v.string()),
  currentApprovalLayer: v.number(),
  approvalFlowId: v.nullable(v.string()),
  totalAmount: v.number(),
  taxAmount: v.number(),
  memo: v.nullable(v.string()),
  companyName: v.nullable(v.string()),
  companyDepartment: v.nullable(v.string()),
  companyAddress: v.nullable(v.string()),
  companyTel: v.nullable(v.string()),
  companyFax: v.nullable(v.string()),
  paymentTerms: v.nullable(v.string()),
  salesPersonEmployeeNumber: v.nullable(v.string()),
  inputPersonEmployeeNumber: v.nullable(v.string()),
  billingStatus: v.string(),
  projectId: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 添付1件(sales_invoice_attachments の全列)
export const salesInvoiceAttachmentRecordSchema = v.object({
  id: v.string(),
  salesInvoiceId: v.string(),
  fileName: v.string(),
  storageType: v.string(),
  attachmentR2Path: v.nullable(v.string()),
  externalUrl: v.nullable(v.string()),
  fileType: v.string(),
  uploadedById: v.string(),
  uploadedAt: jsonDateTime,
});

// 売上1件(一覧の要素): ヘッダー + 添付
export const salesInvoiceRecordSchema = v.object({
  ...salesInvoiceHeaderRecordSchema.entries,
  attachments: v.array(salesInvoiceAttachmentRecordSchema),
  // BUG-158: 変更申請が承認待ちか
  hasPendingUpdateRequest: v.boolean(),
});

// 明細1行(sales_invoice_items の全列)。詳細の応答に付く
export const salesInvoiceLineRecordSchema = v.object({
  id: v.string(),
  salesInvoiceId: v.string(),
  sourceOrderItemId: v.nullable(v.string()),
  itemId: v.nullable(v.string()),
  itemName: v.nullable(v.string()),
  inputType: v.nullable(v.string()),
  quantity: v.number(),
  unitPrice: v.number(),
  costPrice: v.nullable(v.number()),
  amount: v.number(),
  unitCode: v.nullable(v.string()),
  taxCategoryCode: v.nullable(v.string()),
  accountCode: v.nullable(v.string()),
  sortOrder: v.number(),
  memo: v.nullable(v.string()),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/sales-invoices)
const paginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});
export const salesInvoiceListResponseSchema = v.union([
  v.array(salesInvoiceRecordSchema),
  v.object({
    data: v.array(salesInvoiceRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 詳細(GET /api/sales-invoices/:id): 売上の行に、明細行と添付(downloadUrl つき)を加えたもの
export const salesInvoiceDetailAttachmentSchema = v.object({
  ...salesInvoiceAttachmentRecordSchema.entries,
  downloadUrl: v.nullable(v.string()),
});
export const salesInvoiceDetailSchema = v.object({
  ...salesInvoiceHeaderRecordSchema.entries,
  items: v.array(salesInvoiceLineRecordSchema),
  attachments: v.array(salesInvoiceDetailAttachmentSchema),
  // BUG-158: 変更申請が承認待ちか
  hasPendingUpdateRequest: v.boolean(),
});

/** JSON で受け取る売上1件(frontend が使う型) */
export type SalesInvoiceRecord = v.InferInput<typeof salesInvoiceRecordSchema>;
/** backend の service が返す売上1件(DB の行。日時は Date) */
export type SalesInvoiceRecordRow = v.InferOutput<typeof salesInvoiceRecordSchema>;

// TSK-019 段階D(参照系 GET の応答): 受注明細ごとの売上残数量(GET /api/sales-invoices/order-progress/:salesOrderId)
export const salesInvoiceOrderProgressResponseSchema = v.array(
  v.object({
    salesOrderItemId: v.string(),
    itemId: v.nullable(v.string()),
    itemName: v.nullable(v.string()),
    inputType: v.nullable(v.string()),
    quantity: v.number(),
    unitPrice: v.number(),
    unitCode: v.nullable(v.string()),
    taxCategoryCode: v.nullable(v.string()),
    accountCode: v.nullable(v.string()),
    basisQuantity: v.number(),
    invoicedQuantity: v.number(),
    remainingQuantity: v.number(),
    basis: v.picklist(["SHIPPED", "ORDERED"]),
  }),
);
