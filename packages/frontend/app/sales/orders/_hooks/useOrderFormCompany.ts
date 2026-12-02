import { useState, useEffect } from "react";
import { apiFetchShared } from "../../../_shared/hooks/use-api-fetch";

export interface CompanySettingsResponse {
  company_name?: string;
  company_zip?: string;
  company_address?: string;
  company_tel?: string;
  company_fax?: string;
  is_otp_download_restricted_to_contacts?: boolean;
}

interface UseOrderFormCompanyProps {
  editingId: string | null;
}

/**
 * 注文請書に印字する自社情報(会社名・住所・電話・FAX)の状態と、会社設定の取得。
 * 併せて、OTPダウンロードの宛先制限フラグ(メール送信画面で使う)も取得する。
 */
export function useOrderFormCompany({ editingId }: UseOrderFormCompanyProps) {
  const [companyName, setCompanyName] = useState("");
  const [companyZip, setCompanyZip] = useState("");
  const [companyAddress, setCompanyAddress] = useState("");
  const [companyTel, setCompanyTel] = useState("");
  const [companyFax, setCompanyFax] = useState("");
  const [isEmailRestrictedToContacts, setIsEmailRestrictedToContacts] = useState(false);

  useEffect(() => {
    async function loadCompanySettings() {
      try {
        const data = await apiFetchShared<CompanySettingsResponse>("/api/company-settings");
        setCompanyName(data.company_name || "");
        setCompanyZip(data.company_zip || "");
        setCompanyAddress(data.company_address || "");
        setCompanyTel(data.company_tel || "");
        setCompanyFax(data.company_fax || "");
      } catch (err) {
        console.error("会社設定の取得に失敗しました", err);
      }
    }
    if (!editingId) {
      void loadCompanySettings();
    }
  }, [editingId]);

  useEffect(() => {
    apiFetchShared<CompanySettingsResponse>("/api/company-settings")
      .then((data) => {
        setIsEmailRestrictedToContacts(data.is_otp_download_restricted_to_contacts === true);
      })
      .catch((err) => {
        console.error("OTPダウンロード宛先制限設定の取得に失敗しました", err);
      });
  }, []);

  return {
    companyName,
    setCompanyName,
    companyZip,
    setCompanyZip,
    companyAddress,
    setCompanyAddress,
    companyTel,
    setCompanyTel,
    companyFax,
    setCompanyFax,
    isEmailRestrictedToContacts,
  };
}

export type OrderFormCompany = ReturnType<typeof useOrderFormCompany>;
