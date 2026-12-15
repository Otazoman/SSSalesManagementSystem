import React from "react";
import { MailSendModal } from "../../../_shared/ui/MailSendModal";

export interface DeliveryNoteContactOption {
  id: string;
  name: string;
  email?: string;
}

import type { MasterLoadFailure } from "../../../_shared/hooks/use-master-load-errors";
interface DeliveryNoteMailModalProps {
  shipmentHeaderId: string;
  recipientEmail: string;
  setRecipientEmail: (v: string) => void;
  partnerContacts: DeliveryNoteContactOption[];
  /** 送信先の担当者マスタが読めなかった時の通知 */
  masterLoadFailures?: MasterLoadFailure[];
  selectedContactId: string;
  onContactSelect: (contactId: string) => void;
  onClose: () => void;
  onSend: () => void;
  isMailSending: boolean;
  // 送信に失敗した理由(サイトURLの未設定など)。モーダルの中に表示する(画面の上部はモーダルに隠れるため)
  error?: string;
  // BUG-130: 会社設定「宛先を登録済み連絡先に限定する」(ON なら宛先を手入力できない)
  restrictToRegisteredContacts?: boolean;
}

// 伝票の個別メール送信モーダル。実体は共通部品 MailSendModal(この伝票のタイトル・対象ID・案内文だけを渡す)
export function DeliveryNoteMailModal({
  shipmentHeaderId,
  partnerContacts,
  ...rest
}: DeliveryNoteMailModalProps) {
  return (
    <MailSendModal
      title="✉️ 納品書の個別メール送信"
      targetLabel="対象出庫伝票番号"
      targetId={shipmentHeaderId}
      contacts={partnerContacts}
      documentType="delivery_note"
      partnerWord="取引先"
      manualHint="※取引先担当者マスタから選択、あるいは手入力で指定できます。"
      placeholder="example@customer.com"
      {...rest}
    />
  );
}
