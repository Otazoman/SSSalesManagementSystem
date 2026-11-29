/**
 * 担当者マスタで「メールで送る帳票」を選ぶ際の帳票種別(V-5)。
 * partner_contact_document_types / warehouse_contact_document_types の document_type の許容値。
 * 帳票種別の定義元(source of truth)は packages/report-renderer/src/contact-document-types.ts。
 * このファイルはそこから配列・型を再公開し、valibot picklist(入力検証)だけを定義する。
 * DB側にCHECK制約は設けず(既存規約踏襲)。
 */
import * as v from "valibot";
import {
  PARTNER_CONTACT_DOCUMENT_TYPES,
  WAREHOUSE_CONTACT_DOCUMENT_TYPES,
} from "report-renderer/contact-document-types";
import type {
  PartnerContactDocumentType,
  WarehouseContactDocumentType,
} from "report-renderer/contact-document-types";

export { PARTNER_CONTACT_DOCUMENT_TYPES, WAREHOUSE_CONTACT_DOCUMENT_TYPES };
export type { PartnerContactDocumentType, WarehouseContactDocumentType };

export const partnerContactDocumentTypeSchema = v.picklist(PARTNER_CONTACT_DOCUMENT_TYPES);

// 倉庫担当者(warehouse_contacts)向け
export const warehouseContactDocumentTypeSchema = v.picklist(WAREHOUSE_CONTACT_DOCUMENT_TYPES);

// 重複を除き、定義順(画面・CSVの表示順)に並べる。定義にないキーは除く
export function normalizeDocumentTypes<T extends string>(all: readonly T[], selected: readonly string[]): T[] {
  const set = new Set(selected);
  return all.filter((key) => set.has(key));
}

// sales_invoices.document_type(SALE/RETURN/DISCOUNT/CORRECTION)→帳票種別。未知の値は売上(SALE)扱い
const SALES_INVOICE_DOCUMENT_TYPE_MAP: Record<string, PartnerContactDocumentType> = {
  SALE: "sales_invoice_sale",
  RETURN: "sales_invoice_return",
  DISCOUNT: "sales_invoice_discount",
  CORRECTION: "sales_invoice_correction",
};

export function salesInvoiceContactDocumentType(
  invoiceDocumentType: string | null | undefined,
): PartnerContactDocumentType {
  return SALES_INVOICE_DOCUMENT_TYPE_MAP[invoiceDocumentType ?? "SALE"] ?? "sales_invoice_sale";
}
