import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { partnerSearchUrl, PARTNER_SEARCH_DEFAULT_TYPES } from "./ui/PartnerSearchSelect";

// PERF-13: 伝票の取引先は全件を読まず、候補検索(PartnerSearchSelect)で選ぶ。
// BUG-067 の意図(複数の区分を1回の検索で指定できる・兼用(BOTH)を落とさない)は、
// 候補検索の types= が「カンマ区切りの1つのパラメータ」で送られることで守る。
describe("BUG-067 の意図: 取引先の種別は types=(カンマ区切り)で1回だけ指定する", () => {
  it("partnerSearchUrl は types を1つのパラメータにまとめ、type= は送らない", () => {
    const url = new URL(partnerSearchUrl("得意", ["CUSTOMER", "BOTH"], ["active"]), "http://localhost");
    expect(url.searchParams.getAll("types")).toEqual(["CUSTOMER,BOTH"]);
    expect(url.searchParams.has("type")).toBe(false);
    expect(url.searchParams.get("statuses")).toBe("active");
    expect(url.searchParams.get("keyword")).toBe("得意");
  });

  it("既定の種別は CUSTOMER・BOTH(販売の伝票の既定)", () => {
    const url = new URL(partnerSearchUrl(""), "http://localhost");
    expect(url.searchParams.get("types")).toBe("CUSTOMER,BOTH");
    expect(PARTNER_SEARCH_DEFAULT_TYPES).toEqual(["CUSTOMER", "BOTH"]);
  });

  it("\"all\" と空の配列は types を送らない(全種別・WAREHOUSE を含む)", () => {
    expect(new URL(partnerSearchUrl("", "all"), "http://localhost").searchParams.has("types")).toBe(false);
    expect(new URL(partnerSearchUrl("", []), "http://localhost").searchParams.has("types")).toBe(false);
  });
});

// 各画面の取引先の選択欄が、期待する種別を指定しているかを、画面のコードで確かめる。
// "default" は types を書いていない(既定の CUSTOMER・BOTH を使う)ことを表す。
type TypesProp = string[] | "all" | "default";

function typesPropsOf(file: string): TypesProp[] {
  const text = readFileSync(join(APP_DIR, file), "utf8");
  const blocks = text.match(/<PartnerSearchSelect[\s\S]*?\/>/g) ?? [];
  return blocks.map((block): TypesProp => {
    const list = block.match(/types=\{\[([^\]]*)\]\}/);
    if (list) return list[1].split(",").map((t) => t.trim().replace(/"/g, ""));
    if (/types="all"/.test(block)) return "all";
    return "default";
  });
}

const APP_DIR = join(__dirname, "..");

describe("BUG-067: 各画面の取引先の選択欄は、兼用(BOTH)を含む種別を指定する", () => {
  it.each([
    // 販売: 得意先・兼用(見積は見込み客も)
    ["sales/quotes/_components/QuoteBasicFields.tsx", [["CUSTOMER", "BOTH", "PROSPECT"]]],
    ["sales/orders/_components/OrderBasicFields.tsx", ["default"]],
    ["sales/invoices/_components/SalesInvoiceBasicFields.tsx", ["default"]],
    ["sales/billing/_components/CreateBillingModal.tsx", ["default"]],
    // 購買: 仕入先・兼用
    ["purchase/requisitions/_components/PurchaseRequisitionForm.tsx", [["SUPPLIER", "BOTH"]]],
    ["purchase/orders/_components/PurchaseOrderForm.tsx", [["SUPPLIER", "BOTH"]]],
    ["purchase/receipts/_components/PurchaseRecognitionBasicFields.tsx", [["SUPPLIER", "BOTH"]]],
    ["purchase/payment/_components/CreatePaymentModal.tsx", [["SUPPLIER", "BOTH"]]],
    // 入金: 検索条件は全種別、登録は全区分(従来どおり)
    ["sales/billing/_components/CashReceiptsPanel.tsx", ["all", ["CUSTOMER", "SUPPLIER", "BOTH", "PROSPECT"]]],
    // 在庫の履歴・検索の絞り込みは全種別
    ["inventory/stock/_components/InventoryHistoryPanel.tsx", ["all"]],
    ["inventory/stock/_components/DeliveryNotePanel.tsx", ["all"]],
    ["inventory/stock/_components/AcceptanceInspectionPanel.tsx", ["all"]],
  ])("%s の取引先の選択欄の種別", (file, expected) => {
    expect(typesPropsOf(file)).toEqual(expected);
  });
});

// 伝票の取引先は、画面の hook で全件を読まない(候補検索・by-ids で読む)
describe("PERF-13: 伝票の hook は取引先を全件・種別で読まない", () => {
  it.each([
    "sales/quotes/_hooks/useQuotes.ts",
    "sales/orders/_hooks/useOrders.ts",
    "sales/invoices/_hooks/useSalesInvoices.ts",
    "sales/billing/_hooks/useBilling.ts",
    "purchase/requisitions/_hooks/usePurchaseRequisitionMasters.ts",
    "purchase/orders/_hooks/usePurchaseOrderMasters.ts",
    "purchase/receipts/_hooks/usePurchaseRecognitions.ts",
    "purchase/payment/_hooks/usePayment.ts",
  ])("%s", (file) => {
    const text = readFileSync(join(APP_DIR, file), "utf8");
    expect(text).not.toMatch(/\/api\/partners\?type=/);
    expect(text).not.toContain("fetchPartnersOfTypes");
  });
});
