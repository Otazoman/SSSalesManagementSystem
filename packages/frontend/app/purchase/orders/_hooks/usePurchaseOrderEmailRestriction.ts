import { useEffect } from "react";
import { useCompanySettingsData } from "../../../_shared/data/use-company-settings-data";

export function usePurchaseOrderEmailRestriction() {
  // OTPダウンロード宛先制限(会社・システム設定)。見積/受注と同じ会社共通フラグで、
  // 発注書ダウンロード用OTP(purchase-order-download.service.ts)にも適用されるため、
  // 個別メール送信の宛先選択でも同じ制限を掛ける
  const { settings, error } = useCompanySettingsData();
  const isEmailRestrictedToContacts = settings?.is_otp_download_restricted_to_contacts === true;

  useEffect(() => {
    if (error) console.error("OTPダウンロード宛先制限設定の取得に失敗しました", error);
  }, [error]);
  return { isEmailRestrictedToContacts };
}
