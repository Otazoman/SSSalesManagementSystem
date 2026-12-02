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

interface UseQuoteFormCompanyProps {
  editingId: string | null;
}

/**
 * 見積書に印字する自社情報(会社名・住所・電話・FAX)の状態と、会社設定の取得。
 * 併せて、OTPダウンロードの宛先制限フラグ(メール送信画面で使う)も取得する。
 */
export function useQuoteFormCompany({ editingId }: UseQuoteFormCompanyProps) {
  const [companyName, setCompanyName] = useState("");
  const [companyZip, setCompanyZip] = useState("");
  const [companyAddress, setCompanyAddress] = useState("");
  const [companyTel, setCompanyTel] = useState("");
  const [companyFax, setCompanyFax] = useState("");
  // 💡 見積書OTPダウンロードの宛先制限(会社・システム設定 → メール送信設定)がONの場合、
  // 個別メール送信画面でも送信先を連絡先マスタからの選択のみに制限する(手入力不可)。
  const [isEmailRestrictedToContacts, setIsEmailRestrictedToContacts] =
    useState(false);

  useEffect(() => {
    async function loadCompanySettings() {
      try {
        const data = await apiFetchShared<CompanySettingsResponse>(
          "/api/company-settings",
        );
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

  // 💡 OTPダウンロード宛先制限フラグは新規/編集どちらでもメール送信モーダルで
  // 必要になるため、上のloadCompanySettingsとは独立して常に取得する
  useEffect(() => {
    apiFetchShared<CompanySettingsResponse>("/api/company-settings")
      .then((data) => {
        setIsEmailRestrictedToContacts(
          data.is_otp_download_restricted_to_contacts === true,
        );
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

export type QuoteFormCompany = ReturnType<typeof useQuoteFormCompany>;
