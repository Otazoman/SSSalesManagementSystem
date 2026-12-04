import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { BalancesQuerySchema, balancesResponseSchema } from "./balances";

const agingAndDue = {
  aging0To30: 1000,
  aging31To60: 0,
  aging61To90: 0,
  aging91Plus: 0,
  dueNotYet: 600,
  dueOverdue1To30: 400,
  dueOverdue31To60: 0,
  dueOverdue61To90: 0,
  dueOverdue91Plus: 0,
  dueUnset: 0,
};

const receivableResponse = {
  kind: "receivable",
  asOf: "2026-12-04",
  rows: [
    {
      partnerId: "P-1",
      partnerName: "得意先A",
      ...agingAndDue,
      billingBalance: 1000,
      advanceBillingBalance: 0,
      unbilledSales: 0,
      unappliedReceipts: 0,
    },
  ],
  totals: {
    ...agingAndDue,
    billingBalance: 1000,
    advanceBillingBalance: 0,
    unbilledSales: 0,
    unappliedReceipts: 0,
  },
  notes: [],
};

const payableResponse = {
  kind: "payable",
  asOf: "2026-12-04",
  rows: [
    {
      partnerId: "S-1",
      partnerName: null,
      ...agingAndDue,
      payableBalance: 1000,
      unappliedDisbursements: 0,
    },
  ],
  totals: { ...agingAndDue, payableBalance: 1000, unappliedDisbursements: 0 },
  notes: [],
};

describe("売掛・買掛の残高の応答(balancesResponseSchema)", () => {
  it("売上日の区分と期日の区分の両方を持つ応答を通す(売掛・買掛)", () => {
    expect(v.safeParse(balancesResponseSchema, receivableResponse).success).toBe(true);
    expect(v.safeParse(balancesResponseSchema, payableResponse).success).toBe(true);
  });

  it("期日の区分(dueUnset など)が無い応答は通さない", () => {
    const { dueUnset: _omitted, ...rowWithoutUnset } = receivableResponse.rows[0];
    const broken = { ...receivableResponse, rows: [rowWithoutUnset] };
    expect(v.safeParse(balancesResponseSchema, broken).success).toBe(false);

    const { dueNotYet: _omitted2, ...totalsWithoutNotYet } = payableResponse.totals;
    expect(v.safeParse(balancesResponseSchema, { ...payableResponse, totals: totalsWithoutNotYet }).success).toBe(false);
  });

  it("従来の売上日の区分(aging*)の欄は、そのまま残っている", () => {
    const parsed = v.parse(balancesResponseSchema, receivableResponse);
    expect(parsed.totals.aging0To30).toBe(1000);
    expect(parsed.totals.dueOverdue1To30).toBe(400);
  });
});

describe("残高の入力(BalancesQuerySchema)", () => {
  it("省略時は売掛。基準日は実在する YYYY-MM-DD だけ通す", () => {
    expect(v.parse(BalancesQuerySchema, {}).kind).toBe("receivable");
    expect(v.safeParse(BalancesQuerySchema, { asOf: "2026-02-29" }).success).toBe(false);
    expect(v.safeParse(BalancesQuerySchema, { asOf: "2028-02-29" }).success).toBe(true);
  });
});
