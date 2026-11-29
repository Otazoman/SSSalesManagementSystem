import { KVNamespace } from "@cloudflare/workers-types";

/**
 * PERF-04: 承認ワークフローのスイッチ(26個)。項目名は auth/profile の応答と同じ、値は会社設定(KV の "config")のキー。
 * 並びは auth/profile の応答の並びに合わせている。
 */
const WORKFLOW_FLAG_CONFIG_KEYS = {
  isPartnerWfEnabled: "is_partner_approval_enabled",
  isQuoteWfEnabled: "is_quote_approval_enabled",
  isPartnerContactWfEnabled: "is_partner_contact_approval_enabled",
  isUnitWfEnabled: "is_unit_approval_enabled",
  isLocationWfEnabled: "is_location_approval_enabled",
  isProductPriceWfEnabled: "is_product_price_approval_enabled",
  isProductWfEnabled: "is_product_approval_enabled",
  isAccountWfEnabled: "is_account_approval_enabled",
  isWarehouseWfEnabled: "is_warehouse_approval_enabled",
  isBusinessLocationWfEnabled: "is_business_location_approval_enabled",
  isItemStructureWfEnabled: "is_item_structure_approval_enabled",
  // BUG-097・BUG-098: プロジェクトマスタ・発注点/安全在庫マスタの承認(既定 OFF)
  isProjectWfEnabled: "is_project_approval_enabled",
  isItemReorderSettingWfEnabled: "is_item_reorder_setting_approval_enabled",
  // REQ-017: 請求の承認(既定 OFF)
  isBillingWfEnabled: "is_billing_approval_enabled",
  // REQ-018: 入金(請求への入金・単体入金)と、支払の消込の承認
  isCashReceiptWfEnabled: "is_cash_receipt_approval_enabled",
  isPaymentDisbursementWfEnabled: "is_payment_disbursement_approval_enabled",
  // REQ-026: 支払の作成の承認(既定 OFF)
  isPaymentWfEnabled: "is_payment_approval_enabled",
  isReceivingWfEnabled: "is_receiving_approval_enabled",
  isShippingWfEnabled: "is_shipping_approval_enabled",
  isInventoryWfEnabled: "is_inventory_approval_enabled",
  isDamageWfEnabled: "is_damage_approval_enabled",
  isDisposalWfEnabled: "is_disposal_approval_enabled",
  isReturnWfEnabled: "is_return_approval_enabled",
  isShippingInstructionWfEnabled: "is_shipping_instruction_approval_enabled",
  isShippingResultWfEnabled: "is_shipping_result_approval_enabled",
  isReceivingInstructionWfEnabled: "is_receiving_instruction_approval_enabled",
  isReceivingResultWfEnabled: "is_receiving_result_approval_enabled",
  isSalesOrderWfEnabled: "is_sales_order_approval_enabled",
  isPurchaseRequisitionWfEnabled: "is_purchase_requisition_approval_enabled",
  isPurchaseOrderWfEnabled: "is_purchase_order_approval_enabled",
  isSalesInvoiceWfEnabled: "is_sales_approval_enabled",
  isPurchaseRecognitionWfEnabled: "is_purchase_approval_enabled",
} as const;

export type WorkflowFlagName = keyof typeof WORKFLOW_FLAG_CONFIG_KEYS;
export type WorkflowFlags = Record<WorkflowFlagName, boolean>;

/**
 * PERF-04: 解釈済みの会社設定(getCompanySettings の結果)から、26個のスイッチをまとめて返す。
 * true と "true" だけを ON とし、それ以外(未設定・false・"false"・設定がオブジェクトでない)は OFF。
 */
export function readWorkflowFlags(config: unknown): WorkflowFlags {
  const record =
    config && typeof config === "object" ? (config as Record<string, unknown>) : null;
  const flags = {} as WorkflowFlags;
  for (const [name, configKey] of Object.entries(WORKFLOW_FLAG_CONFIG_KEYS)) {
    const value = record?.[configKey];
    flags[name as WorkflowFlagName] = value === true || value === "true";
  }
  return flags;
}

// 1つのスイッチを KV から読む(is〜WorkflowGloballyEnabled の共通部分)。KV が無い・未設定・読めない・
// JSON として壊れている時は false(失敗の時はスイッチごとの名前を付けてログに出す)
async function readWorkflowFlagFromKv(
  kv: KVNamespace,
  name: WorkflowFlagName,
  label: string,
): Promise<boolean> {
  if (!kv) return false;
  try {
    const configStr = await kv.get("config");
    if (!configStr) return false;
    return readWorkflowFlags(JSON.parse(configStr))[name];
  } catch (error) {
    console.error(`${label}のパースに失敗しました:`, error);
    return false;
  }
}

/**
 * 会社一括設定：取引先マスタのワークフロー承認機能が有効化されているかを即時判定する
 * (旧is_master_approval_enabled/isMasterWorkflowGloballyEnabled。Item5で他マスタが
 * 個別のフラグに分かれた後もこのフラグだけ汎用的な「master」名のまま取り残されており、
 * 実態は取引先専用のフラグだったため、実情に合わせてpartner名へ改名した)
 * 引数の型は KVNamespace(Workers の型)を使う
 */
export async function isPartnerWorkflowGloballyEnabled(
  kv: KVNamespace,
): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isPartnerWfEnabled", "取引先ワークフロー設定");
}

/**
 * Item4-e: 見積の承認ワークフローが会社設定で有効化されているかを判定する。
 * is_partner_approval_enabledとは別に、伝票種別ごとの粒度で持つis_quote_approval_enabledを見る
 * (旧is_document_approval_enabledという単一グローバルフラグを伝票種別ごとに置き換えたもの)。
 */
export async function isQuoteWorkflowGloballyEnabled(
  kv: KVNamespace,
): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isQuoteWfEnabled", "見積承認ワークフロー設定");
}

/**
 * 承認機能の一括設定のON/OFFに応じて、新規登録時の初期ステータスを動的に決定する共通関数
 */
export async function determineInitialStatus(
  kv: KVNamespace,
): Promise<"temporary" | "active"> {
  const isEnabled = await isPartnerWorkflowGloballyEnabled(kv);
  return isEnabled ? "temporary" : "active";
}

/**
 * Item5: 各マスタ承認機能横展開(取引先担当者/単位/ロケーション)。
 * is_partner_approval_enabledとは別に、マスタ種別ごとの粒度で持つ
 * is_partner_contact_approval_enabled/is_unit_approval_enabled/is_location_approval_enabled を見る
 * (company-settings.schema.tsには既存定義済みだったが、これまでどこからも参照されていなかった)。
 */
export async function isPartnerContactWorkflowGloballyEnabled(
  kv: KVNamespace,
): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isPartnerContactWfEnabled", "取引先担当者承認ワークフロー設定");
}

export async function isUnitWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isUnitWfEnabled", "単位承認ワークフロー設定");
}

export async function isLocationWorkflowGloballyEnabled(
  kv: KVNamespace,
): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isLocationWfEnabled", "ロケーション承認ワークフロー設定");
}

export async function determinePartnerContactInitialStatus(
  kv: KVNamespace,
): Promise<"temporary" | "active"> {
  const isEnabled = await isPartnerContactWorkflowGloballyEnabled(kv);
  return isEnabled ? "temporary" : "active";
}

export async function determineUnitInitialStatus(
  kv: KVNamespace,
): Promise<"temporary" | "active"> {
  const isEnabled = await isUnitWorkflowGloballyEnabled(kv);
  return isEnabled ? "temporary" : "active";
}

// BUG-097: プロジェクトマスタの承認
export async function isProjectWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isProjectWfEnabled", "プロジェクト承認ワークフロー設定");
}

// BUG-098: 発注点/安全在庫マスタの承認
export async function isItemReorderSettingWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isItemReorderSettingWfEnabled", "発注点/安全在庫承認ワークフロー設定");
}

// BUG-097: プロジェクトマスタの新規登録の状態(承認 ON なら仮登録、OFF なら有効)
export async function determineProjectInitialStatus(kv: KVNamespace): Promise<"temporary" | "active"> {
  return (await isProjectWorkflowGloballyEnabled(kv)) ? "temporary" : "active";
}

// BUG-098: 発注点/安全在庫マスタの新規登録の状態(承認 ON なら仮登録、OFF なら有効)
export async function determineItemReorderSettingInitialStatus(kv: KVNamespace): Promise<"temporary" | "active"> {
  return (await isItemReorderSettingWorkflowGloballyEnabled(kv)) ? "temporary" : "active";
}

export async function determineLocationInitialStatus(
  kv: KVNamespace,
): Promise<"temporary" | "active"> {
  const isEnabled = await isLocationWorkflowGloballyEnabled(kv);
  return isEnabled ? "temporary" : "active";
}

/**
 * 残り6マスタへの展開(商品/商品単価/勘定科目/倉庫)。is_product_approval_enabled等は
 * company-settings.schema.tsに既存プレースホルダーとして定義済みだったが、これまで
 * どこからも参照されていなかった。
 */
export async function isProductWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isProductWfEnabled", "品目承認ワークフロー設定");
}

export async function isProductPriceWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isProductPriceWfEnabled", "品目単価承認ワークフロー設定");
}

export async function isAccountWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isAccountWfEnabled", "勘定科目承認ワークフロー設定");
}

export async function isWarehouseWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isWarehouseWfEnabled", "倉庫承認ワークフロー設定");
}

/**
 * Phase6: 商品構成マスタ(BOM)への展開。is_item_structure_approval_enabledは
 * company-settings.schema.tsに既存プレースホルダーとして定義済みだったが、これまで
 * どこからも参照されていなかった。
 */
export async function isItemStructureWorkflowGloballyEnabled(
  kv: KVNamespace,
): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isItemStructureWfEnabled", "品目構成承認ワークフロー設定");
}

export async function determineItemStructureInitialStatus(
  kv: KVNamespace,
): Promise<"temporary" | "active"> {
  const isEnabled = await isItemStructureWorkflowGloballyEnabled(kv);
  return isEnabled ? "temporary" : "active";
}

export async function determineProductInitialStatus(
  kv: KVNamespace,
): Promise<"temporary" | "active"> {
  const isEnabled = await isProductWorkflowGloballyEnabled(kv);
  return isEnabled ? "temporary" : "active";
}

export async function determineProductPriceInitialStatus(
  kv: KVNamespace,
): Promise<"temporary" | "active"> {
  const isEnabled = await isProductPriceWorkflowGloballyEnabled(kv);
  return isEnabled ? "temporary" : "active";
}

export async function determineAccountInitialStatus(
  kv: KVNamespace,
): Promise<"temporary" | "active"> {
  const isEnabled = await isAccountWorkflowGloballyEnabled(kv);
  return isEnabled ? "temporary" : "active";
}

export async function determineWarehouseInitialStatus(
  kv: KVNamespace,
): Promise<"temporary" | "active"> {
  const isEnabled = await isWarehouseWorkflowGloballyEnabled(kv);
  return isEnabled ? "temporary" : "active";
}

// 新規要望: 営業拠点マスタ(2026-09-23新設)
export async function isBusinessLocationWorkflowGloballyEnabled(
  kv: KVNamespace,
): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isBusinessLocationWfEnabled", "営業拠点承認ワークフロー設定");
}

export async function determineBusinessLocationInitialStatus(
  kv: KVNamespace,
): Promise<"temporary" | "active"> {
  const isEnabled = await isBusinessLocationWorkflowGloballyEnabled(kv);
  return isEnabled ? "temporary" : "active";
}

/**
 * Item6: 在庫マスタ(自社倉庫の入庫/出庫/棚卸調整)。伝票種別の粒度で持つ
 * is_receiving_approval_enabled/is_shipping_approval_enabled/is_inventory_approval_enabled を見る。
 * company-settings.schema.tsに既存プレースホルダーとして定義済みだったが、これまで
 * どこからも参照されていなかった(quotesと同じ「伝票UNAPPROVED→APPROVED」パターンのため、
 * temporary/active方式のdetermineXxxInitialStatusは持たない。呼び出し元のservice層で
 * このフラグを直接見てUNAPPROVED/APPROVEDを決定する)。
 */
export async function isReceivingWorkflowGloballyEnabled(
  kv: KVNamespace,
): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isReceivingWfEnabled", "入庫承認ワークフロー設定");
}

export async function isShippingWorkflowGloballyEnabled(
  kv: KVNamespace,
): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isShippingWfEnabled", "出庫承認ワークフロー設定");
}

export async function isInventoryAdjustmentWorkflowGloballyEnabled(
  kv: KVNamespace,
): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isInventoryWfEnabled", "棚卸調整承認ワークフロー設定");
}

/**
 * Item6 Phase6-3-2: 品質区分変更(破損・不良品管理)。良品⇔破損品/検品待ちのどちらの
 * 向きの変更もこのフラグでON/OFFする(is_receiving/is_shippingとは独立)。
 * targetTypeは入出庫と同じ"inventory_stock"を共有するため、承認フロー設定自体は
 * 別途追加不要(inventory-stock.adapter.tsのreclassifications probe参照)。
 */
export async function isDamageWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isDamageWfEnabled", "品質区分変更承認ワークフロー設定");
}

/**
 * Item6 Phase6-3-3: 廃棄決定。在庫を最終的に消滅させる操作のため独立のフラグでON/OFFする。
 * targetTypeは入出庫と同じ"inventory_stock"を共有するため、承認フロー設定自体は
 * 別途追加不要(inventory-stock.adapter.tsのdisposals probe参照)。
 */
export async function isDisposalWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isDisposalWfEnabled", "廃棄決定承認ワークフロー設定");
}

/**
 * Item6 Phase6-3-3: 返品(仕入先へ返品/得意先から返品の両方向)。在庫を増減させる操作のため
 * 独立のフラグでON/OFFする(方向を問わず同じフラグで制御する)。targetTypeは入出庫と同じ
 * "inventory_stock"を共有するため、承認フロー設定自体は別途追加不要
 * (inventory-stock.adapter.tsのreturns probe参照)。
 */
export async function isReturnWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isReturnWfEnabled", "返品承認ワークフロー設定");
}

/**
 * Item6 Phase6-4: 外部倉庫向け出荷指示の発行承認。in-app用にPENDING中は指示書PDFを
 * 発行させない(inventory-stock.adapter.tsのshipment instruction probe参照)。
 */
export async function isShippingInstructionWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isShippingInstructionWfEnabled", "出荷指示発行承認ワークフロー設定");
}

/**
 * Item6 Phase6-4: 外部倉庫からの出荷実績反映承認。自社倉庫の出庫承認
 * (isShippingWorkflowGloballyEnabled)とは別フラグで、warehouseType==="EXTERNAL"の
 * 場合にshipments.service.tsが参照する。
 */
export async function isShippingResultWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isShippingResultWfEnabled", "出荷実績反映承認ワークフロー設定");
}

/**
 * Item6 Phase6-4: 外部倉庫向け入荷指示の発行承認。
 */
export async function isReceivingInstructionWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isReceivingInstructionWfEnabled", "入荷指示発行承認ワークフロー設定");
}

/**
 * Item6 Phase6-4: 外部倉庫からの入荷実績反映承認。自社倉庫の入庫承認
 * (isReceivingWorkflowGloballyEnabled)とは別フラグで、warehouseType==="EXTERNAL"の
 * 場合にreceipts.service.tsが参照する。
 */
export async function isReceivingResultWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isReceivingResultWfEnabled", "入荷実績反映承認ワークフロー設定");
}

/**
 * Item7: 受注の承認ワークフローが会社設定で有効化されているかを判定する。
 * ON時のみsales-order-crud.service.tsのsubmitForApprovalが与信確認(creditLimitとの比較)を行う。
 */
export async function isSalesOrderWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isSalesOrderWfEnabled", "受注承認ワークフロー設定");
}

/**
 * Item9 Phase5: 発注の承認ワークフローが会社設定で有効化されているかを判定する。
 * is_purchase_order_approval_enabledはcompany-settings.schema.tsに既存プレースホルダーとして
 * 定義済みだったが、これまでどこからも参照されていなかった。
 */
export async function isPurchaseOrderWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isPurchaseOrderWfEnabled", "発注承認ワークフロー設定");
}

/**
 * Item9 Phase3: 購買申請の承認ワークフローが会社設定で有効化されているかを判定する。
 * quotes/sales_ordersと同じ「DRAFT→PENDING_APPROVAL→APPROVED」パターンのため、
 * determineXxxInitialStatus(temporary/active方式)は持たない。
 */
export async function isPurchaseRequisitionWorkflowGloballyEnabled(
  kv: KVNamespace,
): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isPurchaseRequisitionWfEnabled", "購買申請承認ワークフロー設定");
}

/**
 * Item8: 売上の承認ワークフローが会社設定で有効化されているかを判定する。
 * is_sales_approval_enabledはcompany-settings.schema.tsに既存プレースホルダーとして
 * 定義済みだったが、これまでどこからも参照されていなかった。
 */
// REQ-017: 請求の承認
export async function isBillingWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isBillingWfEnabled", "請求承認ワークフロー設定");
}

export async function isCashReceiptWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isCashReceiptWfEnabled", "入金承認ワークフロー設定");
}

export async function isPaymentDisbursementWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isPaymentDisbursementWfEnabled", "支払消込承認ワークフロー設定");
}

// REQ-026: 支払の作成の承認
export async function isPaymentWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isPaymentWfEnabled", "支払承認ワークフロー設定");
}

export async function isSalesInvoiceWorkflowGloballyEnabled(kv: KVNamespace): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isSalesInvoiceWfEnabled", "売上承認ワークフロー設定");
}

/**
 * Item10: 仕入の承認ワークフローが会社設定で有効化されているかを判定する。
 * is_purchase_approval_enabledはcompany-settings.schema.tsに既存プレースホルダーとして
 * 定義済みだったが、これまでどこからも参照されていなかった。
 */
export async function isPurchaseRecognitionWorkflowGloballyEnabled(
  kv: KVNamespace,
): Promise<boolean> {
  return readWorkflowFlagFromKv(kv, "isPurchaseRecognitionWfEnabled", "仕入承認ワークフロー設定");
}
