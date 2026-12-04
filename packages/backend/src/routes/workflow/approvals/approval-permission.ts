import * as v from "valibot";
import type {
  DynamicScreenPermission,
  ScreenAction,
  ScreenPermission,
  ScreenPermissionResolution,
} from "../../../platform/auth/screen-permission";
import { ApprovalRequestSchema } from "./approvals.schema";
import type { AppContext } from "../../../platform/http/app-context";

/**
 * TSK-008 段階9: 申請の種類(targetType。workflow-engine/target-adapters/registry.ts)→ 申請者に要る画面(constants/screens.ts の resource)。
 * 配列は、どれか1つの画面の権限があれば可。申請の種類を足したら、ここにも足す(approval-permission.test.ts で漏れを確かめる)
 */
export const APPROVAL_TARGET_SCREENS: Record<string, string | readonly string[]> = {
  master_partners: "master_partners",
  master_contacts: "master_contacts",
  // BUG-112: 取引先の納品先は取引先マスタの画面から操作する
  master_delivery_destinations: "master_partners",
  master_units: "master_units",
  master_projects: "master_projects",
  master_item_reorder_settings: "master_item_reorder_settings",
  master_locations: "master_locations",
  master_prices: "master_prices",
  master_products: "master_products",
  master_accounts: "master_accounts",
  master_warehouses: "master_warehouses",
  master_business_locations: "master_business_locations",
  master_structures: "master_structures",
  sales_quotes: "sales_quotes",
  sales_orders: "sales_orders",
  sales_invoices: "sales_invoices",
  sales_billing: "sales_billing",
  // 入金(請求への入金・単体入金)は請求管理の画面から使う
  sales_payment_receipts: "sales_billing",
  sales_cash_receipts: "sales_billing",
  purchase_requisitions: "purchase_requisitions",
  purchase_orders: "purchase_orders",
  purchase_recognitions: "purchase_receipts",
  purchase_payment: "purchase_payment",
  purchase_payment_disbursements: "purchase_payment",
  // REQ-030 手順3b: 単体支払は支払管理の画面から使う
  purchase_cash_disbursements: "purchase_payment",
  // REQ-030 手順4a: 得意先への返金は請求管理の画面から使う
  sales_refunds: "sales_billing",
  // REQ-030 手順4b: 仕入先からの返金は支払管理の画面から使う
  purchase_refunds: "purchase_payment",
  // BUG-111: 一時保管は在庫・棚卸管理の権限で判定する
  inventory_temporary_holdings: "inventory_audit",
  // 出庫・入庫、出荷指示・入荷指示(出荷・入荷のどちらの画面からも申請する)
  inventory_stock: ["inventory_shipping", "inventory_receiving"],
  inventory_instructions: ["inventory_shipping", "inventory_receiving"],
  inventory_audit: "inventory_audit",
};

/** 申請の種類(requestType。省略時は UPDATE)→ 操作 */
const REQUEST_TYPE_ACTIONS: Record<string, ScreenAction> = {
  REGISTER: "create",
  UPDATE: "update",
  SUSPEND: "delete",
  DELETE: "delete",
};

export const UNKNOWN_APPROVAL_TARGET_MESSAGE = "申請の種類(targetType)が不正です";

/**
 * 本文の targetType・requestType から、申請者に要る画面の権限を決める。
 * 承認機能が ON の時のマスタの無効化は、画面が UPDATE の申請(本文の状態は suspended)で出すため、
 * その時は削除の権限で確かめる(OFF の時の無効化 POST /:id/suspend と同じ。2026-11-28 ユーザー確認済み)
 */
export function approvalRequestPermission(
  targetType: string,
  requestType: string | undefined,
  payload?: Record<string, unknown>,
): ScreenPermissionResolution {
  const screens = APPROVAL_TARGET_SCREENS[targetType];
  if (!screens) return { invalid: UNKNOWN_APPROVAL_TARGET_MESSAGE };
  const baseAction = REQUEST_TYPE_ACTIONS[requestType ?? "UPDATE"];
  const action: ScreenAction = baseAction === "update" && payload?.status === "suspended" ? "delete" : baseAction;
  const list: ScreenPermission[] = (typeof screens === "string" ? [screens] : screens).map((resource) => ({ resource, action }));
  return list.length === 1 ? list[0] : list;
}

/** describeApiRoute の permission に渡す指定 */
export const approvalRequestScreenPermission: DynamicScreenPermission = {
  description:
    "本文の targetType の画面の、requestType に応じた権限(REGISTER は登録、UPDATE・省略は更新、SUSPEND・DELETE は削除。本文の payload.status が suspended の UPDATE(無効化の申請)は削除)。登録されていない targetType は 400",
  resolve: async (c: AppContext) => {
    const parsed = v.safeParse(ApprovalRequestSchema, await c.req.json().catch(() => null));
    // 本文の形が不正な時は、処理側の入力の確認(同じスキーマで 400)に任せる
    if (!parsed.success) return undefined;
    return approvalRequestPermission(parsed.output.targetType, parsed.output.requestType, parsed.output.payload);
  },
};
