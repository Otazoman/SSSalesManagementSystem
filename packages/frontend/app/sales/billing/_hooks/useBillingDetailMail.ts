import { useState, useEffect } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { useCompanySettingsData } from "../../../_shared/data/use-company-settings-data";
import { BillingDetail } from "../_types";
import type { ConfirmFn } from "../../../_shared/hooks/use-confirm";
import { sendWithIssuedPdf } from "../../../_shared/report-pdf/issue-report-pdf";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";

// K-4-4: useQuoteForm.tsのPartnerContactOptionと同型
export interface PartnerContactOption {
  id: string;
  name: string;
  email?: string;
  department?: string;
  position?: string;
}

interface UseBillingDetailMailProps {
  confirm: ConfirmFn;
  setMessage: (msg: string) => void;
  setError: (msg: string) => void;
}

// 請求の詳細モーダルと、その中から行う請求書の再送付(単発メール)の state と操作
export function useBillingDetailMail({ confirm, setMessage, setError }: UseBillingDetailMailProps) {
  const [detail, setDetail] = useState<BillingDetail | null>(null);

  // K-4-4: 請求書の再送付モーダルの状態
  const [showMailModal, setShowMailModal] = useState(false);
  const [recipientEmail, setRecipientEmail] = useState("");
  const [partnerContacts, setPartnerContacts] = useState<PartnerContactOption[]>([]);
  // 再送付モーダルの宛先候補(取引先担当者マスタ)が読めなかったか(モーダルの中の通知に使う)
  const [contactsFailed, setContactsFailed] = useState(false);
  const loadPartnerContacts = async (partnerId: string) => {
    setContactsFailed(false);
    try {
      const contactsData = await apiFetch<PartnerContactOption[] | { data: PartnerContactOption[] }>(
        `/api/partner-contacts?partnerId=${partnerId}`,
      );
      setPartnerContacts(Array.isArray(contactsData) ? contactsData : contactsData.data || []);
    } catch (err) {
      console.error("取引先担当者マスタの取得に失敗しました", err);
      setPartnerContacts([]);
      setContactsFailed(true);
    }
  };
  const masterLoadFailures = useMasterLoadErrors([
    {
      label: "取引先担当者マスタ",
      error: contactsFailed ? true : undefined,
      retry: () => (detail ? loadPartnerContacts(detail.partnerId) : undefined),
    },
  ]);
  const [selectedContactId, setSelectedContactId] = useState("");
  const [isMailSending, setIsMailSending] = useState(false);
  // 追加要望: 請求書がOTPセルフダウンロード方式になったため、useSalesInvoiceForm.tsと同じく
  // OTPダウンロード宛先制限(会社設定)を反映する
  const { settings: companySettings, error: companyError } = useCompanySettingsData();
  const isEmailRestrictedToContacts = companySettings?.is_otp_download_restricted_to_contacts === true;

  useEffect(() => {
    if (companyError) console.error("OTPダウンロード宛先制限設定の取得に失敗しました", companyError);
  }, [companyError]);

  const handleOpenDetail = async (id: string) => {
    try {
      setError("");
      const data = await apiFetch<BillingDetail>(`/api/sales-billing/${id}`, {
        defaultErrorMessage: "請求詳細の取得に失敗しました",
      });
      setDetail(data);

      // K-4-4: 再送付モーダルの宛先候補として、請求先の取引先担当者マスタを取得
      await loadPartnerContacts(data.partnerId);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    }
  };

  // 追加要望: 一覧から詳細画面を経由せず直接「個別送信」できるようにする(初回送信・再送付とも)。
  // 中身はhandleOpenDetailと同じ詳細読み込みを行った上で、続けて送信モーダルを開くだけの合成アクション
  const handleQuickSendEmail = async (id: string) => {
    await handleOpenDetail(id);
    setShowMailModal(true);
  };

  const handleCloseDetail = () => {
    // BUG-120: 結果は詳細画面の中に出したため、閉じる時に消す(次に開いた詳細に前の結果を出さない)
    setMessage("");
    setError("");
    setDetail(null);
    setShowMailModal(false);
    setRecipientEmail("");
    setSelectedContactId("");
    setPartnerContacts([]);
  };

  // K-4-4: 連絡先プルダウン選択時の処理
  const handleContactSelect = (contactId: string) => {
    setSelectedContactId(contactId);
    if (!contactId) return;
    const contact = partnerContacts.find((c) => c.id === contactId);
    if (contact && contact.email) {
      setRecipientEmail(contact.email);
    }
  };

  // K-4-4: 請求書の再送付ハンドラー
  const handleSendEmail = async () => {
    if (!detail) return;
    // 宛先が正しくない間は、送信モーダル(MailSendModal)の「送信」が押せない(BUG-037: 念のための確認)
    if (!recipientEmail || !recipientEmail.includes("@")) return;
    if (
      !(await confirm(`請求 [ ${detail.id} ] の請求書を以下の宛先へ送信しますか？\n送信先: ${recipientEmail}`))
    ) {
      return;
    }

    setIsMailSending(true);
    setMessage("");
    setError("");
    try {
      await sendWithIssuedPdf("/api/sales-billing", detail.id, () =>
        apiFetch(`/api/sales-billing/${detail.id}/send-email`, {
        method: "POST",
        json: { recipientEmail },
        defaultErrorMessage: "メール送信に失敗しました",
      }),
      );
      setMessage("📧 メールの送信を予約しました");
      setShowMailModal(false);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsMailSending(false);
    }
  };

  return {
    detail,
    setDetail,
    masterLoadFailures,
    handleOpenDetail,
    handleCloseDetail,
    handleQuickSendEmail,
    showMailModal,
    setShowMailModal,
    recipientEmail,
    setRecipientEmail,
    partnerContacts,
    selectedContactId,
    handleContactSelect,
    isMailSending,
    setIsMailSending,
    isEmailRestrictedToContacts,
    handleSendEmail,
  };
}
