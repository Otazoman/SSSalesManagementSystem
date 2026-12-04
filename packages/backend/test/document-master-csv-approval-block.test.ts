import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env } from "cloudflare:test";
import * as schema from "../src/db/schema";
import { IMPORT_ENDPOINTS, postCsv, sampleCsv } from "./support/csv-import";
import { importPrerequisitesBefore, newRows, rowSnapshot, seedImportBaseline } from "./support/csv-approval-prerequisites";

/**
 * TSK-023: 販売・購買の伝票とマスタの CSV 取込は、承認機能が有効な間も取り込める。
 * 伝票は下書き(DRAFT)、マスタは仮登録(temporary)で書く(承認を通らずに確定はしない)。
 * 承認 OFF の時は従来どおり(CSV の状態のまま)。在庫の取込は inventory-csv-approval-block.test.ts を参照。
 * 入金消込・支払消込は、承認 ON の間は今も 400 で断る(下の describe)。
 */
const CASES: Array<{ file: string; flag: string; table: any; status: string }> = [
  // 伝票(下書き)
  { file: "quotes_import_sample.csv", flag: "is_quote_approval_enabled", table: schema.quotes, status: "DRAFT" },
  { file: "sales_orders_import_sample.csv", flag: "is_sales_order_approval_enabled", table: schema.salesOrders, status: "DRAFT" },
  { file: "sales_invoices_import_sample.csv", flag: "is_sales_approval_enabled", table: schema.salesInvoices, status: "DRAFT" },
  { file: "billing_import_sample.csv", flag: "is_billing_approval_enabled", table: schema.billingHeaders, status: "DRAFT" },
  { file: "purchase_requisitions_import_sample.csv", flag: "is_purchase_requisition_approval_enabled", table: schema.purchaseRequests, status: "DRAFT" },
  { file: "purchase_orders_import_sample.csv", flag: "is_purchase_order_approval_enabled", table: schema.orders, status: "DRAFT" },
  { file: "purchase_recognitions_import_sample.csv", flag: "is_purchase_approval_enabled", table: schema.purchaseRecognitions, status: "DRAFT" },
  { file: "purchase_payments_import_sample.csv", flag: "is_payment_approval_enabled", table: schema.paymentHeaders, status: "DRAFT" },
  // マスタ(仮登録)
  { file: "partners_import_sample.csv", flag: "is_partner_approval_enabled", table: schema.partners, status: "temporary" },
  { file: "partner_contacts_import_sample.csv", flag: "is_partner_contact_approval_enabled", table: schema.partnerContacts, status: "temporary" },
  { file: "units_import_sample.csv", flag: "is_unit_approval_enabled", table: schema.units, status: "temporary" },
  { file: "locations_import_sample.csv", flag: "is_location_approval_enabled", table: schema.locations, status: "temporary" },
  { file: "products_import_sample.csv", flag: "is_product_approval_enabled", table: schema.items, status: "temporary" },
  { file: "product_prices_import_sample.csv", flag: "is_product_price_approval_enabled", table: schema.itemPrices, status: "temporary" },
  { file: "accounts_import_sample.csv", flag: "is_account_approval_enabled", table: schema.accounts, status: "temporary" },
  { file: "warehouses_import_sample.csv", flag: "is_warehouse_approval_enabled", table: schema.warehouses, status: "temporary" },
  { file: "products_bom_import_sample.csv", flag: "is_item_structure_approval_enabled", table: schema.itemStructures, status: "temporary" },
];

// 入金消込・支払消込: 承認 ON の間は今も断る(取込の API と、会社設定(KV の config)の承認フラグのキー)
const RECONCILIATION_CASES: Array<{ file: string; flag: string; message: string }> = [
  { file: "billing_payment_receipts_import_sample.csv", flag: "is_cash_receipt_approval_enabled", message: "入金の承認機能が有効なため、CSV からは取り込めません" },
  { file: "purchase_payment_disbursements_import_sample.csv", flag: "is_payment_disbursement_approval_enabled", message: "支払消込の承認機能が有効なため、CSV からは取り込めません" },
];

const REFUSED = "承認機能が有効なため、CSV からは取り込めません";

beforeEach(async () => {
  await seedImportBaseline();
});

afterEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
});

describe("TSK-023: 伝票・マスタの CSV 取込は、承認機能が有効な間も取り込める(伝票は下書き・マスタは仮登録)", () => {
  for (const { file, flag, table, status } of CASES) {
    it(`${file}: ${flag} が有効なら 200 で、取り込んだ行は ${status}`, async () => {
      await importPrerequisitesBefore(file);
      await env.COMPANY_SETTINGS.put("config", JSON.stringify({ [flag]: true }));
      const before = await rowSnapshot(table);

      const ep = IMPORT_ENDPOINTS[file];
      const { status: httpStatus, body } = await postCsv(ep.url, sampleCsv(file), !!ep.json);
      expect(httpStatus, JSON.stringify(body)).toBe(200);

      const created = newRows(before, await rowSnapshot(table));
      expect(created.length, "取り込んだ行が1件も無い").toBeGreaterThan(0);
      expect(new Set(created.map((r) => r.status))).toEqual(new Set([status]));
    });

    it(`${file}: 承認機能が無効なら断らない`, async () => {
      await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
      const ep = IMPORT_ENDPOINTS[file];
      const { body } = await postCsv(ep.url, sampleCsv(file), !!ep.json);
      // 前提のデータが無いと別の理由で失敗することがあるため、承認の理由で断っていないことだけを確かめる
      expect(JSON.stringify(body)).not.toContain(REFUSED);
    });
  }
});

describe("入金消込・支払消込の CSV 取込は、承認機能が有効な間は今も 400 で断る", () => {
  for (const { file, flag, message } of RECONCILIATION_CASES) {
    it(`${file}: ${flag} が有効なら 400`, async () => {
      await env.COMPANY_SETTINGS.put("config", JSON.stringify({ [flag]: true }));
      const ep = IMPORT_ENDPOINTS[file];
      const { status, body } = await postCsv(ep.url, sampleCsv(file), !!ep.json);
      expect(status).toBe(400);
      expect(JSON.stringify(body)).toContain(message);
    });
  }
});
