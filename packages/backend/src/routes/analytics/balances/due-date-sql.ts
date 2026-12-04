// 支払期日(due_date)を SQL で求める。1 行ごとに日付を計算し、取引先ごとの集計は呼び出し側の GROUP BY で行う。
//
// 入力(input の SELECT が出す列):
//   base_date            基準の日付(日本時間の YYYY-MM-DD。売掛は請求日、買掛は仕入日)
//   closing_day          締め日(1〜31。0・31・99 は月末)。closingRule = "closing-day" の時だけ使う
//   payment_month_offset 締め月から何か月後に支払うか(NULL なら期日未設定)
//   payment_day          支払日(1〜31。0・31・99 は月末。NULL なら期日未設定)
//
// closingRule:
//   "closing-day"(買掛): 締め月。基準日の日 <= 締め日 なら基準日の月、より後なら翌月。
//                        月末締め(0/31/99)は常に基準日の月。締め日が NULL なら期日未設定。
//   "base-month"(売掛):  基準日そのものを締め日とみなし、締め月は基準日の月(締め日は使わない)。
//
// 期日: 締め月 + payment_month_offset か月の、支払日。月末払い(0/31/99)は月末。
//   支払日がその月の日数を超える時は月末に寄せる(例: 30 日払いの 2 月は 28 日か 29 日)。
//
// 出力: 入力の列に加えて、closing_month(締め月の 1 日)、payment_month(支払月の 1 日)、
//   due_date(期日・YYYY-MM-DD。未設定は NULL)、overdue_days(基準日 − 期日。正の値が期日超過の日数。未設定は NULL)。
//
// asOfParam は基準日(asOf・日本時間の YYYY-MM-DD)を束縛したパラメータ(既定は ?1)。
export type ClosingRule = "closing-day" | "base-month";

export function dueDateSql(input: string, closingRule: ClosingRule, asOfParam = "?1"): string {
  const closingMonth =
    closingRule === "base-month"
      ? "date(s.base_date, 'start of month')"
      : `CASE
              WHEN s.closing_day IS NULL THEN NULL
              ELSE date(s.base_date, 'start of month',
                CASE
                  WHEN s.closing_day IN (0, 31, 99) OR CAST(strftime('%d', s.base_date) AS INTEGER) <= s.closing_day
                    THEN '+0 months'
                  ELSE '+1 month'
                END)
            END`;
  return `
    SELECT x.*,
      CAST(julianday(${asOfParam}) - julianday(x.due_date) AS INTEGER) AS overdue_days
    FROM (
      SELECT y.*,
        CASE
          WHEN y.payment_month IS NULL OR y.payment_day IS NULL THEN NULL
          WHEN y.payment_day IN (0, 31, 99) THEN date(y.payment_month, '+1 month', '-1 day')
          ELSE min(
            date(y.payment_month, '+' || (y.payment_day - 1) || ' days'),
            date(y.payment_month, '+1 month', '-1 day'))
        END AS due_date
      FROM (
        SELECT z.*,
          date(z.closing_month, '+' || z.payment_month_offset || ' months') AS payment_month
        FROM (
          SELECT s.*, ${closingMonth} AS closing_month
          FROM (${input}) s
        ) z
      ) y
    ) x`;
}
