// REQ-038: 一覧の「担当者」検索条件の既定値(ログイン中のユーザー)。
// - システム管理者(roleId "admin")は既定値が空(全員)。それ以外はログイン中の社員番号。
// - 検索条件が null/undefined(未指定)の時は既定値を使う。"" は「すべて」を明示した指定(欄の × で外した時など)。
// - ユーザーが未確定の間は null を返す。その間は一覧を読まない(最初の一覧の依頼に既定値を入れるため)。

export interface StaffFilterUser {
  roleId: string;
  employeeNumber: string;
}

/** 担当者の既定値。ユーザー未確定なら null */
export function staffFilterDefault(user: StaffFilterUser | null | undefined): string | null {
  if (!user) return null;
  if (user.roleId === "admin") return "";
  return user.employeeNumber ?? "";
}

/** 担当者の条件が未指定(null/undefined)なら既定値に置き換える。それ以外の値はそのまま返す */
export function applyStaffFilter<F extends object>(filters: F, key: keyof F, defaultValue: string): F {
  const value = filters[key];
  if (value !== null && value !== undefined) return filters;
  return { ...filters, [key]: defaultValue };
}

/** 一覧の URL 用に、未指定(null/undefined)の項目を外した検索条件にする */
export function dropNullFilters(filters: object): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (typeof value === "string") result[key] = value;
  }
  return result;
}
