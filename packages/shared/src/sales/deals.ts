import * as v from "valibot";

// 商談(deals)・見込客担当者の書き込み API の応答(TSK-019 段階D)
// 成功時の形。失敗時の { success: false, message } は検査の対象外(2xx だけを検査する)。

// 登録・更新(見込客担当者・商談)の応答: 作成・更新した ID と成功メッセージ
export const dealIdMessageResponseSchema = v.object({
  success: v.literal(true),
  id: v.string(),
  message: v.string(),
});

// 削除・タスクの完了切替・添付の削除の応答
export const dealMessageResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
});

// 添付ファイルのアップロードの応答
export const dealAttachmentUploadResponseSchema = v.object({
  success: v.literal(true),
  id: v.string(),
  fileName: v.string(),
  message: v.string(),
});

// 商談CSV一括インポートの応答(新規・更新の件数)
export const dealsCsvImportResponseSchema = v.object({
  success: v.literal(true),
  created: v.number(),
  updated: v.number(),
  message: v.string(),
});

// TSK-019 段階D(参照系 GET の応答): 商談・タスク・候補・見込客担当者の一覧と詳細の形(日時は JSON の文字列)

const dealPaginationSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 商談グループの一覧の1件(GET /api/sales-deals/groups。名前順・所属する商談の件数つき)
export const dealGroupSummarySchema = v.object({
  id: v.string(),
  name: v.string(),
  dealCount: v.number(),
});

export const dealGroupListResponseSchema = v.array(dealGroupSummarySchema);

// 商談の一覧の1件(GET /api/sales-deals。面談者名・件数などの要約)
export const dealSummarySchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  partnerName: v.nullable(v.string()),
  title: v.string(),
  dealDate: v.string(),
  startTime: v.nullable(v.string()),
  endTime: v.nullable(v.string()),
  location: v.nullable(v.string()),
  status: v.string(),
  ownerEmployeeNumber: v.nullable(v.string()),
  ownerName: v.nullable(v.string()),
  attendeeNames: v.array(v.string()),
  taskCount: v.number(),
  openTaskCount: v.number(),
  attachmentCount: v.number(),
  quoteIds: v.array(v.string()),
  groupId: v.nullable(v.string()),
  groupName: v.nullable(v.string()),
});

// 一覧: 配列、または page/limit 指定時は {data, pagination}(GET /api/sales-deals)
export const dealListResponseSchema = v.union([
  v.array(dealSummarySchema),
  v.object({
    data: v.array(dealSummarySchema),
    pagination: dealPaginationSchema,
  }),
]);

// 次回までのタスク1件(商談の詳細の中)
export const dealTaskViewSchema = v.object({
  id: v.string(),
  title: v.string(),
  dueDate: v.nullable(v.string()),
  assigneeEmployeeNumber: v.nullable(v.string()),
  assigneeName: v.nullable(v.string()),
  isDone: v.boolean(),
  doneAt: v.nullable(v.string()),
});

// 未完了タスク1件(GET /api/sales-deals/tasks。商談と取引先の名前を添える)
export const dealOpenTaskSchema = v.object({
  ...dealTaskViewSchema.entries,
  dealId: v.string(),
  dealTitle: v.nullable(v.string()),
  partnerId: v.nullable(v.string()),
  partnerName: v.nullable(v.string()),
});

export const dealOpenTasksResponseSchema = v.array(dealOpenTaskSchema);

// 商談に紐づける見積の候補1件(GET /api/sales-deals/quote-candidates)
export const dealQuoteCandidateSchema = v.object({
  id: v.string(),
  title: v.nullable(v.string()),
  status: v.string(),
  quoteDate: v.nullable(v.string()),
  totalAmount: v.number(),
});

export const dealQuoteCandidatesResponseSchema = v.array(dealQuoteCandidateSchema);

// 見込客担当者1件(prospect_contacts 行。日時は JSON の文字列)
export const prospectContactRecordSchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  name: v.string(),
  departmentName: v.nullable(v.string()),
  position: v.nullable(v.string()),
  email: v.nullable(v.string()),
  phone: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: v.string(),
  updatedBy: v.string(),
  updatedAt: v.string(),
});

export const prospectContactListResponseSchema = v.array(prospectContactRecordSchema);

// 面談者の候補(GET /api/sales-deals/attendee-candidates)
export const dealAttendeeCandidatesResponseSchema = v.object({
  partnerContacts: v.array(
    v.object({
      id: v.string(),
      name: v.string(),
      departmentName: v.nullable(v.string()),
    }),
  ),
  prospectContacts: v.array(prospectContactRecordSchema),
});

// 商談の詳細(GET /api/sales-deals/:id)
export const dealDetailResponseSchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  partnerName: v.nullable(v.string()),
  title: v.string(),
  dealDate: v.string(),
  startTime: v.nullable(v.string()),
  endTime: v.nullable(v.string()),
  location: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  status: v.string(),
  ownerEmployeeNumber: v.nullable(v.string()),
  ownerName: v.nullable(v.string()),
  attendees: v.array(
    v.object({
      id: v.string(),
      kind: v.string(),
      refId: v.nullable(v.string()),
      name: v.string(),
      note: v.nullable(v.string()),
    }),
  ),
  tasks: v.array(dealTaskViewSchema),
  attachments: v.array(
    v.object({
      id: v.string(),
      fileName: v.string(),
      fileType: v.string(),
      uploadedAt: v.string(),
    }),
  ),
  quotes: v.array(dealQuoteCandidateSchema),
  // 所属する商談グループ(なしは null)と、同じグループの全商談(自分を含む。なしは空配列)
  group: v.nullable(v.object({ id: v.string(), name: v.string() })),
  groupDeals: v.array(
    v.object({
      id: v.string(),
      title: v.string(),
      dealDate: v.string(),
      startTime: v.nullable(v.string()),
      status: v.string(),
      partnerId: v.string(),
      partnerName: v.nullable(v.string()),
    }),
  ),
  createdBy: v.string(),
  createdAt: v.string(),
  updatedBy: v.string(),
  updatedAt: v.string(),
});
