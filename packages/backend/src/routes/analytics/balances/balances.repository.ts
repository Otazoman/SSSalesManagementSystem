import type { BalanceKind, BalancesResponse } from "shared/analytics/balances";
import { PAYABLE_BALANCE_NOTE } from "shared/analytics/balances";
import { dueDateSql } from "./due-date-sql";

// 売掛・買掛の残高の集計(SQL の GROUP BY。Worker の JS で全件を回さない)。
// 基準日(asOf・日本時間の日付)は ?1 の1か所だけに束縛し、各部分の SQL で繰り返し使う。
// 日付はどれも timestamp(秒)を日本時間の日付にして比べる。
// 経過の区分は 2 通り: 売上日・仕入日からの日数(aging*)と、支払期日からの日数(due*)。
// どちらも同じ残高を区分しており、それぞれの合計は残高と一致する。

// 売掛の元の行: 請求(billing_headers)ごとの残。残 = 合計 − 消込済み(reconciled_amount) − 承認申請中の入金。
// 消込済み(reconciled_amount)は承認済み・取消申請中の入金と返金を含む(billing-reconciliation の定義)。
// 期日の基準日は請求日(billing_date)で、請求日を締め日とみなす(締め日の判定はしない)。
// 請求が複数の売上をまとめるため、請求ごとに期日を 1 つ決める。
const RECEIVABLE_BILLING_ROWS = `
  SELECT bh.partner_id AS partner_id, bh.billing_type AS billing_type,
    CAST(julianday(?1) - julianday(date(bh.billing_date, 'unixepoch', '+9 hours')) AS INTEGER) AS days,
    bh.total_amount - bh.reconciled_amount
      - COALESCE((SELECT SUM(pr.amount + pr.adjustment_amount) FROM payment_receipts pr
          WHERE pr.billing_header_id = bh.id AND pr.approval_status = 'PENDING'), 0) AS outstanding,
    date(bh.billing_date, 'unixepoch', '+9 hours') AS base_date,
    p.payment_month_offset AS payment_month_offset, p.payment_day AS payment_day
  FROM billing_headers bh
  LEFT JOIN partners p ON p.id = bh.partner_id
  WHERE date(bh.billing_date, 'unixepoch', '+9 hours') <= ?1`;

// 期日の区分の列(due_date・overdue_days は dueDateSql が作る)。amount は区分する金額の列
function dueAmountColumns(amount: string): string {
  return `
    CASE WHEN due_date >= ?1 THEN ${amount} ELSE 0 END AS amt_due_not_yet,
    CASE WHEN overdue_days BETWEEN 1 AND 30 THEN ${amount} ELSE 0 END AS amt_due_1_30,
    CASE WHEN overdue_days BETWEEN 31 AND 60 THEN ${amount} ELSE 0 END AS amt_due_31_60,
    CASE WHEN overdue_days BETWEEN 61 AND 90 THEN ${amount} ELSE 0 END AS amt_due_61_90,
    CASE WHEN overdue_days >= 91 THEN ${amount} ELSE 0 END AS amt_due_91,
    CASE WHEN due_date IS NULL THEN ${amount} ELSE 0 END AS amt_due_unset`;
}

// 期日の区分の列を持たない行(未請求の売上・仮受・仮払の行)の 0
const NO_DUE_AMOUNTS = "0, 0, 0, 0, 0, 0";

// 売掛: 請求の残を売上日(請求日)・期日から区分する。未請求の売上と仮受は区分の対象外
const RECEIVABLE_SOURCES = `
  SELECT partner_id,
    CASE WHEN days <= 30 THEN outstanding ELSE 0 END AS amt_0_30,
    CASE WHEN days BETWEEN 31 AND 60 THEN outstanding ELSE 0 END AS amt_31_60,
    CASE WHEN days BETWEEN 61 AND 90 THEN outstanding ELSE 0 END AS amt_61_90,
    CASE WHEN days >= 91 THEN outstanding ELSE 0 END AS amt_91,
    CASE WHEN billing_type = 'ADVANCE' THEN outstanding ELSE 0 END AS amt_advance,
    0 AS amt_unbilled,
    0 AS amt_unapplied,
    ${dueAmountColumns("outstanding")}
  FROM (${dueDateSql(RECEIVABLE_BILLING_ROWS, "base-month")})
  UNION ALL
  SELECT partner_id, 0, 0, 0, 0, 0, amt_unbilled, 0, ${NO_DUE_AMOUNTS}
  FROM (
    SELECT partner_id, SUM(CASE
        WHEN document_type = 'SALE' THEN total_amount
        WHEN document_type IN ('RETURN', 'DISCOUNT', 'CORRECTION') THEN -ABS(total_amount)
        ELSE 0 END) AS amt_unbilled
    FROM sales_invoices
    WHERE status = 'APPROVED' AND billing_status = 'UNBILLED'
      AND date(invoice_date, 'unixepoch', '+9 hours') <= ?1
    GROUP BY partner_id
  )
  UNION ALL
  SELECT partner_id, 0, 0, 0, 0, 0, 0, SUM(remaining), ${NO_DUE_AMOUNTS}
  FROM (
    SELECT cr.partner_id AS partner_id,
      cr.amount
        - COALESCE((SELECT SUM(a.amount) FROM cash_receipt_advance_applications a
            WHERE a.cash_receipt_id = cr.id AND date(a.applied_at, 'unixepoch', '+9 hours') <= ?1), 0)
        - COALESCE((SELECT SUM(rf.amount) FROM refunds rf
            WHERE rf.source_type = 'CASH_RECEIPT' AND rf.source_id = cr.id
              AND rf.approval_status IN ('APPROVED', 'PENDING')
              AND date(rf.refund_date, 'unixepoch', '+9 hours') <= ?1), 0) AS remaining
    FROM cash_receipts cr
    WHERE cr.status = 'UNLINKED' AND cr.approval_status = 'APPROVED'
      AND date(cr.receipt_date, 'unixepoch', '+9 hours') <= ?1
  )
  GROUP BY partner_id`;

// 買掛の元の行: 承認済みで未払い(payment_status = UNPAID)の仕入の税込額(返品・値引・赤伝は差し引く)。
// 区分は計上日(仕入日)から。期日の基準日も仕入日で、締め日で締め月を決める
const PAYABLE_PURCHASE_ROWS = `
  SELECT pr.partner_id AS partner_id,
    CAST(julianday(?1) - julianday(date(pr.recognition_date, 'unixepoch', '+9 hours')) AS INTEGER) AS days,
    CASE
      WHEN pr.document_type = 'PURCHASE' THEN pr.total_amount
      WHEN pr.document_type IN ('RETURN', 'DISCOUNT', 'CORRECTION') THEN -ABS(pr.total_amount)
      ELSE 0 END AS amount,
    date(pr.recognition_date, 'unixepoch', '+9 hours') AS base_date,
    p.closing_day AS closing_day, p.payment_month_offset AS payment_month_offset, p.payment_day AS payment_day
  FROM purchase_recognitions pr
  LEFT JOIN partners p ON p.id = pr.partner_id
  WHERE pr.status = 'APPROVED' AND pr.payment_status = 'UNPAID'
    AND date(pr.recognition_date, 'unixepoch', '+9 hours') <= ?1`;

const PAYABLE_SOURCES = `
  SELECT partner_id,
    CASE WHEN days <= 30 THEN amount ELSE 0 END AS amt_0_30,
    CASE WHEN days BETWEEN 31 AND 60 THEN amount ELSE 0 END AS amt_31_60,
    CASE WHEN days BETWEEN 61 AND 90 THEN amount ELSE 0 END AS amt_61_90,
    CASE WHEN days >= 91 THEN amount ELSE 0 END AS amt_91,
    0 AS amt_advance,
    0 AS amt_unbilled,
    0 AS amt_unapplied,
    ${dueAmountColumns("amount")}
  FROM (${dueDateSql(PAYABLE_PURCHASE_ROWS, "closing-day")})
  UNION ALL
  SELECT partner_id, 0, 0, 0, 0, 0, 0, SUM(remaining), ${NO_DUE_AMOUNTS}
  FROM (
    SELECT cd.partner_id AS partner_id,
      cd.amount - COALESCE((SELECT SUM(rf.amount) FROM refunds rf
          WHERE rf.source_type = 'CASH_DISBURSEMENT' AND rf.source_id = cd.id
            AND rf.approval_status IN ('APPROVED', 'PENDING')
            AND date(rf.refund_date, 'unixepoch', '+9 hours') <= ?1), 0) AS remaining
    FROM cash_disbursements cd
    WHERE cd.status = 'UNLINKED' AND cd.approval_status = 'APPROVED'
      AND date(cd.disbursement_date, 'unixepoch', '+9 hours') <= ?1
  )
  GROUP BY partner_id`;

// 取引先ごとに集計し、残高が 0 の取引先は除く(合計と符号の打ち消しを避けるため、絶対値の合計で判定)
function perPartnerSql(sources: string): string {
  return `
    WITH src AS (${sources}),
    per_partner AS (
      SELECT src.partner_id AS partner_id, p.name AS partner_name,
        SUM(src.amt_0_30) AS b0, SUM(src.amt_31_60) AS b31, SUM(src.amt_61_90) AS b61, SUM(src.amt_91) AS b91,
        SUM(src.amt_advance) AS advance, SUM(src.amt_unbilled) AS unbilled, SUM(src.amt_unapplied) AS unapplied,
        SUM(src.amt_due_not_yet) AS d_not_yet, SUM(src.amt_due_1_30) AS d1_30, SUM(src.amt_due_31_60) AS d31_60,
        SUM(src.amt_due_61_90) AS d61_90, SUM(src.amt_due_91) AS d91, SUM(src.amt_due_unset) AS d_unset
      FROM src
      LEFT JOIN partners p ON p.id = src.partner_id
      GROUP BY src.partner_id, p.name
      HAVING SUM(ABS(src.amt_0_30) + ABS(src.amt_31_60) + ABS(src.amt_61_90) + ABS(src.amt_91)
        + ABS(src.amt_advance) + ABS(src.amt_unbilled) + ABS(src.amt_unapplied)) <> 0
    )`;
}

interface PerPartnerRow {
  partner_id: string;
  partner_name: string | null;
  b0: number;
  b31: number;
  b61: number;
  b91: number;
  advance: number;
  unbilled: number;
  unapplied: number;
  d_not_yet: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d91: number;
  d_unset: number;
}

interface TotalsRow {
  b0: number;
  b31: number;
  b61: number;
  b91: number;
  advance: number;
  unbilled: number;
  unapplied: number;
  d_not_yet: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d91: number;
  d_unset: number;
}

const SELECT_TOTALS = `SELECT COALESCE(SUM(b0), 0) AS b0, COALESCE(SUM(b31), 0) AS b31, COALESCE(SUM(b61), 0) AS b61,
  COALESCE(SUM(b91), 0) AS b91, COALESCE(SUM(advance), 0) AS advance, COALESCE(SUM(unbilled), 0) AS unbilled,
  COALESCE(SUM(unapplied), 0) AS unapplied,
  COALESCE(SUM(d_not_yet), 0) AS d_not_yet, COALESCE(SUM(d1_30), 0) AS d1_30, COALESCE(SUM(d31_60), 0) AS d31_60,
  COALESCE(SUM(d61_90), 0) AS d61_90, COALESCE(SUM(d91), 0) AS d91, COALESCE(SUM(d_unset), 0) AS d_unset
  FROM per_partner`;

// 期日の区分の金額(行・合計で共通)
function dueFieldsOf(r: { d_not_yet: number; d1_30: number; d31_60: number; d61_90: number; d91: number; d_unset: number }) {
  return {
    dueNotYet: r.d_not_yet,
    dueOverdue1To30: r.d1_30,
    dueOverdue31To60: r.d31_60,
    dueOverdue61To90: r.d61_90,
    dueOverdue91Plus: r.d91,
    dueUnset: r.d_unset,
  };
}

export async function loadBalances(db: D1Database, kind: BalanceKind, asOf: string): Promise<BalancesResponse> {
  const sources = kind === "receivable" ? RECEIVABLE_SOURCES : PAYABLE_SOURCES;
  const cte = perPartnerSql(sources);
  const [rowsResult, totalsResult] = await db.batch([
    db.prepare(`${cte} SELECT * FROM per_partner ORDER BY partner_name, partner_id`).bind(asOf),
    db.prepare(`${cte} ${SELECT_TOTALS}`).bind(asOf),
  ]);
  const rows = (rowsResult.results ?? []) as unknown as PerPartnerRow[];
  const totals = ((totalsResult.results ?? [])[0] ?? {}) as unknown as TotalsRow;

  if (kind === "receivable") {
    return {
      kind: "receivable",
      asOf,
      rows: rows.map((r) => ({
        partnerId: r.partner_id,
        partnerName: r.partner_name,
        aging0To30: r.b0,
        aging31To60: r.b31,
        aging61To90: r.b61,
        aging91Plus: r.b91,
        ...dueFieldsOf(r),
        billingBalance: r.b0 + r.b31 + r.b61 + r.b91,
        advanceBillingBalance: r.advance,
        unbilledSales: r.unbilled,
        unappliedReceipts: r.unapplied,
      })),
      totals: {
        aging0To30: totals.b0,
        aging31To60: totals.b31,
        aging61To90: totals.b61,
        aging91Plus: totals.b91,
        ...dueFieldsOf(totals),
        billingBalance: totals.b0 + totals.b31 + totals.b61 + totals.b91,
        advanceBillingBalance: totals.advance,
        unbilledSales: totals.unbilled,
        unappliedReceipts: totals.unapplied,
      },
      notes: [],
    };
  }

  return {
    kind: "payable",
    asOf,
    rows: rows.map((r) => ({
      partnerId: r.partner_id,
      partnerName: r.partner_name,
      aging0To30: r.b0,
      aging31To60: r.b31,
      aging61To90: r.b61,
      aging91Plus: r.b91,
      ...dueFieldsOf(r),
      payableBalance: r.b0 + r.b31 + r.b61 + r.b91,
      unappliedDisbursements: r.unapplied,
    })),
    totals: {
      aging0To30: totals.b0,
      aging31To60: totals.b31,
      aging61To90: totals.b61,
      aging91Plus: totals.b91,
      ...dueFieldsOf(totals),
      payableBalance: totals.b0 + totals.b31 + totals.b61 + totals.b91,
      unappliedDisbursements: totals.unapplied,
    },
    notes: [PAYABLE_BALANCE_NOTE],
  };
}
