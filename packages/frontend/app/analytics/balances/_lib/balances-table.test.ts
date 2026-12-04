import { describe, it, expect } from "vitest";
import type { BalancesResponse } from "shared/analytics/balances";
import { balanceCsv, buildBalanceTable } from "./balances-table";

// 期日の区分の合計は残高と一致する(売掛 2000+3000+1000+1000 = 7000、買掛 -1000+8000 = 7000)
const dueSample = {
  dueNotYet: 2000,
  dueOverdue1To30: 3000,
  dueOverdue31To60: 0,
  dueOverdue61To90: 0,
  dueOverdue91Plus: 1000,
  dueUnset: 1000,
};
const payableDueSample = {
  dueNotYet: -1000,
  dueOverdue1To30: 0,
  dueOverdue31To60: 8000,
  dueOverdue61To90: 0,
  dueOverdue91Plus: 0,
  dueUnset: 0,
};

const receivable: BalancesResponse = {
  kind: "receivable",
  asOf: "2026-12-04",
  rows: [
    {
      partnerId: "P-1",
      partnerName: "得意先A, 株式会社",
      aging0To30: 6000,
      aging31To60: 0,
      aging61To90: 0,
      aging91Plus: 1000,
      ...dueSample,
      billingBalance: 7000,
      advanceBillingBalance: 1000,
      unbilledSales: 8000,
      unappliedReceipts: 2500,
    },
  ],
  totals: {
    aging0To30: 6000,
    aging31To60: 0,
    aging61To90: 0,
    aging91Plus: 1000,
    ...dueSample,
    billingBalance: 7000,
    advanceBillingBalance: 1000,
    unbilledSales: 8000,
    unappliedReceipts: 2500,
  },
  notes: [],
};

const payable: BalancesResponse = {
  kind: "payable",
  asOf: "2026-12-04",
  rows: [
    {
      partnerId: "S-1",
      partnerName: "仕入先\"A\"",
      aging0To30: -1000,
      aging31To60: 8000,
      aging61To90: 0,
      aging91Plus: 0,
      ...payableDueSample,
      payableBalance: 7000,
      unappliedDisbursements: 3000,
    },
  ],
  totals: {
    aging0To30: -1000,
    aging31To60: 8000,
    aging61To90: 0,
    aging91Plus: 0,
    ...payableDueSample,
    payableBalance: 7000,
    unappliedDisbursements: 3000,
  },
  notes: ["注記"],
};

describe("buildBalanceTable", () => {
  it("売掛: 得意先の列と、区分・請求残・前受請求・未請求・仮受の順に値を並べる", () => {
    const table = buildBalanceTable(receivable, "sales");
    expect(table.partnerHeader).toBe("得意先");
    expect(table.headers).toEqual([
      "0〜30日",
      "31〜60日",
      "61〜90日",
      "91日以上",
      "請求残(計)",
      "うち前受請求",
      "未請求の売上",
      "仮受(未紐づけの入金)",
    ]);
    expect(table.rows[0].values).toEqual([6000, 0, 0, 1000, 7000, 1000, 8000, 2500]);
    expect(table.totals).toEqual([6000, 0, 0, 1000, 7000, 1000, 8000, 2500]);
  });

  it("買掛: 仕入先の列と、買掛残・仮払を並べる", () => {
    const table = buildBalanceTable(payable, "sales");
    expect(table.partnerHeader).toBe("仕入先");
    expect(table.headers).toEqual(["0〜30日", "31〜60日", "61〜90日", "91日以上", "買掛残(計)", "仮払(未紐づけの支払)"]);
    expect(table.rows[0].values).toEqual([-1000, 8000, 0, 0, 7000, 3000]);
  });

  it("取引先名が無い時は空文字にする", () => {
    const data: BalancesResponse = {
      ...receivable,
      rows: [{ ...receivable.rows[0], partnerName: null }],
    };
    expect(buildBalanceTable(data, "sales").rows[0].partnerName).toBe("");
  });
});

describe("balanceCsv", () => {
  it("BOM 付き・CRLF で、見出し・行・合計行を出す。カンマや引用符を含む名前は引用符で囲む", () => {
    const csv = balanceCsv(buildBalanceTable(payable, "sales"));
    expect(csv.startsWith("﻿")).toBe(true);
    const lines = csv.slice(1).split("\r\n").filter((l) => l !== "");
    expect(lines[0]).toBe("取引先コード,仕入先,0〜30日,31〜60日,61〜90日,91日以上,買掛残(計),仮払(未紐づけの支払)");
    expect(lines[1]).toBe('S-1,"仕入先""A""",-1000,8000,0,0,7000,3000');
    expect(lines[2]).toBe(",合計,-1000,8000,0,0,7000,3000");
  });

  it("売掛の CSV の行の名前のカンマは引用符で囲まれる", () => {
    const csv = balanceCsv(buildBalanceTable(receivable, "sales"));
    expect(csv).toContain('P-1,"得意先A, 株式会社",6000,0,0,1000,7000,1000,8000,2500');
  });
});

describe("buildBalanceTable: 経過の基準(期日 / 売上日・仕入日)", () => {
  it("期日の基準: 区分の列を期日前・期日超過・期日未設定にし、残高の列は同じ", () => {
    const table = buildBalanceTable(receivable, "due");
    expect(table.headers.slice(0, 6)).toEqual([
      "期日前",
      "期日超過 1〜30日",
      "期日超過 31〜60日",
      "期日超過 61〜90日",
      "期日超過 91日以上",
      "期日未設定",
    ]);
    expect(table.headers.slice(6)).toEqual(["請求残(計)", "うち前受請求", "未請求の売上", "仮受(未紐づけの入金)"]);
    expect(table.rows[0].values).toEqual([2000, 3000, 0, 0, 1000, 1000, 7000, 1000, 8000, 2500]);
    expect(table.totals).toEqual([2000, 3000, 0, 0, 1000, 1000, 7000, 1000, 8000, 2500]);
  });

  it("期日の基準の買掛: 期日前は負になりうる(返品等)。買掛残・仮払の列は同じ", () => {
    const table = buildBalanceTable(payable, "due");
    expect(table.headers).toEqual([
      "期日前",
      "期日超過 1〜30日",
      "期日超過 31〜60日",
      "期日超過 61〜90日",
      "期日超過 91日以上",
      "期日未設定",
      "買掛残(計)",
      "仮払(未紐づけの支払)",
    ]);
    expect(table.rows[0].values).toEqual([-1000, 0, 8000, 0, 0, 0, 7000, 3000]);
  });

  it("CSV は選んだ基準の列で作る", () => {
    const csv = balanceCsv(buildBalanceTable(payable, "due"));
    const lines = csv.slice(1).split("\r\n").filter((l) => l !== "");
    expect(lines[0]).toBe("取引先コード,仕入先,期日前,期日超過 1〜30日,期日超過 31〜60日,期日超過 61〜90日,期日超過 91日以上,期日未設定,買掛残(計),仮払(未紐づけの支払)");
    expect(lines[1]).toBe('S-1,"仕入先""A""",-1000,0,8000,0,0,0,7000,3000');
  });
});
