import * as v from "valibot";

// 倉庫マスタの入力チェック・応答の定義(段階D)。backend の入力チェック・service の型・frontend の型が同じ定義を使う。
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の service は DB の Date のまま返す。

// 倉庫の状態。DB の warehouses.status・画面の選択肢・CSV 取込と同じ3つだけ受け付ける
export const WAREHOUSE_STATUSES = ["active", "temporary", "suspended"] as const;
export const warehouseStatusPicklist = v.picklist(
  WAREHOUSE_STATUSES,
  "ステータスは active・temporary・suspended のいずれかを指定してください",
);

// 添付ファイルのスキーマ
export const warehouseAttachmentSchema = v.object({
  id: v.optional(v.string()),
  fileName: v.string(),
  storageType: v.optional(v.string(), "R2"),
  attachmentR2Path: v.optional(v.nullable(v.string())),
  externalUrl: v.optional(v.nullable(v.string())),
  fileType: v.optional(v.string(), "OTHER"),
});

// 受付可能日のスキーマ
export const warehouseAvailableDaySchema = v.object({
  availabledayOfWeek: v.optional(v.string()),
  availableDayOfWeek: v.optional(v.string()),
  timeSlotMemo: v.optional(v.nullable(v.string())),
});

// 倉庫の登録・更新共通ベーススキーマ
export const warehouseUpsertSchema = v.object({
  // マスタコード自動採番: 新規登録時に未入力(null)の場合はサービス層でmaster_code_formatsの
  // 設定に基づき自動採番する(更新時は既存idがそのまま送られてくる想定のため引き続き必須級で運用される)
  id: v.optional(v.nullable(v.string())),
  name: v.string("倉庫名は必須です"),
  postalCode: v.optional(v.nullable(v.string())),
  address: v.optional(v.nullable(v.string())),
  phoneNumber: v.optional(v.nullable(v.string())),
  faxNumber: v.optional(v.nullable(v.string())),
  email: v.nullable(
    v.pipe(v.string(), v.email("不正なメールアドレス形式です")),
  ),
  businessStartTime: v.optional(v.nullable(v.string())),
  businessEndTime: v.optional(v.nullable(v.string())),
  storageRestrictions: v.optional(v.nullable(v.string())),
  // REQ-005: DIRECT(直送)は直送完了の記録用。システムが自動で作る(倉庫マスタでの名前の変更などのため受け付ける)
  warehouseType: v.optional(v.picklist(["INTERNAL", "EXTERNAL", "DIRECT"]), "INTERNAL"),
  status: v.optional(warehouseStatusPicklist, "temporary"),
  memo: v.optional(v.nullable(v.string())),
  availableDays: v.optional(v.array(warehouseAvailableDaySchema)),
  attachments: v.optional(v.array(warehouseAttachmentSchema)),
});

// 一括登録（CSV）スキーマ
export const bulkRegisterSchema = v.object({
  csvData: v.string("CSVデータは文字列で指定してください"),
});

// 一覧・CSVダウンロード共通の検索クエリ(OpenAPI の説明用を兼ねる。handler は c.req.valid("query") で読む)
// page/limit は両方未指定なら配列、指定時は {data,pagination}
export const warehouseListQuerySchema = v.object({
  id: v.optional(v.string()),
  name: v.optional(v.string()),
  status: v.optional(v.string()),
  // REQ-005: "true" の時だけ、直送用の倉庫(区分「直送」)も含める(倉庫マスタの一覧など)
  includeDirect: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
  page: v.optional(v.string()),
  limit: v.optional(v.string()),
});

// ---- 応答 ----
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// ページ情報(platform/http/pagination.ts の PaginationMeta)
export const paginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 倉庫の受付可能日1件(DB の warehouse_available_days 行)
export const warehouseAvailableDayRecordSchema = v.object({
  id: v.string(),
  warehouseId: v.string(),
  availabledayOfWeek: v.string(),
  timeSlotMemo: v.nullable(v.string()),
});

// 倉庫の添付ファイル1件(DB の warehouse_attachments 行)
export const warehouseAttachmentRecordSchema = v.object({
  id: v.string(),
  warehouseId: v.string(),
  fileName: v.string(),
  storageType: v.string(),
  attachmentR2Path: v.nullable(v.string()),
  externalUrl: v.nullable(v.string()),
  fileType: v.string(),
  uploadedById: v.string(),
  uploadedAt: jsonDateTime,
});

// 倉庫マスタ1件(DB の warehouses 行。監査列を含む。受付可能日・添付ファイルを付ける)
export const warehouseRecordSchema = v.object({
  id: v.string(),
  name: v.string(),
  postalCode: v.nullable(v.string()),
  address: v.nullable(v.string()),
  phoneNumber: v.nullable(v.string()),
  faxNumber: v.nullable(v.string()),
  email: v.nullable(v.string()),
  businessStartTime: v.nullable(v.string()),
  businessEndTime: v.nullable(v.string()),
  storageRestrictions: v.nullable(v.string()),
  warehouseType: v.picklist(["INTERNAL", "EXTERNAL", "DIRECT"]),
  status: v.string(),
  memo: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
  availableDays: v.array(warehouseAvailableDayRecordSchema),
  attachments: v.array(warehouseAttachmentRecordSchema),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/warehouses)
export const warehouseListResponseSchema = v.union([
  v.array(warehouseRecordSchema),
  v.object({
    data: v.array(warehouseRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 新規登録の応答(POST /api/warehouses/register)
export const registerWarehouseResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  id: v.string(),
});

export type WarehouseUpsertInput = v.InferOutput<typeof warehouseUpsertSchema>;
export type BulkRegisterInput = v.InferOutput<typeof bulkRegisterSchema>;
export type WarehouseListQuery = v.InferOutput<typeof warehouseListQuerySchema>;
/** JSON で受け取る倉庫1件(frontend が使う型) */
export type WarehouseRecord = v.InferInput<typeof warehouseRecordSchema>;
/** backend の service が返す倉庫1件(DB の行。日時は Date) */
export type WarehouseRecordRow = v.InferOutput<typeof warehouseRecordSchema>;
/** JSON で受け取る一覧の応答(frontend が使う型) */
export type WarehouseListResponse = v.InferInput<typeof warehouseListResponseSchema>;

// 添付ファイルアップロードの応答(POST /upload)。成功時は { success, fileName, attachmentR2Path }
export const attachmentUploadResponseSchema = v.object({
  success: v.literal(true),
  fileName: v.string(),
  attachmentR2Path: v.string(),
});
