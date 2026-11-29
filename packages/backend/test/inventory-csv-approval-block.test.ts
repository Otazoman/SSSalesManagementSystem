import { describe, it, expect, afterEach } from "vitest";
import { env } from "cloudflare:test";
import { IMPORT_ENDPOINTS, postCsv, sampleCsv } from "./support/csv-import";

/**
 * TSK-016: 在庫の CSV 取込は、承認機能が有効な間は 400 で断る(画面も取込のボタンを押せなくしている)。
 * 以前は伝票ごとに承認の申請を作って取り込んでいたが、D1 を使う回数が伝票の数だけ増えるため断るようにした
 */
const CASES: Array<{ file: string; flags: string[] }> = [
  { file: "stock_receipts_import_sample.csv", flags: ["is_receiving_approval_enabled", "is_receiving_result_approval_enabled"] },
  { file: "stock_shipments_import_sample.csv", flags: ["is_shipping_approval_enabled", "is_shipping_result_approval_enabled"] },
  { file: "stock_audits_import_sample.csv", flags: ["is_inventory_approval_enabled"] },
  { file: "stock_disposals_import_sample.csv", flags: ["is_disposal_approval_enabled"] },
  { file: "stock_returns_import_sample.csv", flags: ["is_return_approval_enabled"] },
];

afterEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
});

describe("TSK-016: 在庫の CSV 取込は、承認機能が有効な間は断る", () => {
  for (const { file, flags } of CASES) {
    for (const flag of flags) {
      it(`${file}: ${flag} が有効なら 400`, async () => {
        await env.COMPANY_SETTINGS.put("config", JSON.stringify({ [flag]: true }));
        const ep = IMPORT_ENDPOINTS[file];
        const { status, body } = await postCsv(ep.url, sampleCsv(file), !!ep.json);
        expect(status).toBe(400);
        expect(JSON.stringify(body)).toContain("承認機能が有効なため、CSV からは取り込めません");
      });
    }
  }
});
