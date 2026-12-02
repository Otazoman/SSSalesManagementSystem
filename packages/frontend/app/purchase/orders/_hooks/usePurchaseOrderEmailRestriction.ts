import { useState, useEffect } from "react";
import { apiFetchShared } from "../../../_shared/hooks/use-api-fetch";

interface CompanySettingsResponse {
  is_otp_download_restricted_to_contacts?: boolean;
}

export function usePurchaseOrderEmailRestriction() {
  // OTPダウンロード宛先制限(会社・システム設定)。見積/受注と同じ会社共通フラグで、
  // 発注書ダウンロード用OTP(purchase-order-download.service.ts)にも適用されるため、
  // 個別メール送信の宛先選択でも同じ制限を掛ける
  const [isEmailRestrictedToContacts, setIsEmailRestrictedToContacts] = useState(false);

  useEffect(() => {
    apiFetchShared<CompanySettingsResponse>("/api/company-settings")
      .then((data) => {
        setIsEmailRestrictedToContacts(data.is_otp_download_restricted_to_contacts === true);
      })
      .catch((err) => {
        console.error("OTPダウンロード宛先制限設定の取得に失敗しました", err);
      });
  }, []);
  return { isEmailRestrictedToContacts };
}
