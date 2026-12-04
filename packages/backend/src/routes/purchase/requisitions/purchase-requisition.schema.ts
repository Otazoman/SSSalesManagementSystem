// 購買申請の入力チェック・応答の定義は packages/shared/src/purchase/requisitions.ts に1か所だけ置く
// (API の説明書・backend の入力チェック・service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service)を変えないための再公開。
export {
  PURCHASE_REQUISITION_CATEGORIES,
  PurchaseRequisitionCategorySchema,
  SearchPurchaseRequisitionsQuerySchema,
  PurchaseRequisitionItemSchema,
  PurchaseRequisitionAttachmentInputSchema,
  PurchaseRequisitionPayloadSchema,
  purchaseRequisitionListResponseSchema,
  purchaseRequisitionDetailSchema,
  registerPurchaseRequisitionResponseSchema,
} from "shared/purchase/requisitions";
export type {
  SearchPurchaseRequisitionsQuery,
  PurchaseRequisitionPayload,
  PurchaseRequisitionCategory,
} from "shared/purchase/requisitions";
