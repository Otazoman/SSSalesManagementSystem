import { BadRequestError } from "../http/http-error";
import {
  QUANTITY_DECIMALS,
  QUANTITY_DECIMALS_MESSAGE,
  hasValidQuantityDecimals,
  quantityDecimals,
} from "shared/validation/quantity-decimals";

// 小数桁・入力チェックの定義は packages/shared/src/validation/quantity-decimals.ts に置く(backend と frontend・shared の入力定義で同じもの)。
// ここは既存の読み込み先を変えないための再公開。
export { QUANTITY_DECIMALS, QUANTITY_DECIMALS_MESSAGE, hasValidQuantityDecimals, quantityDecimals };

/**
 * TSK-015: 数量(数量・引当数・残数・在庫数など)は DB では浮動小数(real)のため、
 * 0.1 + 0.2 = 0.30000000000000004 のような誤差が出る。数量は小数3桁までとし(入力の下限 0.001 と同じ)、
 * 足し引き・合計の結果と、DB から読んだ値を、比較の前にこの桁へ丸める(DB の列は変えない。ユーザー確認済み)
 */
const SCALE = 10 ** QUANTITY_DECIMALS;

/** 小数の桁の誤りで止めた時の BadRequestError の code(取込の処理が、他のエラーと見分けて文言をそのまま返すため) */
export const QUANTITY_DECIMALS_ERROR_CODE = "QUANTITY_DECIMALS";

/** 小数3桁に丸める(0.5 は 0 から遠い方へ。-0 は 0 にする)。null・undefined・数値でないものは 0 */
export function roundQuantity(value: number | string | null | undefined): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 0;
  const rounded = (Math.sign(n) * Math.round(Math.abs(n) * SCALE)) / SCALE;
  return rounded === 0 ? 0 : rounded;
}

/** 数量の合計(足すたびに丸めず、最後に1回丸める) */
export function sumQuantities(values: Iterable<number | string | null | undefined>): number {
  let total = 0;
  for (const value of values) total += Number(value ?? 0) || 0;
  return roundQuantity(total);
}

/**
 * CSV の取込で、1行ずつ書き込む処理(batch にまとめていない処理)のために、書き込みの前に数量の列を全行確かめる。
 * rows はヘッダーを含む全行。小数4桁以上の値があれば、行番号付きで 400
 */
export function assertCsvQuantityColumn(rows: readonly string[][], columnIndex: number): void {
  if (columnIndex < 0) return;
  rows.slice(1).forEach((cols, i) => {
    const raw = cols[columnIndex]?.trim();
    if (!raw) return;
    const n = Number(raw);
    if (Number.isFinite(n) && !hasValidQuantityDecimals(n)) {
      throw new BadRequestError(`${i + 2}行目: ${QUANTITY_DECIMALS_MESSAGE}(${raw})`, QUANTITY_DECIMALS_ERROR_CODE);
    }
  });
}

/**
 * CSV の取込の数量の列: 空なら defaultValue、小数4桁以上なら 400(取込は最後の batch でまとめて書くため、途中で止めても半端に残らない)。
 * 数値でない値の扱いは今までどおり(Number() の結果をそのまま返す)
 */
export function parseCsvQuantity(raw: string | null | undefined, defaultValue: number): number {
  if (!raw) return defaultValue;
  const n = Number(raw);
  if (Number.isFinite(n) && !hasValidQuantityDecimals(n)) {
    throw new BadRequestError(`${QUANTITY_DECIMALS_MESSAGE}(${raw})`, QUANTITY_DECIMALS_ERROR_CODE);
  }
  return n;
}
