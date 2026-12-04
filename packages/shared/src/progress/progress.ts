import * as v from "valibot";

// 進捗確認(progress)の書き込み API の応答(TSK-019 段階D)

// 工程ごとの既定担当の一括保存・案件×工程の個別割当の応答(成功時は { success: true } だけ)
export const progressSuccessResponseSchema = v.object({
  success: v.literal(true),
});

// 工程ごとの既定担当のCSV一括インポートの応答(CSVに含まれる工程の件数)
export const stageOwnersCsvImportResponseSchema = v.object({
  success: v.literal(true),
  updated: v.number(),
  cleared: v.number(),
  message: v.string(),
});

// 進捗一覧(GET /)・工程ごとの既定担当(GET /stage-owners)の応答(TSK-019 段階D)
// 工程キーの一覧(表示順)。backend の PROGRESS_STAGE_KEYS はこれを使う(単一の定義)
export const PROGRESS_STAGE_KEYS = [
  "quote",
  "sales_order",
  "purchase_request",
  "purchase_order",
  "receipt_instruction",
  "item_receipt",
  "purchase_recognition",
  "shipment_instruction",
  "item_shipment",
  "sales_invoice",
  "billing",
  "payment",
] as const;

const progressStageKeySchema = v.picklist(PROGRESS_STAGE_KEYS);

// 12工程すべてのキーを持つオブジェクト(各工程の値の形は item で決まる)
const perStage = <T extends v.GenericSchema>(item: T) =>
  v.object({
    quote: item,
    sales_order: item,
    purchase_request: item,
    purchase_order: item,
    receipt_instruction: item,
    item_receipt: item,
    purchase_recognition: item,
    shipment_instruction: item,
    item_shipment: item,
    sales_invoice: item,
    billing: item,
    payment: item,
  });

const progressApprovalSchema = v.object({
  requestStatus: v.string(),
  approvedLayers: v.number(),
  totalLayers: v.number(),
  pendingRoleName: v.nullable(v.string()),
});

const progressStageDocSchema = v.object({
  id: v.string(),
  status: v.string(),
  assigneeName: v.nullable(v.string()),
  approval: v.nullable(progressApprovalSchema),
  completed: v.boolean(),
  manual: v.boolean(),
});

const progressStageStatusSchema = v.object({
  state: v.picklist(["NONE", "COMPLETED", "IN_PROGRESS"]),
  manual: v.boolean(),
});

const progressNextStepSchema = v.object({
  chain: v.picklist(["sales", "purchase"]),
  stageKey: progressStageKeySchema,
  assigneeName: v.nullable(v.string()),
  source: v.nullable(v.picklist(["case", "stage"])),
});

const progressRowSchema = v.object({
  rootKind: v.picklist(["sales_order", "quote", "purchase_request", "purchase_order"]),
  rootId: v.string(),
  partnerName: v.nullable(v.string()),
  title: v.nullable(v.string()),
  projectName: v.nullable(v.string()),
  stages: perStage(v.array(progressStageDocSchema)),
  stageStatuses: perStage(progressStageStatusSchema),
  caseState: v.picklist(["COMPLETED", "IN_PROGRESS"]),
  nextSteps: v.array(progressNextStepSchema),
  unissuedSteps: v.array(progressNextStepSchema),
  assignments: v.partial(perStage(v.object({ employeeNumber: v.string(), name: v.string() }))),
});

/** GET / の応答(進捗一覧。state=all 以外は total=null、続きは nextOffset) */
export const progressListResponseSchema = v.object({
  items: v.array(progressRowSchema),
  total: v.nullable(v.number()),
  page: v.number(),
  pageSize: v.number(),
  nextOffset: v.nullable(v.number()),
});

/** GET /stage-owners の応答(設定済みの工程の既定担当) */
export const stageOwnersListResponseSchema = v.array(
  v.object({
    stageKey: progressStageKeySchema,
    assigneeType: v.picklist(["USER", "ROLE", "DEPT_ROLE"]),
    assigneeRef: v.string(),
    assigneeName: v.string(),
  }),
);
