import { useState, useEffect, useRef } from "react";
import { useCompanySettingsData } from "../../../_shared/data/use-company-settings-data";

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
  const { settings, error } = useCompanySettingsData();
  // 新規の時は、会社設定を読めた時点で1回だけ反映する(読み直しで入力中の値を上書きしない)
  const companyAppliedRef = useRef(false);

  useEffect(() => {
    if (editingId || companyAppliedRef.current || !settings) return;
    companyAppliedRef.current = true;
    setCompanyName(settings.company_name || "");
    setCompanyZip(settings.company_zip || "");
    setCompanyAddress(settings.company_address || "");
    setCompanyTel(settings.company_tel || "");
    setCompanyFax(settings.company_fax || "");
  }, [editingId, settings]);

  useEffect(() => {
    if (!editingId && error) console.error("会社設定の取得に失敗しました", error);
  }, [editingId, error]);

  // 💡 OTPダウンロード宛先制限フラグは新規/編集どちらでもメール送信モーダルで
  // 必要になるため、読み込みの成否によらず会社設定から導く
  const isEmailRestrictedToContacts = settings?.is_otp_download_restricted_to_contacts === true;

  useEffect(() => {
    if (error) console.error("OTPダウンロード宛先制限設定の取得に失敗しました", error);
  }, [error]);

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
