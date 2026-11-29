import * as v from "valibot";
import { BadRequestError } from "../http/http-error";

/**
 * TSK-015: 数量(数量・引当数・残数・在庫数など)は DB では浮動小数(real)のため、
 * 0.1 + 0.2 = 0.30000000000000004 のような誤差が出る。数量は小数3桁までとし(入力の下限 0.001 と同じ)、
 * 足し引き・合計の結果と、DB から読んだ値を、比較の前にこの桁へ丸める(DB の列は変えない。ユーザー確認済み)
 */
export const QUANTITY_DECIMALS = 3;
const SCALE = 10 ** QUANTITY_DECIMALS;

export const QUANTITY_DECIMALS_MESSAGE = `数量は小数${QUANTITY_DECIMALS}桁までで入力してください`;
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

/** 小数3桁までの数か(1.2345 は false。数値でないものは false) */
export function hasValidQuantityDecimals(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const scaled = value * SCALE;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

/**
 * valibot の入力の確認: 小数3桁まで(v.pipe の最後に付ける)。
 * 止めるのは「数として読めて、小数4桁以上」の時だけ。未指定・空・数として読めない値の扱いは、元のスキーマ・処理のまま変えない
 */
export function quantityDecimals<TInput>(message: string = QUANTITY_DECIMALS_MESSAGE) {
  return v.check<TInput, string>((value: TInput) => {
    if (value === undefined || value === null || value === "") return true;
    const n = typeof value === "number" ? value : Number(value);
    return !Number.isFinite(n) || hasValidQuantityDecimals(n);
  }, message);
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
