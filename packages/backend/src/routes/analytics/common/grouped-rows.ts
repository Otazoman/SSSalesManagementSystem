// 分析の集計結果(キーごとの行)の共通部品。今年の行と前年の行をキーで組み合わせ、名前・並び順・増減率を付ける。
// 売上の分析とは別の画面(見積・受注・発注・購買申請・仕入)で使う。売上の分析は sales/sales.service.ts に同じ考え方の処理を持つ。
import { shiftYmdByYears, type AnalyticsGroupKind } from "../sales/sales-aggregation";

/** 集計の1行の識別に使う列(キーが無い行は null。品目が無い明細は品目名で分けるため label も持つ) */
export interface KeyedRow {
  key: string | null;
  label: string | null;
}

/** 今年と前年を組み合わせた1行。current が null の行は、前年だけに出てきたキー(今年は 0 として扱う) */
export interface PairedRow<C> {
  key: string | null;
  label: string | null;
  current: C | null;
  /** 前年の値(前年の行が無ければ null) */
  previous: number | null;
}

/** 日付の期間を前年の同じ期間にする(同じ月日) */
export function previousPeriodOf(from: string, to: string): { from: string; to: string } {
  return { from: shiftYmdByYears(from, -1), to: shiftYmdByYears(to, -1) };
}

/** 前年の月のキー(YYYY-MM)を、今年の期間のキーに直す(前年の 2024-04 → 今年の 2025-04) */
function previousMonthKeyToCurrent(key: string): string {
  const [y, m] = key.split("-");
  return `${Number(y) + 1}-${m}`;
}

/** 行の識別子。品目が無い明細はキーが null のため、品目名で分ける */
function identityOf(key: string | null, label: string | null): string {
  return key === null ? `\u0000${label ?? ""}` : key;
}

/**
 * 今年の行と前年の行を、キー(月別は前年を今年の年にそろえる)で組み合わせる。
 * previousValue は前年の行から前年の値(純額など)を取る関数。前年だけに出てくるキーは今年の行を null として足す。
 */
export function pairWithPreviousRows<C extends KeyedRow, P extends KeyedRow>(
  kind: AnalyticsGroupKind,
  current: C[],
  previous: P[],
  previousValue: (row: P) => number,
): PairedRow<C>[] {
  const entries = new Map<string, PairedRow<C>>();
  for (const row of current) {
    entries.set(identityOf(row.key, row.label), { key: row.key, label: row.label, current: row, previous: null });
  }
  for (const row of previous) {
    const key = kind === "month" && row.key !== null ? previousMonthKeyToCurrent(row.key) : row.key;
    const id = identityOf(key, row.label);
    const entry = entries.get(id) ?? { key, label: row.label, current: null, previous: null };
    entry.previous = previousValue(row);
    entries.set(id, entry);
  }
  return [...entries.values()];
}

/** 名前を付ける。名前は JOIN で取った label を優先し、無いキーだけ既定の表示にする */
export function resolveGroupName(kind: AnalyticsGroupKind, key: string | null, label: string | null): string {
  switch (kind) {
    case "month":
      return key ?? "";
    case "partner":
      return label ?? key ?? "(取引先なし)";
    case "item":
      if (key !== null) return label ?? key;
      return label ?? "(品目名なし)";
    case "person":
      if (key === null) return "(未設定)";
      return label ?? key;
    case "department":
      if (key === null) return "(未設定)";
      return label ?? "(不明)";
    case "itemCategory":
      if (key === null) return "未分類";
      return label ?? key;
  }
}

/**
 * 合計に使う行。品目の分類は1つの明細が複数の分類に入りうるため、分類ごとの行の和では合計が二重に数えられる。
 * そのため分類の時だけ、グループに分けない集計(total)を取り直す。それ以外は行の和と同じなので、行をそのまま使う。
 */
export async function totalSourceRows<R>(groupBy: string, rows: R[], fetchTotal: () => Promise<R[]>): Promise<R[]> {
  return groupBy === "itemCategory" ? fetchTotal() : rows;
}

/** 並び順: 月別は時系列、それ以外は値の多い順(同じ値は名前順) */
export function sortGroupRows<T extends { key: string | null; name: string }>(
  kind: AnalyticsGroupKind,
  rows: T[],
  value: (row: T) => number,
): T[] {
  return rows.sort((a, b) => {
    if (kind === "month") return (a.key ?? "").localeCompare(b.key ?? "");
    return value(b) - value(a) || a.name.localeCompare(b.name, "ja");
  });
}

/** 増減率((今年 − 前年) ÷ |前年|)。前年が無い(比較しない)か 0 の時は null */
export function changeRateOf(current: number, previous: number | null): number | null {
  return previous === null || previous === 0 ? null : (current - previous) / Math.abs(previous);
}
