// TSK-029: 金額(標準単価など)の列を読む共通の処理。
// 空欄・列なしは { value: null }(既定の扱いは呼び出し側で決める。単価なら「今の単価を変えない」)。
// 0 以上の数字(小数可)は { value: 数値 }。それ以外(負の数・数字でない値・桁区切りのカンマを含む値)は null(その行の誤り)。
// 桁区切りのカンマは、他の CSV の数値の読み方(Number() で読めない値は誤りにする)に合わせて受け付けない。

const PLAIN_NON_NEGATIVE_NUMBER = /^(\d+(\.\d+)?|\.\d+)$/;

/** 0 以上の数字の列を読む。空欄は { value: null }、誤りは null */
export function readCsvNonNegativeAmount(raw: string | null | undefined): { value: number | null } | null {
  const value = (raw ?? "").trim();
  if (value === "") return { value: null };
  if (!PLAIN_NON_NEGATIVE_NUMBER.test(value)) return null;
  const n = Number(value);
  return Number.isFinite(n) ? { value: n } : null;
}
