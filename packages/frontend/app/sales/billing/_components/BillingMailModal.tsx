import React from "react";
import { PartnerContactOption } from "../_hooks/useBillingActions";
import { MailSendModal } from "../../../_shared/ui/MailSendModal";

import type { MasterLoadFailure } from "../../../_shared/hooks/use-master-load-errors";
interface BillingMailModalProps {
  billingHeaderId: string;
  recipientEmail: string;
  setRecipientEmail: (v: string) => void;
  partnerContacts: PartnerContactOption[];
  /** 送信先の担当者マスタが読めなかった時の通知 */
  masterLoadFailures?: MasterLoadFailure[];
  selectedContactId: string;
  restrictToRegisteredContacts?: boolean;
  onContactSelect: (contactId: string) => void;
  onClose: () => void;
  onSend: () => void;
  isMailSending: boolean;
  // BUG-120: 送信のエラーを送信モーダルの中に出す
  error?: string;
}

// 伝票の個別メール送信モーダル。実体は共通部品 MailSendModal(この伝票のタイトル・対象ID・案内文だけを渡す)
export function BillingMailModal({
  billingHeaderId,
  partnerContacts,
  restrictToRegisteredContacts,
  ...rest
}: BillingMailModalProps) {
  return (
    <MailSendModal
      title="📧 請求書の送信"
      targetLabel="対象請求ID"
      targetId={billingHeaderId}
      contacts={partnerContacts}
      documentType="billing"
      restrictToRegisteredContacts={restrictToRegisteredContacts}
      partnerWord="取引先"
      manualHint="※取引先担当者マスタから選択、あるいは手入力で指定できます。"
      placeholder="example@customer.com"
      {...rest}
    />
  );
}
