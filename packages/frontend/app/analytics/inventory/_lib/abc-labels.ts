import type { AnalyticsAbcBasis } from "shared/analytics/inventory";

// ABC分析の基準(売上・仕入)ごとの見出しと説明。金額の列の名前だけが変わり、数え方の表示は同じ形にそろえる
export interface AbcLabels {
  /** 基準の名前(選択欄の表示) */
  basisName: string;
  /** 金額の合計の列(売上・仕入) */
  sale: string;
  /** 純額の列(純売上・純仕入) */
  net: string;
  /** 純額の合計の見出し */
  netTotalTitle: string;
  /** パレート図の aria-label */
  paretoAria: string;
  /** 結果が無い時の案内 */
  noRowsText: string;
  /** 純額がプラスの品目の説明(パレート図の下) */
  positiveNote: string;
  /** 累積比率の基準の説明 */
  cumulativeNote: string;
  /** 品目が無い明細の見出し */
  unassignedTitle: string;
}

export const ABC_LABELS: Record<AnalyticsAbcBasis, AbcLabels> = {
  sales: {
    basisName: "売上",
    sale: "売上",
    net: "純売上",
    netTotalTitle: "純売上の合計(税抜)",
    paretoAria: "品目別の純売上のパレート図",
    noRowsText: "この期間に承認済みの売上はありません。",
    positiveNote: "純売上がプラスの品目を表示しています(0 以下の品目は表に残ります)。",
    cumulativeNote: "累積比率の基準はプラスの純売上の合計",
    unassignedTitle: "品目が無い明細(対象外)",
  },
  purchases: {
    basisName: "仕入",
    sale: "仕入",
    net: "純仕入",
    netTotalTitle: "純仕入の合計(税抜)",
    paretoAria: "品目別の純仕入のパレート図",
    noRowsText: "この期間に承認済みの仕入はありません。",
    positiveNote: "純仕入がプラスの品目を表示しています(0 以下の品目は表に残ります)。",
    cumulativeNote: "累積比率の基準はプラスの純仕入の合計",
    unassignedTitle: "品目が無い明細(対象外)",
  },
};

/** 表の見出し・CSV の列(基準により売上か仕入)。返品・値引・訂正は両方で同じ */
export function abcHeaders(basis: AnalyticsAbcBasis): string[] {
  const labels = ABC_LABELS[basis];
  return ["順位", "品目", labels.sale, "返品", "値引", "訂正", labels.net, "累積比率", "区分"];
}
