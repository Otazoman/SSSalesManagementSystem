import * as v from "valibot";

// 数量の小数桁(TSK-015): 数量は DB では浮動小数(real)のため、小数3桁までに丸める・入力を止める。
// 入力の下限 0.001 と同じ桁。backend の platform/quantity と frontend・shared の入力定義で同じ値を使う
export const QUANTITY_DECIMALS = 3;
const SCALE = 10 ** QUANTITY_DECIMALS;

export const QUANTITY_DECIMALS_MESSAGE = `数量は小数${QUANTITY_DECIMALS}桁までで入力してください`;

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

