import type { BalanceKind, BalancesResponse } from "shared/analytics/balances";
import { PAYABLE_BALANCE_NOTE } from "shared/analytics/balances";
import { dueDateSql } from "./due-date-sql";

// 売掛・買掛の残高の集計(SQL の GROUP BY。Worker の JS で全件を回さない)。
// 基準日(asOf・日本時間の日付)は ?1 の1か所だけに束縛し、各部分の SQL で繰り返し使う。
// 日付はどれも timestamp(秒)を日本時間の日付にして比べる。
// 経過の区分は 2 通り: 売上日・仕入日からの日数(aging*)と、支払期日からの日数(due*)。
// どちらも同じ残高を区分しており、それぞれの合計は残高と一致する。

// 売掛の元の行: 発行済み(ISSUED)の請求(billing_headers)ごとの残。残 = 合計 − 消込済み(reconciled_amount) − 承認申請中の入金。
// 消込済み(reconciled_amount)は承認済み・取消申請中の入金と返金を含む(billing-reconciliation の定義)。
// 下書き・承認申請中・承認済み(未発行)の請求は売掛にせず、その売上は未請求の売上に残す(BUG-144)。
// 期日の基準日は請求日(billing_date)で、請求日を締め日とみなす(締め日の判定はしない)。
// 請求が複数の売上をまとめるため、請求ごとに期日を 1 つ決める。
//
// 基準日時点の残にする(BUG-143)。reconciled_amount と承認申請中の入金は今の値なので、基準日より後にできた分を戻す:
//   ・入金(承認済み・取消申請中・承認申請中): 基準日より後にできた分は、残に足し戻す。
//     消込日時(reconciled_at)が基準日より後で、かつ、単体入金を紐づけた入金以外は入金日も基準日より後の時だけ戻す。
//     (日付だけで判定すると、今日の結果が未来日の入金で変わるため、両方の日付で判定する)
//   ・返金(承認済み): 基準日より後にできた返金は、今の消込額から引かれているので、残から引き戻す。
//     返金日と登録日時の両方が基準日より後の時だけ戻す。
// 基準日が今日の時は、どの分も戻さないので、今の残と同じになる。
// 入金と返金は、請求ごとに 1 行へ集計してから結合する(相関サブクエリにすると、請求の数だけ表を読み直すため。D1 の読み取り行数を抑える)。
const RECEIVABLE_BILLING_ROWS = `
  SELECT bh.partner_id AS partner_id, bh.billing_type AS billing_type,
    CAST(julianday(?1) - julianday(date(bh.billing_date, 'unixepoch', '+9 hours')) AS INTEGER) AS days,
    bh.total_amount - bh.reconciled_amount
      - COALESCE(rc.pending_amount, 0) + COALESCE(rc.after_amount, 0)
      - COALESCE(rf.after_amount, 0) AS outstanding,
    date(bh.billing_date, 'unixepoch', '+9 hours') AS base_date,
    p.payment_month_offset AS payment_month_offset, p.payment_day AS payment_day
  FROM billing_headers bh
  LEFT JOIN partners p ON p.id = bh.partner_id
  LEFT JOIN (
    SELECT billing_header_id,
      SUM(CASE WHEN approval_status = 'PENDING' THEN amount + adjustment_amount ELSE 0 END) AS pending_amount,
      SUM(CASE WHEN date(reconciled_at, 'unixepoch', '+9 hours') > ?1
          AND (cash_receipt_id IS NOT NULL OR date(received_date, 'unixepoch', '+9 hours') > ?1)
        THEN amount + adjustment_amount ELSE 0 END) AS after_amount
    FROM payment_receipts
    WHERE approval_status IN ('APPROVED', 'PENDING_DELETION', 'PENDING')
    GROUP BY billing_header_id
  ) rc ON rc.billing_header_id = bh.id
  LEFT JOIN (
    SELECT source_id, SUM(amount) AS after_amount
    FROM refunds
    WHERE source_type = 'BILLING' AND approval_status = 'APPROVED'
      AND date(refund_date, 'unixepoch', '+9 hours') > ?1
      AND date(created_at, 'unixepoch', '+9 hours') > ?1
    GROUP BY source_id
  ) rf ON rf.source_id = bh.id
  WHERE bh.status = 'ISSUED' AND date(bh.billing_date, 'unixepoch', '+9 hours') <= ?1`;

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
//
// 未請求の売上(BUG-144・BUG-143): 基準日以前の承認済みの売上で、次のどちらかに当たるもの。
//   ・請求済みでない(billing_status = 'UNBILLED')、または、請求の明細(billing_items)に紐づいている
//   ・基準日時点で発行済みの請求に入っていない(下書き・承認申請中・承認済み(未発行)の請求だけに入っている場合を含む)
// 発行済みの請求(基準日以前の請求日)に入っている売上は売掛で数えるので、ここには入れない(二重に数えない)。
// 請求が無いのに BILLED の売上は、請求済みとして扱い、ここには入れない。
//
// 仮受(BUG-143): 基準日以前に受けた、承認済みの単体入金で、基準日時点で未紐づけだったもの。
// 紐づけ日時(linked_at)が基準日より後なら、基準日の時点では未紐づけだったとみなす(今の状態だけでは判らない時点の残)。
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
    SELECT si.partner_id AS partner_id, SUM(CASE
        WHEN si.document_type = 'SALE' THEN si.total_amount
        WHEN si.document_type IN ('RETURN', 'DISCOUNT', 'CORRECTION') THEN -ABS(si.total_amount)
        ELSE 0 END) AS amt_unbilled
    FROM sales_invoices si
    WHERE si.status = 'APPROVED'
      AND date(si.invoice_date, 'unixepoch', '+9 hours') <= ?1
      AND (si.billing_status = 'UNBILLED'
        OR si.id IN (SELECT bi.sales_invoice_id FROM billing_items bi WHERE bi.sales_invoice_id IS NOT NULL))
      AND si.id NOT IN (SELECT bi.sales_invoice_id FROM billing_items bi
          JOIN billing_headers bh ON bh.id = bi.billing_header_id
          WHERE bi.sales_invoice_id IS NOT NULL AND bh.status = 'ISSUED'
            AND date(bh.billing_date, 'unixepoch', '+9 hours') <= ?1)
    GROUP BY si.partner_id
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
    WHERE cr.approval_status = 'APPROVED'
      AND date(cr.receipt_date, 'unixepoch', '+9 hours') <= ?1
      AND (cr.status = 'UNLINKED' OR date(cr.linked_at, 'unixepoch', '+9 hours') > ?1)
  )
  GROUP BY partner_id`;

// 買掛の元の行: 承認済みで未払い(payment_status = UNPAID)の仕入の税込額(返品・値引・赤伝は差し引く)。
// 区分は計上日(仕入日)から。期日の基準日も仕入日で、締め日で締め月を決める
// 基準日時点の未払いにする(BUG-143): 支払の作成で仕入は支払済み(PAID)になるので、基準日より後に作られた支払に
// 紐づく仕入は、基準日の時点では未払いとして数える(下の条件。支払日と作成日時の両方が基準日より後の時だけ)。
// 支払済みで紐づく支払が無い仕入は、支払済みのまま。承認の日時は見ない(基準日後の承認は反映されない)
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
  WHERE pr.status = 'APPROVED'
    AND (pr.payment_status = 'UNPAID'
      OR pr.id IN (SELECT phi.purchase_recognition_id FROM payment_header_items phi
          JOIN payment_headers ph ON ph.id = phi.payment_header_id
          WHERE phi.purchase_recognition_id IS NOT NULL
            AND date(ph.payment_date, 'unixepoch', '+9 hours') > ?1
            AND date(ph.created_at, 'unixepoch', '+9 hours') > ?1))
    AND date(pr.recognition_date, 'unixepoch', '+9 hours') <= ?1`;

// 仮払(BUG-143): 仮受と同じ考え方。基準日以前に払った、承認済みの単体支払で、基準日時点で未紐づけだったもの
// (紐づけ日時 linked_at が基準日より後なら、基準日の時点では未紐づけとみなす)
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
    WHERE cd.approval_status = 'APPROVED'
      AND date(cd.disbursement_date, 'unixepoch', '+9 hours') <= ?1
      AND (cd.status = 'UNLINKED' OR date(cd.linked_at, 'unixepoch', '+9 hours') > ?1)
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
