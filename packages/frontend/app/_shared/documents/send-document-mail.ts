// 伝票の1件送信(見積書・注文請書・売上関連書類)の共通の流れ。
// 宛先の確認 → 確認ダイアログ → 送信 → 成功したら送信モーダルを閉じる、の順は各画面で同じ。
// 文書名・送信の呼び出し・モーダルを閉じる処理だけを画面ごとに渡す。

export interface SendDocumentMailOptions {
  /** 確認ダイアログに出す文書名(例: "見積書") */
  documentLabel: string;
  documentId: string;
  recipientEmail: string;
  confirm: (message: string) => Promise<boolean>;
  /** 送信の呼び出し。画面が送信用の処理を渡していない時は未指定(何もしない) */
  send?: (recipientEmail: string) => Promise<boolean>;
  closeModal: () => void;
}

export async function sendDocumentMail({
  documentLabel,
  documentId,
  recipientEmail,
  confirm,
  send,
  closeModal,
}: SendDocumentMailOptions): Promise<void> {
  // 宛先が正しくない間は、送信モーダル(MailSendModal)の「送信」が押せない(BUG-037: 念のための確認)
  if (!recipientEmail || !recipientEmail.includes("@")) return;

  if (
    !(await confirm(
      `${documentLabel} [ ${documentId} ] を以下の宛先へ送信しますか？\n送信先: ${recipientEmail}`,
    ))
  ) {
    return;
  }

  if (send) {
    const success = await send(recipientEmail);
    if (success) {
      closeModal();
    }
  }
}
