// BUG-042: 消費税の端数処理(画面の表示用)。計算の実体は report-renderer/compute-tax-amounts(backend と同じもの)。
// ここには、画面の選択肢(表示名)だけを置く。既存の読み込み先を変えないため、計算の関数も再公開する。

export {
  DEFAULT_TAX_ROUNDING_MODE,
  roundTaxAmount,
  toTaxRoundingMode,
  type TaxRoundingMode,
} from "report-renderer/compute-tax-amounts";

import type { TaxRoundingMode } from "report-renderer/compute-tax-amounts";

export const TAX_ROUNDING_MODE_OPTIONS: { value: TaxRoundingMode; label: string }[] = [
  { value: "floor", label: "切り捨て" },
  { value: "round", label: "四捨五入" },
  { value: "ceil", label: "切り上げ" },
];
