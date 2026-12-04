import type { BalanceKind, BalancesResponse } from "shared/analytics/balances";
import { PAYABLE_BALANCE_NOTE } from "shared/analytics/balances";

// 売掛・買掛の残高の集計(SQL の GROUP BY。Worker の JS で全件を回さない)。
// 基準日(asOf・日本時間の日付)は ?1 の1か所だけに束縛し、各部分の SQL で繰り返し使う。
// 日付はどれも timestamp(秒)を日本時間の日付にして比べる。

// 売掛: 請求(billing_headers)の残 = 合計 − 消込済み(reconciled_amount) − 承認申請中の入金。
// 消込済み(reconciled_amount)は承認済み・取消申請中の入金と返金を含む(billing-reconciliation の定義)
const RECEIVABLE_SOURCES = `
  SELECT partner_id,
    CASE WHEN days <= 30 THEN outstanding ELSE 0 END AS amt_0_30,
    CASE WHEN days BETWEEN 31 AND 60 THEN outstanding ELSE 0 END AS amt_31_60,
    CASE WHEN days BETWEEN 61 AND 90 THEN outstanding ELSE 0 END AS amt_61_90,
    CASE WHEN days >= 91 THEN outstanding ELSE 0 END AS amt_91,
    CASE WHEN billing_type = 'ADVANCE' THEN outstanding ELSE 0 END AS amt_advance,
    0 AS amt_unbilled,
    0 AS amt_unapplied
  FROM (
    SELECT bh.partner_id AS partner_id, bh.billing_type AS billing_type,
      CAST(julianday(?1) - julianday(date(bh.billing_date, 'unixepoch', '+9 hours')) AS INTEGER) AS days,
      bh.total_amount - bh.reconciled_amount
        - COALESCE((SELECT SUM(pr.amount + pr.adjustment_amount) FROM payment_receipts pr
            WHERE pr.billing_header_id = bh.id AND pr.approval_status = 'PENDING'), 0) AS outstanding
    FROM billing_headers bh
    WHERE date(bh.billing_date, 'unixepoch', '+9 hours') <= ?1
  )
  UNION ALL
  SELECT partner_id, 0, 0, 0, 0, 0, amt_unbilled, 0
  FROM (
    SELECT partner_id, SUM(CASE
        WHEN document_type = 'SALE' THEN total_amount
        WHEN document_type IN ('RETURN', 'DISCOUNT', 'CORRECTION') THEN -total_amount
        ELSE 0 END) AS amt_unbilled
    FROM sales_invoices
    WHERE status = 'APPROVED' AND billing_status = 'UNBILLED'
      AND date(invoice_date, 'unixepoch', '+9 hours') <= ?1
    GROUP BY partner_id
  )
  UNION ALL
  SELECT partner_id, 0, 0, 0, 0, 0, 0, SUM(remaining)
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

// 買掛: 承認済みで未払い(payment_status = UNPAID)の仕入の税込額(返品・値引・赤伝は差し引く)を計上日から区分
const PAYABLE_SOURCES = `
  SELECT partner_id,
    CASE WHEN days <= 30 THEN amount ELSE 0 END AS amt_0_30,
    CASE WHEN days BETWEEN 31 AND 60 THEN amount ELSE 0 END AS amt_31_60,
    CASE WHEN days BETWEEN 61 AND 90 THEN amount ELSE 0 END AS amt_61_90,
    CASE WHEN days >= 91 THEN amount ELSE 0 END AS amt_91,
    0 AS amt_advance,
    0 AS amt_unbilled,
    0 AS amt_unapplied
  FROM (
    SELECT pr.partner_id AS partner_id,
      CAST(julianday(?1) - julianday(date(pr.recognition_date, 'unixepoch', '+9 hours')) AS INTEGER) AS days,
      CASE
        WHEN pr.document_type = 'PURCHASE' THEN pr.total_amount
        WHEN pr.document_type IN ('RETURN', 'DISCOUNT', 'CORRECTION') THEN -pr.total_amount
        ELSE 0 END AS amount
    FROM purchase_recognitions pr
    WHERE pr.status = 'APPROVED' AND pr.payment_status = 'UNPAID'
      AND date(pr.recognition_date, 'unixepoch', '+9 hours') <= ?1
  )
  UNION ALL
  SELECT partner_id, 0, 0, 0, 0, 0, 0, SUM(remaining)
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
        SUM(src.amt_advance) AS advance, SUM(src.amt_unbilled) AS unbilled, SUM(src.amt_unapplied) AS unapplied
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
}

interface TotalsRow {
  b0: number;
  b31: number;
  b61: number;
  b91: number;
  advance: number;
  unbilled: number;
  unapplied: number;
}

const SELECT_TOTALS = `SELECT COALESCE(SUM(b0), 0) AS b0, COALESCE(SUM(b31), 0) AS b31, COALESCE(SUM(b61), 0) AS b61,
  COALESCE(SUM(b91), 0) AS b91, COALESCE(SUM(advance), 0) AS advance, COALESCE(SUM(unbilled), 0) AS unbilled,
  COALESCE(SUM(unapplied), 0) AS unapplied FROM per_partner`;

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
      payableBalance: r.b0 + r.b31 + r.b61 + r.b91,
      unappliedDisbursements: r.unapplied,
    })),
    totals: {
      aging0To30: totals.b0,
      aging31To60: totals.b31,
      aging61To90: totals.b61,
      aging91Plus: totals.b91,
      payableBalance: totals.b0 + totals.b31 + totals.b61 + totals.b91,
      unappliedDisbursements: totals.unapplied,
    },
    notes: [PAYABLE_BALANCE_NOTE],
  };
}
