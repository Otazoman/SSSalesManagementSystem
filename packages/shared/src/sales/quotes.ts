import * as v from "valibot";
import { quantityDecimals } from "../validation/quantity-decimals";

// TSK-019 段階D(文書): 見積の入力の定義(valibot)の本体。backend の routes/sales/quotes/quote.schema.ts はここを再公開する。
// 下の「応答」は backend の service が返す形を、JSON で受け取る形(日時は文字列)で書いたもの。

// Helper: null, undefined, 空文字を安全に受容して文字列を返す
const optionalString = v.optional(v.nullable(v.string()));

// Helper: 数値、または数値に変換可能な文字列/null/undefinedを安全に受容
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

// Item4-c: OTPダウンロードリクエスト(外部公開エンドポイント用)
export const RequestDownloadOtpSchema = v.object({
  email: v.optional(v.pipe(
    v.string(),
    v.email("有効なメールアドレス形式で入力してください"),
  )),
});
export type RequestDownloadOtpInput = v.InferOutput<
  typeof RequestDownloadOtpSchema
>;

export const VerifyDownloadOtpSchema = v.object({
  email: v.optional(v.pipe(
    v.string(),
    v.email("有効なメールアドレス形式で入力してください"),
  )),
  // 桁数は会社設定(otp_digit_count)で可変のため、ここでは「数字のみ・妥当な桁数レンジ」の緩い検証に留め、
  // 実際の一致判定はサービス層でDB保存済みのコードと直接比較する
  otp: v.pipe(
    v.string(),
    v.regex(/^\d{4,8}$/, "確認コードは4〜8桁の数字で入力してください"),
  ),
});
export type VerifyDownloadOtpInput = v.InferOutput<
  typeof VerifyDownloadOtpSchema
>;

// 一覧検索クエリのバリデーション
export const SearchQuotesQuerySchema = v.object({
  id: v.optional(v.string()),
  title: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  partnerId: v.optional(v.string()),
  status: v.optional(v.string()),
  itemName: v.optional(v.string()),
  salesPerson: v.optional(v.string()),
  // BUG-162: 番号(id)または件名(title)の部分一致(伝票を一覧から選ぶ画面用。他の条件とは AND)
  keyword: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

// 明細行の型 (v.looseObject で inputType など未知のプロパティを許容)
export const QuoteItemSchema = v.looseObject({
  itemId: v.string(),
  itemName: optionalString,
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
});

// 添付ファイルの型
export const QuoteAttachmentInputSchema = v.looseObject({
  fileName: v.string(),
  storageType: v.string(),
  attachmentR2Path: optionalString,
  externalUrl: optionalString,
  fileType: v.optional(v.string()),
});

// 見積登録・更新 JSON ペイロード用 (v.looseObject で customerName, isRevisionUp など未知のプロパティを許容)
export const QuotePayloadSchema = v.looseObject({
  id: optionalString,
  title: optionalString,
  // 取引先は必須(quotes.partner_id は NOT NULL)。未指定・空欄は 400 にする。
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
  customerName: optionalString,
  quoteDate: v.string(),
  validUntil: optionalString,
  status: optionalString,
  totalAmount: optionalNumber,
  taxAmount: optionalNumber,
  memo: optionalString,
  terms: optionalString,
  companyDepartment: optionalString,
  company_department: optionalString,
  // Item4-d: 自社担当者(employeeNumber)。以前のsalesPerson/salesPersonId(userId)は廃止
  salesPersonEmployeeNumber: optionalString,
  // Item7残課題(見積へも展開): 営業担当とは別の、実際にこの伝票を入力する担当者
  inputPersonEmployeeNumber: optionalString,
  companyName: optionalString,
  companyZip: optionalString,
  companyAddress: optionalString,
  companyTel: optionalString,
  companyFax: optionalString,
  deliveryDate: optionalString,
  deliveryPlace: optionalString,
  paymentTerms: optionalString,
  // 追加要望: プロジェクト。受注作成時にそのまま引き継ぐ
  projectId: optionalString,
  updatedBy: optionalString,
  historyComment: optionalString,
  items: v.optional(v.array(QuoteItemSchema)),
  attachments: v.optional(v.array(QuoteAttachmentInputSchema)),
});

// メール一括送信リクエスト
export const BulkSendEmailSchema = v.looseObject({
  quoteIds: v.array(v.string()),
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

export type SearchQuotesQuery = v.InferOutput<typeof SearchQuotesQuerySchema>;
export type QuotePayload = v.InferOutput<typeof QuotePayloadSchema>;
export type BulkSendEmailInput = v.InferOutput<typeof BulkSendEmailSchema>;

// ---- 応答(段階D)。backend の service が返す形を書く。日時は JSON では ISO 文字列(frontend は InferInput の string) ----
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 添付1件(quote_attachments 行)
export const quoteAttachmentRecordSchema = v.object({
  id: v.string(),
  quoteId: v.string(),
  fileName: v.string(),
  storageType: v.string(),
  attachmentR2Path: v.nullable(v.string()),
  externalUrl: v.nullable(v.string()),
  fileType: v.string(),
  uploadedById: v.string(),
  uploadedAt: jsonDateTime,
});

// 添付1件(詳細の応答。ダウンロード用の URL を足す)
export const quoteAttachmentWithDownloadUrlSchema = v.object({
  ...quoteAttachmentRecordSchema.entries,
  downloadUrl: v.nullable(v.string()),
});

// 見積ヘッダー1件(quotes 行 + 監査列 + 取引先の旧名 customerId)。明細・添付は含まない
export const quoteHeaderRecordSchema = v.object({
  id: v.string(),
  title: v.nullable(v.string()),
  partnerId: v.string(),
  customerId: v.string(),
  quoteDate: jsonDateTime,
  validUntil: v.nullable(jsonDateTime),
  status: v.string(),
  lostDate: v.nullable(v.string()),
  lostReason: v.nullable(v.string()),
  currentApprovalLayer: v.number(),
  approvalFlowId: v.nullable(v.string()),
  totalAmount: v.number(),
  taxAmount: v.number(),
  memo: v.nullable(v.string()),
  terms: v.nullable(v.string()),
  companyName: v.nullable(v.string()),
  companyDepartment: v.nullable(v.string()),
  companyAddress: v.nullable(v.string()),
  companyTel: v.nullable(v.string()),
  companyFax: v.nullable(v.string()),
  deliveryDate: v.nullable(v.string()),
  deliveryPlace: v.nullable(v.string()),
  paymentTerms: v.nullable(v.string()),
  salesPersonEmployeeNumber: v.nullable(v.string()),
  inputPersonEmployeeNumber: v.nullable(v.string()),
  projectId: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧の1件(ヘッダー + 添付の配列)
export const quoteRecordSchema = v.object({
  ...quoteHeaderRecordSchema.entries,
  attachments: v.array(quoteAttachmentRecordSchema),
  // BUG-158: 変更申請が承認待ちか
  hasPendingUpdateRequest: v.boolean(),
});

// 明細1行(quote_items 行)
export const quoteItemRecordSchema = v.object({
  id: v.string(),
  quoteId: v.string(),
  itemId: v.nullable(v.string()),
  itemName: v.nullable(v.string()),
  inputType: v.nullable(v.string()),
  quantity: v.number(),
  unitPrice: v.number(),
  costPrice: v.nullable(v.number()),
  amount: v.number(),
  unitCode: v.nullable(v.string()),
  taxCategoryCode: v.nullable(v.string()),
  sortOrder: v.number(),
  memo: v.nullable(v.string()),
});

// 一覧: 配列、または page/limit 指定時は {data, pagination}(GET /api/quotes)
export const quoteListResponseSchema = v.union([
  v.array(quoteRecordSchema),
  v.object({
    data: v.array(quoteRecordSchema),
    pagination: v.object({
      page: v.number(),
      limit: v.number(),
      total: v.number(),
      totalPages: v.number(),
    }),
  }),
]);

// 詳細(GET /api/quotes/:id): ヘッダー + 明細 + 添付(downloadUrl 付き)
export const quoteDetailResponseSchema = v.object({
  ...quoteHeaderRecordSchema.entries,
  items: v.array(quoteItemRecordSchema),
  attachments: v.array(quoteAttachmentWithDownloadUrlSchema),
  // BUG-158: 変更申請が承認待ちか
  hasPendingUpdateRequest: v.boolean(),
});

// 登録・更新・削除などの応答(登録は id を返す。更新は返さない)
export const quoteMutationResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  id: v.optional(v.string()),
});

export type QuoteRecordRow = v.InferOutput<typeof quoteRecordSchema>;
export type QuoteDetailResponse = v.InferInput<typeof quoteDetailResponseSchema>;
export type QuoteListResponse = v.InferInput<typeof quoteListResponseSchema>;
