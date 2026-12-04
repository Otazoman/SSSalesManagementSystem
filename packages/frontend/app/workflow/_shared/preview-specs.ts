// BUG-089: 承認のプレビュー(承認タスク・申請履歴)で、申請の内容を全ての項目で出すための設定。
// 申請の種類(targetType)ごとに、ヘッダーと明細の「表示する項目」と「表示しない項目(理由つき)」を持つ。
//
// 漏れを防ぐため、backend のテスト(src/workflow-engine/target-adapters/preview-specs-coverage.test.ts)が、
// table・items.table に書いた DB の表の全ての列が「表示する項目」か「表示しない項目」に入っていることを確かめる。
// フォームに項目を足して DB の列を足した時に、ここへの追加を忘れるとそのテストが失敗する。
// このファイルは backend のテストからも読み込むため、React など画面用の依存を import しない(同じフォルダの preview-specs-*.ts だけを読む)。
//
// 設定に無い項目がデータにあれば、プレビューの末尾に「その他」として項目名のまま出す(隠さない)。

import type { PreviewSpec } from "./preview-specs-types";
import { SALES_PREVIEW_SPECS } from "./preview-specs-sales";
import { PAYMENT_PREVIEW_SPECS } from "./preview-specs-payment";
import { PURCHASE_PREVIEW_SPECS } from "./preview-specs-purchase";
import { INVENTORY_TEMPORARY_HOLDING_SPECS, INVENTORY_SPECS } from "./preview-specs-inventory";
import { MASTER_SPECS } from "./preview-specs-master";

export type { PreviewRef, PreviewFieldSpec, PreviewSpec } from "./preview-specs-types";

// 登録の順は元の定義と同じ(伝票 → 在庫 → マスタ)。
export const PREVIEW_SPECS: Record<string, PreviewSpec> = {
  ...SALES_PREVIEW_SPECS,
  ...PAYMENT_PREVIEW_SPECS,
  ...INVENTORY_TEMPORARY_HOLDING_SPECS,
  ...PURCHASE_PREVIEW_SPECS,
  ...INVENTORY_SPECS,
  ...MASTER_SPECS,
};

const asRow = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/**
 * 在庫(inventory_stock・inventory_instructions)は、1つの申請の種類に複数の伝票が同居しているため、
 * データの項目から伝票を見分けて設定を選ぶ(以前の PreviewRenderer と同じ見分け方)
 */
export function resolvePreviewSpecKey(targetType: string, data: unknown): string {
  if (targetType !== "inventory_stock" && targetType !== "inventory_instructions") return targetType;
  const root = asRow(data);
  const header = asRow(root?.header) ?? root ?? {};
  if ("instructedShipDate" in header) return "inventory_instructions:shipment";
  if ("instructedReceiveDate" in header) return "inventory_instructions:receipt";
  if ("fromQualityStatus" in header) return "inventory_stock:reclassification";
  if ("direction" in header) return "inventory_stock:return";
  if ("shippedDate" in header) return "inventory_stock:shipment";
  if ("receivedDate" in header) return "inventory_stock:receipt";
  if ("quantity" in header) return "inventory_stock:disposal";
  return targetType;
}

/** 申請の種類とデータから、プレビューの設定を選ぶ(在庫はデータから伝票を見分ける) */
export function getPreviewSpec(targetType: string, data?: unknown): PreviewSpec | null {
  return PREVIEW_SPECS[resolvePreviewSpecKey(targetType, data)] ?? null;
}
