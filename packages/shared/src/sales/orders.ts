import * as v from "valibot";
import { quantityDecimals } from "../validation/quantity-decimals";

// TSK-019 段階D(文書): 受注の入力の定義(valibot)の本体。backend の routes/sales/orders/sales-order.schema.ts はここを再公開する。
// 下の「応答」は backend の service が返す形を、JSON で受け取る形(日時は文字列)で書いたもの。

// Helper: null, undefined, 空文字を安全に受容して文字列を返す
const optionalString = v.optional(v.nullable(v.string()));

// 新規要望(2026-10-18): 明細行の納期用。null/undefined/空文字、またはYYYY-MM-DD形式のみ受け付ける
const optionalDate = v.optional(
  v.nullable(
    v.pipe(
      v.string(),
      v.regex(/^(\d{4}-\d{2}-\d{2})?$/, "納期はYYYY-MM-DD形式で入力してください"),
    ),
  ),
);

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

// Item7: OTPダウンロードリクエスト(外部公開エンドポイント用、quotesと同型)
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
  otp: v.pipe(
    v.string(),
    v.regex(/^\d{4,8}$/, "確認コードは4〜8桁の数字で入力してください"),
  ),
});
export type VerifyDownloadOtpInput = v.InferOutput<
  typeof VerifyDownloadOtpSchema
>;

// 一覧検索クエリのバリデーション
export const SearchOrdersQuerySchema = v.object({
  id: v.optional(v.string()),
  title: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  partnerId: v.optional(v.string()),
  status: v.optional(v.string()),
  itemName: v.optional(v.string()),
  salesPerson: v.optional(v.string()),
  sourceQuoteId: v.optional(v.string()),
  // REQ-030 手順7: 前受・前払の絞り込み(ADVANCE=前受・前払の取引すべて、UNSETTLED=まだ前受済・前払済でない、SETTLED=前受済・前払済)
  advanceStatus: v.optional(v.picklist(["ADVANCE", "UNSETTLED", "SETTLED"])),
  // Item7残課題2-5: バックオーダー(引当不足)がある受注のみで絞り込む("true"のみ有効)
  hasBackorder: v.optional(v.string()),
  // 追加要望: 注残(承認済みの売上計上がまだ受注数量に満たない明細を持つ)がある受注のみで
  // 絞り込む("true"のみ有効)
  hasUnrecognizedSales: v.optional(v.string()),
  // BUG-162: 番号(id)または件名(title)の部分一致(伝票を一覧から選ぶ画面用。他の条件とは AND)
  keyword: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

// 明細行の型 (v.looseObject で未知のプロパティを許容)
export const SalesOrderItemSchema = v.looseObject({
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
  // K-2-b: 明細単位で個別セットする勘定科目(未設定なら品目マスタのaccountCodeを使う)
  accountCode: optionalString,
  // Item7: どの見積明細に由来するか(見積からの受注作成時のみ設定、表示用トレーサビリティのみ)
  sourceQuoteItemId: optionalString,
  // Item7残課題2-5: 倉庫×数量の内訳リクエスト(JSON文字列)。未指定なら引当実行時に自動でFIFO割当する
  warehouseAllocationRequest: optionalString,
  // 新規要望(2026-10-18): 明細行ごとの納期(YYYY-MM-DD)
  deliveryDate: optionalDate,
});

// 添付ファイルの型
export const SalesOrderAttachmentInputSchema = v.looseObject({
  fileName: v.string(),
  storageType: v.string(),
  attachmentR2Path: optionalString,
  externalUrl: optionalString,
  fileType: v.optional(v.string()),
});

// 受注登録・更新 JSON ペイロード用
export const SalesOrderPayloadSchema = v.looseObject({
  id: optionalString,
  title: optionalString,
  // 取引先は必須(sales_orders.partner_id は NOT NULL)。未指定・空欄は 400 にする。
  // キーが無い時も日本語の文言を返すよう、optional に既定値 "" を付けて下の必須チェックを通す
  partnerId: v.optional(
    v.pipe(
      v.string("取引先を選択してください"),
      v.trim(),
      v.minLength(1, "取引先を選択してください"),
    ),
    "",
  ),
  // Item7: 見積起点の受注作成時、どの見積由来かを記録する(スナップショット方式、数量消込はしない)
  sourceQuoteId: optionalString,
  orderDate: v.string(),
  status: optionalString,
  totalAmount: optionalNumber,
  taxAmount: optionalNumber,
  memo: optionalString,
  terms: optionalString,
  companyDepartment: optionalString,
  salesPersonEmployeeNumber: optionalString,
  // Item7残課題: 営業担当(見積から引き継ぐ)とは別に、実際にこの伝票を入力する担当者
  inputPersonEmployeeNumber: optionalString,
  companyName: optionalString,
  companyAddress: optionalString,
  companyTel: optionalString,
  companyFax: optionalString,
  deliveryDate: optionalString,
  deliveryPlace: optionalString,
  // 新規要望(2026-09-23): 取引先ごとの複数納品先(partner_delivery_destinations)からの選択
  deliveryDestinationId: optionalString,
  paymentTerms: optionalString,
  // 追加要望: プロジェクト。見積からそのまま引き継ぎ、売上計上まで伝播させる
  projectId: optionalString,
  // Item9: 前受の最小対応(発注のisPaid/paidAtと対称の設計、支払完了/入金完了を先に記録するためのマーカーのみ)
  isPrepaid: v.optional(v.boolean()),
  prepaidAt: optionalString,
  // REQ-030 手順5: 取引区分(NORMAL=通常、ADVANCE=前受)。省略時は新規なら通常、更新なら今のまま
  transactionType: v.optional(v.picklist(["NORMAL", "ADVANCE"], "取引区分は 通常 か 前受 です")),
  updatedBy: optionalString,
  historyComment: optionalString,
  items: v.optional(v.array(SalesOrderItemSchema)),
  attachments: v.optional(v.array(SalesOrderAttachmentInputSchema)),
  // Item7: 見積から受注を作成する際、itemsを送らずこちらだけ送ると、サーバー側が見積明細から
  // 受注明細を組み立てる(未指定=見積全体コピー、指定=選択行+数量のみコピー)。
  // itemsが送られてきた場合は常にitems側を優先する(フロント側で既に組み立て済みのケース)
  quoteItemSelections: v.optional(
    v.array(
      v.looseObject({
        quoteItemId: v.string(),
        quantity: v.pipe(optionalNumber, quantityDecimals()),
      }),
    ),
  ),
});

// メール一括送信リクエスト
export const BulkSendEmailSchema = v.looseObject({
  orderIds: v.array(v.string()),
  fallbackOperatorId: v.optional(v.string()),
});

// 一括出荷指示/出庫作成リクエスト(プレビュー計算・実行確定の両エンドポイントで共用)
export const BulkShipmentPlanSchema = v.looseObject({
  orderIds: v.array(v.string()),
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

export type SearchOrdersQuery = v.InferOutput<typeof SearchOrdersQuerySchema>;
export type SalesOrderPayload = v.InferOutput<typeof SalesOrderPayloadSchema>;
export type BulkSendEmailInput = v.InferOutput<typeof BulkSendEmailSchema>;
export type BulkShipmentPlanInput = v.InferOutput<typeof BulkShipmentPlanSchema>;

// ---- 応答(段階D)。backend の service が返す形を書く。日時は JSON では ISO 文字列(frontend は InferInput の string) ----
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 添付1件(sales_order_attachments 行)
export const salesOrderAttachmentRecordSchema = v.object({
  id: v.string(),
  salesOrderId: v.string(),
  fileName: v.string(),
  storageType: v.string(),
  attachmentR2Path: v.nullable(v.string()),
  externalUrl: v.nullable(v.string()),
  fileType: v.string(),
  uploadedById: v.string(),
  uploadedAt: jsonDateTime,
});

// 添付1件(詳細の応答。ダウンロード用の URL を足す)
export const salesOrderAttachmentWithDownloadUrlSchema = v.object({
  ...salesOrderAttachmentRecordSchema.entries,
  downloadUrl: v.nullable(v.string()),
});

// 受注ヘッダー1件(sales_orders 行 + 監査列)。明細・添付は含まない
export const salesOrderHeaderRecordSchema = v.object({
  id: v.string(),
  title: v.nullable(v.string()),
  partnerId: v.string(),
  sourceQuoteId: v.nullable(v.string()),
  orderDate: jsonDateTime,
  status: v.string(),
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
  deliveryDestinationId: v.nullable(v.string()),
  paymentTerms: v.nullable(v.string()),
  salesPersonEmployeeNumber: v.nullable(v.string()),
  inputPersonEmployeeNumber: v.nullable(v.string()),
  orderAcknowledgmentR2Path: v.nullable(v.string()),
  shipmentStatus: v.string(),
  prepaidAt: v.nullable(jsonDateTime),
  isPrepaid: v.boolean(),
  transactionType: v.string(),
  projectId: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧の1件(ヘッダー + 添付の配列)
export const salesOrderRecordSchema = v.object({
  ...salesOrderHeaderRecordSchema.entries,
  attachments: v.array(salesOrderAttachmentRecordSchema),
  // BUG-158: 変更申請が承認待ちか
  hasPendingUpdateRequest: v.boolean(),
});

// 明細1行(sales_order_items 行)
export const salesOrderItemRecordSchema = v.object({
  id: v.string(),
  salesOrderId: v.string(),
  sourceQuoteItemId: v.nullable(v.string()),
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
  warehouseAllocationRequest: v.nullable(v.string()),
  backorderedQuantity: v.number(),
  deliveryDate: v.nullable(v.string()),
});

// 一覧: 配列、または page/limit 指定時は {data, pagination}(GET /api/sales-orders)
export const salesOrderListResponseSchema = v.union([
  v.array(salesOrderRecordSchema),
  v.object({
    data: v.array(salesOrderRecordSchema),
    pagination: v.object({
      page: v.number(),
      limit: v.number(),
      total: v.number(),
      totalPages: v.number(),
    }),
  }),
]);

// 詳細(GET /api/sales-orders/:id): ヘッダー + 明細 + 添付(downloadUrl 付き) + 前受請求(無ければ null)
export const salesOrderDetailResponseSchema = v.object({
  ...salesOrderHeaderRecordSchema.entries,
  items: v.array(salesOrderItemRecordSchema),
  attachments: v.array(salesOrderAttachmentWithDownloadUrlSchema),
  advanceBilling: v.nullable(
    v.object({
      id: v.string(),
      status: v.string(),
      totalAmount: v.number(),
      reconciledAmount: v.number(),
      reconciliationStatus: v.string(),
    }),
  ),
  // BUG-158: 変更申請が承認待ちか
  hasPendingUpdateRequest: v.boolean(),
});

export type SalesOrderDetailResponse = v.InferInput<typeof salesOrderDetailResponseSchema>;
export type SalesOrderListResponse = v.InferInput<typeof salesOrderListResponseSchema>;

// ---- 書き込み API の応答(TSK-019 段階D)。2xx の応答だけを検査する ----

// 登録・更新・承認申請などの応答(与信・在庫・バックオーダーの注意がある時だけ warning を返す)
export const salesOrderMessageWarningResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  warning: v.optional(v.string()),
});

// 新規登録の応答(作成した受注の ID と注意)
export const salesOrderIdMessageWarningResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  id: v.string(),
  warning: v.optional(v.string()),
});

// バックオーダー(引当不足分)の再引当の応答
export const salesOrderRetryBackorderResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  resolvedCount: v.number(),
});

// 一括出荷指示/出庫の作成のプレビュー(DB への書き込みなし)。受注ごとの計画
export const salesOrderBulkShipmentPlanResponseSchema = v.object({
  success: v.literal(true),
  results: v.array(
    v.object({
      orderId: v.string(),
      partnerId: v.string(),
      instruction: v.nullable(
        v.object({
          warehouseId: v.string(),
          warehouseName: v.string(),
          items: v.array(
            v.object({
              salesOrderItemId: v.string(),
              itemId: v.string(),
              itemName: v.nullable(v.string()),
              quantity: v.number(),
            }),
          ),
        }),
      ),
      shipment: v.nullable(
        v.object({
          items: v.array(
            v.object({
              salesOrderItemId: v.string(),
              itemId: v.string(),
              itemName: v.nullable(v.string()),
              locationId: v.string(),
              lotNumber: v.string(),
              qualityStatus: v.string(),
              quantity: v.number(),
            }),
          ),
        }),
      ),
      manualItems: v.array(
        v.object({
          salesOrderItemId: v.string(),
          itemId: v.nullable(v.string()),
          itemName: v.nullable(v.string()),
          remainingQuantity: v.number(),
          reason: v.picklist(["NO_LOCATION_CANDIDATE", "AMBIGUOUS_LOCATION", "INSUFFICIENT_STOCK"]),
          candidateCount: v.number(),
        }),
      ),
      skipped: v.boolean(),
      error: v.nullable(v.string()),
    }),
  ),
});

// 一括出荷指示/出庫の作成の応答(受注ごとの作成結果。失敗は個別に記録する)
const salesOrderBulkExecuteItemResultSchema = v.object({
  status: v.picklist(["CREATED", "FAILED"]),
  headerId: v.optional(v.string()),
  error: v.optional(v.string()),
});

export const salesOrderBulkShipmentExecuteResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  results: v.array(
    v.object({
      orderId: v.string(),
      instruction: v.nullable(salesOrderBulkExecuteItemResultSchema),
      shipment: v.nullable(salesOrderBulkExecuteItemResultSchema),
    }),
  ),
});

// TSK-019 段階D(参照系 GET の応答): 受注の欠品・見積進捗・出荷進捗・在庫・引当の一覧の形
// (backend の route が返す形。日時は含まない)

// 欠品明細1件(承認済み受注の引当不足明細。GET /api/sales-orders/backordered-items)
export const salesOrderBackorderedItemSchema = v.object({
  salesOrderId: v.string(),
  salesOrderTitle: v.nullable(v.string()),
  id: v.string(),
  itemId: v.nullable(v.string()),
  itemName: v.nullable(v.string()),
  inputType: v.nullable(v.string()),
  quantity: v.number(),
  backorderedQuantity: v.number(),
  unitPrice: v.number(),
  unitCode: v.nullable(v.string()),
  taxCategoryCode: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  deliveryDate: v.nullable(v.string()),
});

export const salesOrderBackorderedItemsResponseSchema = v.array(salesOrderBackorderedItemSchema);

// 見積明細ごとの受注済み数量・残数量(GET /api/sales-orders/quote-progress/:quoteId)
export const salesOrderQuoteProgressResponseSchema = v.array(
  v.object({
    quoteItemId: v.string(),
    quantity: v.number(),
    orderedQuantity: v.number(),
    remainingQuantity: v.number(),
  }),
);

// 受注明細ごとの出荷済/残数量・倉庫別引当内訳(GET /api/sales-orders/:id/shipment-progress)
export const salesOrderShipmentProgressResponseSchema = v.array(
  v.object({
    salesOrderItemId: v.string(),
    itemId: v.nullable(v.string()),
    itemName: v.nullable(v.string()),
    inputType: v.nullable(v.string()),
    quantity: v.number(),
    shippedQuantity: v.number(),
    remainingQuantity: v.number(),
    reservations: v.array(
      v.object({
        warehouseId: v.string(),
        warehouseName: v.string(),
        warehouseType: v.string(),
        reservedQuantity: v.number(),
      }),
    ),
    isDirectShipment: v.boolean(),
  }),
);

// 品目の倉庫別の利用可能在庫数量(GET /api/sales-orders/warehouse-stock/:itemId)
export const salesOrderWarehouseStockResponseSchema = v.array(
  v.object({
    warehouseId: v.string(),
    warehouseName: v.string(),
    available: v.number(),
  }),
);

// 品目を引き当てている受注の一覧(GET /api/sales-orders/reservations/:itemId)
export const salesOrderItemReservationsResponseSchema = v.array(
  v.object({
    salesOrderId: v.string(),
    salesOrderTitle: v.nullable(v.string()),
    partnerName: v.nullable(v.string()),
    warehouseId: v.string(),
    reservedQuantity: v.number(),
  }),
);
