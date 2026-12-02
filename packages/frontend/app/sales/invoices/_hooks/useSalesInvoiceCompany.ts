import { useState, useEffect } from "react";
import { apiFetchShared } from "../../../_shared/hooks/use-api-fetch";

export interface CompanySettingsResponse {
  company_name?: string;
  company_address?: string;
  company_tel?: string;
  company_fax?: string;
  is_otp_download_restricted_to_contacts?: boolean;
}

interface UseSalesInvoiceCompanyProps {
  editingId: string | null;
}

/**
 * 売上書に印字する自社情報(会社名・住所・電話・FAX)の状態と、会社設定の取得。
 * 併せて、OTPダウンロードの宛先制限フラグ(メール送信画面で使う)も取得する。
 */
export function useSalesInvoiceCompany({ editingId }: UseSalesInvoiceCompanyProps) {
  const [companyName, setCompanyName] = useState("");
  const [companyAddress, setCompanyAddress] = useState("");
  const [companyTel, setCompanyTel] = useState("");
  const [companyFax, setCompanyFax] = useState("");
  // K-4-1: 送信先の制限フラグ(useQuoteForm.tsと同型)
  const [isEmailRestrictedToContacts, setIsEmailRestrictedToContacts] = useState(false);

  useEffect(() => {
    async function loadCompanySettings() {
      try {
        const data = await apiFetchShared<CompanySettingsResponse>("/api/company-settings");
        setCompanyName(data.company_name || "");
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

  // K-4-1: OTPダウンロード宛先制限フラグ(useQuoteForm.tsと同型、新規/編集どちらでも必要なため独立取得)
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
    companyAddress,
    setCompanyAddress,
    companyTel,
    setCompanyTel,
    companyFax,
    setCompanyFax,
    isEmailRestrictedToContacts,
  };
}

export type SalesInvoiceCompany = ReturnType<typeof useSalesInvoiceCompany>;
