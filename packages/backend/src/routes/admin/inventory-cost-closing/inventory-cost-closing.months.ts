// 在庫の月次の締めの、月の計算(日本時間・YYYY-MM)。DB を使わない純粋な関数だけを置く

/** 1回の締め直しの API で計算する月の上限。1回の db.batch の文の数(月ごとに3文)が D1 の上限(50)に収まるようにする */
export const MAX_MONTHS_PER_RECLOSE_REQUEST = 12;

const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isValidClosingMonth(month: string): boolean {
  return MONTH_PATTERN.test(month);
}

/** 月(YYYY-MM)の翌月 */
export function nextClosingMonth(month: string): string {
  const m = MONTH_PATTERN.exec(month);
  if (!m) throw new Error(`月の形式が不正です: ${month}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
}

/** 月(YYYY-MM)の前月 */
export function previousClosingMonth(month: string): string {
  const m = MONTH_PATTERN.exec(month);
  if (!m) throw new Error(`月の形式が不正です: ${month}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
}

/** 月の初日 0時(日本時間)の秒。日本は夏時間が無いため +09:00 の固定で足りる */
export function jstMonthStartSec(month: string): number {
  if (!isValidClosingMonth(month)) throw new Error(`月の形式が不正です: ${month}`);
  return Math.floor(Date.parse(`${month}-01T00:00:00+09:00`) / 1000);
}

/** 日付(YYYY-MM-DD・日本時間)の属する月(YYYY-MM) */
export function monthOfJstDate(ymd: string): string {
  return ymd.slice(0, 7);
}

/**
 * 締め直しの計算の計画。締めた月の一覧(古い順)のうち、fromMonth 以降を最大件数まで選ぶ。
 * 残りがあれば nextMonth に続きの最初の月を入れる(done は nextMonth が無い時)。
 */
export function planReclose(
  closedMonths: readonly string[],
  fromMonth: string,
  maxMonths: number = MAX_MONTHS_PER_RECLOSE_REQUEST,
): { months: string[]; nextMonth: string | null; done: boolean } {
  const targets = closedMonths.filter((m) => m >= fromMonth);
  const months = targets.slice(0, maxMonths);
  const nextMonth = targets.length > months.length ? targets[months.length] : null;
  return { months, nextMonth, done: nextMonth === null };
}

/**
 * 締めの操作の可否。締められるのは「今月より前」の月だけ。
 * 1件も締めていない時は、今月より前ならどの月でも最初の月にできる。
 * 締めた後は、最後に締めた月の翌月だけ締められる(飛び番号・同じ月の二重の締めは不可)。
 */
export function checkCloseOrder(
  month: string,
  currentMonth: string,
  latestClosedMonth: string | null,
): { ok: true } | { ok: false; message: string } {
  if (month >= currentMonth) {
    return { ok: false, message: "締められるのは今月より前の月だけです" };
  }
  if (latestClosedMonth === null) return { ok: true };
  if (month <= latestClosedMonth) {
    return { ok: false, message: `${latestClosedMonth} より前の月は締め済みです。締め直す場合は締め直しを使ってください` };
  }
  const expected = nextClosingMonth(latestClosedMonth);
  if (month !== expected) {
    return { ok: false, message: `次に締める月は ${expected} です(月を飛ばして締めることはできません)` };
  }
  return { ok: true };
}
