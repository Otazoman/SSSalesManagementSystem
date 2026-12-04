/**
 * 担当者マスタで「メールで送る帳票」を選ぶ際の帳票種別(V-5)の唯一の定義元(source of truth)。
 * backend/src/constants/contact-document-types.ts(valibot picklist)と
 * frontend/app/_shared/contact-document-types.ts(表示名・選択肢)はこのファイルから導出する。
 * 依存なし(valibot・React・Hono に依存しない)。キーの追加・順序変更はここだけで行う。
 */

// 取引先担当者(partner_contacts)向け。売上関連書類は内訳(sales_invoices.document_type)ごとに分ける
export const PARTNER_CONTACT_DOCUMENT_TYPES = [
  "quote",
  "sales_order",
  "delivery_note",
  "sales_invoice_sale",
  "sales_invoice_return",
  "sales_invoice_discount",
  "sales_invoice_correction",
  "billing",
  "purchase_order",
  "acceptance_inspection",
] as const;

export type PartnerContactDocumentType = (typeof PARTNER_CONTACT_DOCUMENT_TYPES)[number];

// 取引先担当者向けの表示名。表示名は用語集(docs/glossary.md)に従う
export const PARTNER_CONTACT_DOCUMENT_TYPE_LABELS: Record<PartnerContactDocumentType, string> = {
  quote: "見積書",
  sales_order: "注文請書",
  delivery_note: "納品書",
  sales_invoice_sale: "売上関連書類(売上)",
  sales_invoice_return: "売上関連書類(返品)",
  sales_invoice_discount: "売上関連書類(値引)",
  sales_invoice_correction: "売上関連書類(赤伝(訂正))",
  billing: "請求書",
  purchase_order: "発注書",
  acceptance_inspection: "検収書",
};

// 倉庫担当者(warehouse_contacts)向け
export const WAREHOUSE_CONTACT_DOCUMENT_TYPES = ["shipment_instruction", "receipt_instruction"] as const;

export type WarehouseContactDocumentType = (typeof WAREHOUSE_CONTACT_DOCUMENT_TYPES)[number];

// 倉庫担当者向けの表示名
export const WAREHOUSE_CONTACT_DOCUMENT_TYPE_LABELS: Record<WarehouseContactDocumentType, string> = {
  shipment_instruction: "出荷指示書",
  receipt_instruction: "入荷指示書",
};
