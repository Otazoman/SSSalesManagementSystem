import * as v from "valibot";

// 倉庫担当者(warehouse_contacts)マスタの応答・検索の定義(段階D)。
// 入力(登録・更新)のスキーマは backend に残す: 「メールで送る帳票」の選択肢が report-renderer の定義から来るため、
// shared からは取り込めない(shared は report-renderer に依存しない)。

// 担当者の状態。DB の warehouse_contacts.status・画面の選択肢と同じ3つ
export const WAREHOUSE_CONTACT_STATUSES = ["active", "temporary", "suspended"] as const;

// 一覧の query(OpenAPI の説明用)。handler は v.parse(querySchema, c.req.query()) で読む
export const warehouseContactListQuerySchema = v.object({
  warehouseId: v.optional(v.string()),
  status: v.optional(v.string()),
});

// 日時は JSON では ISO 文字列で届く
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 倉庫担当者1件(DB の warehouse_contacts 行 + 「メールで送る帳票」の一覧 documentTypes。監査列を含む)
export const warehouseContactRecordSchema = v.object({
  id: v.string(),
  warehouseId: v.string(),
  name: v.nullable(v.string()),
  email: v.nullable(v.string()),
  phone: v.nullable(v.string()),
  isEmailTarget: v.boolean(),
  memo: v.nullable(v.string()),
  status: v.string(),
  documentTypes: v.array(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧(GET /api/warehouse-contacts): 配列をそのまま返す
export const warehouseContactListResponseSchema = v.array(warehouseContactRecordSchema);

// 登録・更新・無効化・削除の応答(いずれも {success, message})
export const warehouseContactMutationResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

export type WarehouseContactListQuery = v.InferOutput<typeof warehouseContactListQuerySchema>;
/** JSON で受け取る倉庫担当者1件(frontend が使う型) */
export type WarehouseContactRecord = v.InferInput<typeof warehouseContactRecordSchema>;
/** backend の repository が返す倉庫担当者1件(日時は Date) */
export type WarehouseContactRecordRow = v.InferOutput<typeof warehouseContactRecordSchema>;
