import { describe, it, expect, afterEach } from "vitest";
import { env } from "cloudflare:test";
import { IMPORT_ENDPOINTS, postCsv, sampleCsv } from "./support/csv-import";

/**
 * TSK-023: 販売・購買の伝票とマスタの CSV 取込は、承認機能が有効な間は 400 で断る(画面も取込のボタンを押せなくしている)。
 * 以前は、伝票は状態を CSV の値のまま取り込み(承認を通らずに確定できた)、マスタは仮登録で取り込んでいた。
 * 在庫の取込(TSK-016、inventory-csv-approval-block.test.ts)と同じ形
 */
const CASES: Array<{ file: string; flag: string }> = [
  // 伝票
  { file: "quotes_import_sample.csv", flag: "is_quote_approval_enabled" },
  { file: "sales_orders_import_sample.csv", flag: "is_sales_order_approval_enabled" },
  { file: "sales_invoices_import_sample.csv", flag: "is_sales_approval_enabled" },
  { file: "billing_import_sample.csv", flag: "is_billing_approval_enabled" },
  { file: "purchase_requisitions_import_sample.csv", flag: "is_purchase_requisition_approval_enabled" },
  { file: "purchase_orders_import_sample.csv", flag: "is_purchase_order_approval_enabled" },
  { file: "purchase_recognitions_import_sample.csv", flag: "is_purchase_approval_enabled" },
  { file: "purchase_payments_import_sample.csv", flag: "is_payment_approval_enabled" },
  // マスタ
  { file: "partners_import_sample.csv", flag: "is_partner_approval_enabled" },
  { file: "partner_contacts_import_sample.csv", flag: "is_partner_contact_approval_enabled" },
  { file: "units_import_sample.csv", flag: "is_unit_approval_enabled" },
  { file: "locations_import_sample.csv", flag: "is_location_approval_enabled" },
  { file: "products_import_sample.csv", flag: "is_product_approval_enabled" },
  { file: "product_prices_import_sample.csv", flag: "is_product_price_approval_enabled" },
  { file: "accounts_import_sample.csv", flag: "is_account_approval_enabled" },
  { file: "warehouses_import_sample.csv", flag: "is_warehouse_approval_enabled" },
  { file: "products_bom_import_sample.csv", flag: "is_item_structure_approval_enabled" },
];

const REFUSED = "承認機能が有効なため、CSV からは取り込めません";

afterEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
});

describe("TSK-023: 伝票・マスタの CSV 取込は、承認機能が有効な間は断る", () => {
  for (const { file, flag } of CASES) {
    it(`${file}: ${flag} が有効なら 400`, async () => {
      await env.COMPANY_SETTINGS.put("config", JSON.stringify({ [flag]: true }));
      const ep = IMPORT_ENDPOINTS[file];
      const { status, body } = await postCsv(ep.url, sampleCsv(file), !!ep.json);
      expect(status).toBe(400);
      expect(JSON.stringify(body)).toContain(REFUSED);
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
