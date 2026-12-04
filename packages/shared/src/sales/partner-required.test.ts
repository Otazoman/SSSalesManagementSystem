import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { SalesOrderPayloadSchema } from "./orders";
import { QuotePayloadSchema } from "./quotes";
import { SalesInvoicePayloadSchema } from "./invoices";

// 取引先(partnerId)は見積・受注・売上の登録・修正で必須。未指定・空欄・空白のみは日本語の文言で弾く
const MESSAGE = "取引先を選択してください";

const cases = [
  ["見積", QuotePayloadSchema, { quoteDate: "2026-12-04" }],
  ["受注", SalesOrderPayloadSchema, { orderDate: "2026-12-04" }],
  ["売上", SalesInvoicePayloadSchema, { invoiceDate: "2026-12-04" }],
] as const;

describe.each(cases)("%s の取引先の必須チェック", (_label, schema, base) => {
  it("キーが無い場合は取引先を選択してください", () => {
    const r = v.safeParse(schema, { ...base });
    expect(r.success).toBe(false);
    expect(r.issues?.[0]?.message).toBe(MESSAGE);
  });

  it.each([["空文字", ""], ["空白のみ", "   "], ["null", null], ["数値", 3]])(
    "%s は取引先を選択してください",
    (_name, value) => {
      const r = v.safeParse(schema, { ...base, partnerId: value });
      expect(r.success).toBe(false);
      expect(r.issues?.[0]?.message).toBe(MESSAGE);
    },
  );

  it("取引先があれば通り、前後の空白は除かれる", () => {
    const r = v.safeParse(schema, { ...base, partnerId: "  P-1  " });
    expect(r.success).toBe(true);
    expect(r.output?.partnerId).toBe("P-1");
  });
});
