import { useCompanySettingsData } from "../data/use-company-settings-data";
import { toTaxRoundingMode, type TaxRoundingMode } from "../tax-amounts";

/**
 * BUG-042: 会社設定の消費税の端数処理(`tax_rounding_mode`)を取得する共通hook。
 * 見積・受注・売上・仕入計上・発注・購買申請のフォームで、消費税の表示に使う(usePaginationSetting と同じ方針)。
 * 取得できない場合は初期値(切り捨て)。保存する金額は Backend が会社設定で計算し直す。
 */
export function useTaxRoundingMode(): TaxRoundingMode {
  const { settings } = useCompanySettingsData();
  // 未取得・取得失敗の時は toTaxRoundingMode が初期値(切り捨て)を返す
  return toTaxRoundingMode(settings?.tax_rounding_mode);
}
