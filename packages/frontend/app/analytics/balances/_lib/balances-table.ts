import type { BalancesResponse } from "shared/analytics/balances";

// 売掛・買掛の残高の表(画面の表と、同じ内容の CSV)。画面に出している値だけを使う(CSV は再取得しない)
export interface BalanceTableRow {
  partnerId: string;
  partnerName: string;
  values: number[];
}

export interface BalanceTable {
  partnerHeader: string;
  headers: string[];
  rows: BalanceTableRow[];
  totals: number[];
}

const AGING_HEADERS = ["0〜30日", "31〜60日", "61〜90日", "91日以上"];

export function buildBalanceTable(data: BalancesResponse): BalanceTable {
  if (data.kind === "receivable") {
    const values = (r: { aging0To30: number; aging31To60: number; aging61To90: number; aging91Plus: number; billingBalance: number; advanceBillingBalance: number; unbilledSales: number; unappliedReceipts: number }) => [
      r.aging0To30,
      r.aging31To60,
      r.aging61To90,
      r.aging91Plus,
      r.billingBalance,
      r.advanceBillingBalance,
      r.unbilledSales,
      r.unappliedReceipts,
    ];
    return {
      partnerHeader: "得意先",
      headers: [...AGING_HEADERS, "請求残(計)", "うち前受請求", "未請求の売上", "仮受(未紐づけの入金)"],
      rows: data.rows.map((r) => ({ partnerId: r.partnerId, partnerName: r.partnerName ?? "", values: values(r) })),
      totals: values(data.totals),
    };
  }

  const values = (r: { aging0To30: number; aging31To60: number; aging61To90: number; aging91Plus: number; payableBalance: number; unappliedDisbursements: number }) => [
    r.aging0To30,
    r.aging31To60,
    r.aging61To90,
    r.aging91Plus,
    r.payableBalance,
    r.unappliedDisbursements,
  ];
  return {
    partnerHeader: "仕入先",
    headers: [...AGING_HEADERS, "買掛残(計)", "仮払(未紐づけの支払)"],
    rows: data.rows.map((r) => ({ partnerId: r.partnerId, partnerName: r.partnerName ?? "", values: values(r) })),
    totals: values(data.totals),
  };
}

// CSV の1項目(カンマ・引用符・改行を含む時は引用符で囲む)
function csvField(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function balanceCsv(table: BalanceTable): string {
  const lines = [
    ["取引先コード", table.partnerHeader, ...table.headers].map(csvField).join(","),
    ...table.rows.map((r) => [r.partnerId, r.partnerName, ...r.values].map(csvField).join(",")),
    ["", "合計", ...table.totals].map(csvField).join(","),
  ];
  // Excel で文字化けしないよう UTF-8 の BOM を付ける
  return `﻿${lines.join("\r\n")}\r\n`;
}
