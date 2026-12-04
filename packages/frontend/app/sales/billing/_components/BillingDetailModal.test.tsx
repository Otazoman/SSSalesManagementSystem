import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { BillingDetailModal } from "./BillingDetailModal";
import { BillingDetail } from "../_types";
import { refundFixture } from "../../../_shared/_test-support/refund-api-fixtures";

// BUG-045: 確認(useConfirm)は結果を Promise で返すため、クリックの後に確認の結果を待つ
const flush = () => act(async () => {});

const DETAIL: BillingDetail = {
  id: "BL-1",
  partnerId: "P-1",
  title: "テスト請求",
  billingDate: "2026-09-01T00:00:00.000Z",
  mode: "PER_TRANSACTION",
  status: "DRAFT",
  totalAmount: 11000,
  taxAmount: 1000,
  reconciledAmount: 0,
  reconciliationStatus: "UNRECONCILED",
  memo: null,
  periodStart: null,
  periodEnd: null,
  invoicePdfR2Path: null,
  billingType: "NORMAL",
  salesOrderId: null,
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
  items: [],
  paymentReceipts: [],
};

function renderModal(onClose = vi.fn()) {
  render(
    <BillingDetailModal
      detail={DETAIL}
      onClose={onClose}
      onGeneratePDF={vi.fn()}
      onRecordPaymentReceipt={vi.fn(async () => true)}
      showMailModal={false}
      setShowMailModal={vi.fn()}
      recipientEmail=""
      setRecipientEmail={vi.fn()}
      partnerContacts={[]}
      selectedContactId=""
      onContactSelect={vi.fn()}
      onSendEmail={vi.fn()}
      isMailSending={false}
    />,
  );
  return onClose;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("BillingDetailModal(編集キャンセル時の確認)", () => {
  it("入金消込欄を編集後に✕を押すと確認し、続けるを選ぶと閉じない", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const onClose = renderModal();

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: "ダイアログを閉じる" }));
    await flush();

    expect(confirmSpy).toHaveBeenCalledWith("保存していない編集を破棄しますか？");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("何も編集していなければ、✕を押しても確認せずに閉じる", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    const onClose = renderModal();

    fireEvent.click(screen.getByRole("button", { name: "ダイアログを閉じる" }));
    await flush();

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("BillingDetailModal: 請求の削除", () => {
  const DELETE_BUTTON = /この請求を削除する/;

  function renderWithDelete(detail: BillingDetail, onDeleteBilling?: (id: string) => Promise<boolean>) {
    render(
      <BillingDetailModal
        detail={detail}
        onClose={vi.fn()}
        onGeneratePDF={vi.fn()}
        onRecordPaymentReceipt={vi.fn(async () => true)}
        showMailModal={false}
        setShowMailModal={vi.fn()}
        recipientEmail=""
        setRecipientEmail={vi.fn()}
        partnerContacts={[]}
        selectedContactId=""
        onContactSelect={vi.fn()}
        onSendEmail={vi.fn()}
        isMailSending={false}
        onDeleteBilling={onDeleteBilling}
      />,
    );
  }

  it("削除できる請求で削除の関数が渡されていれば削除ボタンを出し、押すと請求の番号で呼ぶ", async () => {
    const onDelete = vi.fn(async () => true);
    renderWithDelete(DETAIL, onDelete);

    fireEvent.click(screen.getByRole("button", { name: DELETE_BUTTON }));
    await flush();

    expect(onDelete).toHaveBeenCalledWith("BL-1");
  });

  it("削除の関数が渡されていなければ、削除ボタンを出さない", () => {
    renderWithDelete(DETAIL);

    expect(screen.queryByRole("button", { name: DELETE_BUTTON })).not.toBeInTheDocument();
  });

  it("入金消込が記録済み(消込額が0より大きい)の請求では、削除ボタンを出さない", () => {
    renderWithDelete({ ...DETAIL, status: "ISSUED", reconciledAmount: 1000 }, vi.fn(async () => true));

    expect(screen.queryByRole("button", { name: DELETE_BUTTON })).not.toBeInTheDocument();
  });

  it("承認申請中の請求では、削除ボタンを出さない", () => {
    renderWithDelete({ ...DETAIL, status: "PENDING_APPROVAL" }, vi.fn(async () => true));

    expect(screen.queryByRole("button", { name: DELETE_BUTTON })).not.toBeInTheDocument();
  });

  it("承認申請中の入金がある請求では、削除ボタンを出さない", () => {
    renderWithDelete(
      {
        ...DETAIL,
        status: "ISSUED",
        paymentReceipts: [
          {
            id: "RC-1",
            billingHeaderId: "BL-1",
            receivedDate: "2026-09-02T00:00:00.000Z",
            amount: 1000,
            method: "BANK_TRANSFER",
            reconciledById: "U-1",
            reconciledAt: "2026-09-02T00:00:00.000Z",
            approvalStatus: "PENDING",
          },
        ],
      },
      vi.fn(async () => true),
    );

    expect(screen.queryByRole("button", { name: DELETE_BUTTON })).not.toBeInTheDocument();
  });

  it("前受請求では、受注の画面から作り直せることを示す", () => {
    renderWithDelete({ ...DETAIL, billingType: "ADVANCE", salesOrderId: "SO-1" }, vi.fn(async () => true));

    expect(screen.getByText(/前受請求を削除すると、受注の金額・明細・取引区分を変えられるようになり、受注の画面から作り直せます/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: DELETE_BUTTON })).toBeInTheDocument();
  });

  it("通常の請求では、前受請求の説明を出さない", () => {
    renderWithDelete(DETAIL, vi.fn(async () => true));

    expect(screen.queryByText(/作り直せます/)).not.toBeInTheDocument();
  });
});

describe("BillingDetailModal: BUG-051 未発行の請求・請求額を超える入金", () => {
  function renderWith(detail: BillingDetail, onRecord = vi.fn(async () => true)) {
    render(
      <BillingDetailModal
        detail={detail}
        onClose={vi.fn()}
        onGeneratePDF={vi.fn()}
        onRecordPaymentReceipt={onRecord}
        showMailModal={false}
        setShowMailModal={vi.fn()}
        recipientEmail=""
        setRecipientEmail={vi.fn()}
        partnerContacts={[]}
        selectedContactId=""
        onContactSelect={vi.fn()}
        onSendEmail={vi.fn()}
        isMailSending={false}
      />,
    );
    return onRecord;
  }

  it("未発行(下書き)の請求では、発行が必要なことを表示し、入金を記録できない", () => {
    renderWith(DETAIL);

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "5000" } });

    expect(screen.getByText(/請求書を発行してから入金を記録できます/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "入金を記録する" })).toBeDisabled();
  });

  it("未消込額を超える入金は、超えた分を仮受金(REQ-030 手順3。以前は前受金)として登録することを確認し、キャンセルなら記録しない", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const onRecord = renderWith({ ...DETAIL, status: "ISSUED", reconciledAmount: 1000 });

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "15000" } });
    fireEvent.click(screen.getByRole("button", { name: "入金を記録する" }));
    await flush();

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("¥5,000 は仮受金"));
    expect(onRecord).not.toHaveBeenCalled();
  });

  it("確認で続けると、入力した金額のまま記録する(超過分の仮受金はサーバー側で登録する)", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const onRecord = renderWith({ ...DETAIL, status: "ISSUED" });

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "12000" } });
    fireEvent.click(screen.getByRole("button", { name: "入金を記録する" }));
    await flush();

    expect(onRecord).toHaveBeenCalledWith("BL-1", expect.objectContaining({ amount: 12000 }));
  });

  it("未消込額以内の入金は、確認を出さずに記録する", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    const onRecord = renderWith({ ...DETAIL, status: "ISSUED" });

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "11000" } });
    fireEvent.click(screen.getByRole("button", { name: "入金を記録する" }));
    await flush();

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onRecord).toHaveBeenCalledTimes(1);
  });
});

describe("BillingDetailModal: BUG-087 記録した後の✕", () => {
  function renderWith(saved: boolean) {
    const onClose = vi.fn();
    render(
      <BillingDetailModal
        detail={{ ...DETAIL, status: "ISSUED" }}
        onClose={onClose}
        onGeneratePDF={vi.fn()}
        onRecordPaymentReceipt={vi.fn(async () => saved)}
        showMailModal={false}
        setShowMailModal={vi.fn()}
        recipientEmail=""
        setRecipientEmail={vi.fn()}
        partnerContacts={[]}
        selectedContactId=""
        onContactSelect={vi.fn()}
        onSendEmail={vi.fn()}
        isMailSending={false}
      />,
    );
    return onClose;
  }

  it("入金の記録に成功した後は、✕で確認を出さずに閉じる", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    const onClose = renderWith(true);

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: "入金を記録する" }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "ダイアログを閉じる" }));
    await flush();

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("記録に失敗した時は、入力が残るため✕で確認する", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const onClose = renderWith(false);

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: "入金を記録する" }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "ダイアログを閉じる" }));
    await flush();

    expect(confirmSpy).toHaveBeenCalledWith("保存していない編集を破棄しますか？");
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("BillingDetailModal: BUG-094 0円の請求", () => {
  function renderDetail(detail: BillingDetail, onRecordPaymentReceipt = vi.fn(async () => true)) {
    render(
      <BillingDetailModal
        detail={detail}
        onClose={vi.fn()}
        onGeneratePDF={vi.fn()}
        onRecordPaymentReceipt={onRecordPaymentReceipt}
        showMailModal={false}
        setShowMailModal={vi.fn()}
        recipientEmail=""
        setRecipientEmail={vi.fn()}
        partnerContacts={[]}
        selectedContactId=""
        onContactSelect={vi.fn()}
        onSendEmail={vi.fn()}
        isMailSending={false}
      />,
    );
    return onRecordPaymentReceipt;
  }

  it("発行済みで請求額が0円・未完了なら「0円で消込を完了する」を出し、0円で記録する", async () => {
    const onRecord = renderDetail({ ...DETAIL, status: "ISSUED", totalAmount: 0, taxAmount: 0 });
    fireEvent.click(screen.getByRole("button", { name: "0円で消込を完了する" }));
    await flush();
    expect(onRecord).toHaveBeenCalledWith("BL-1", expect.objectContaining({ amount: 0 }));
  });

  it("未発行(下書き)・未消込額がある時は出さない", () => {
    renderDetail({ ...DETAIL, status: "DRAFT", totalAmount: 0, taxAmount: 0 });
    expect(screen.queryByRole("button", { name: "0円で消込を完了する" })).not.toBeInTheDocument();
  });

  it("未消込額がある時は出さない", () => {
    renderDetail({ ...DETAIL, status: "ISSUED" });
    expect(screen.queryByRole("button", { name: "0円で消込を完了する" })).not.toBeInTheDocument();
  });
});

describe("BillingDetailModal: REQ-017 請求の承認", () => {
  function renderApproval(detail: BillingDetail, approvalEnabled: boolean, onSubmitForApproval = vi.fn()) {
    const onGeneratePDF = vi.fn();
    render(
      <BillingDetailModal
        detail={detail}
        onClose={vi.fn()}
        onGeneratePDF={onGeneratePDF}
        approvalEnabled={approvalEnabled}
        onSubmitForApproval={onSubmitForApproval}
        onRecordPaymentReceipt={vi.fn(async () => true)}
        showMailModal={false}
        setShowMailModal={vi.fn()}
        recipientEmail=""
        setRecipientEmail={vi.fn()}
        partnerContacts={[]}
        selectedContactId=""
        onContactSelect={vi.fn()}
        onSendEmail={vi.fn()}
        isMailSending={false}
      />,
    );
    return { onGeneratePDF, onSubmitForApproval };
  }

  it("承認が ON の下書きは、PDF の発行・送信ができず、承認申請のボタンで申請する", () => {
    const { onSubmitForApproval } = renderApproval(DETAIL, true);
    expect(screen.getByRole("button", { name: /請求書PDFを発行する/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /請求書を送信/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /承認を申請する/ }));
    expect(onSubmitForApproval).toHaveBeenCalledWith("BL-1");
  });

  it("承認申請中は、申請のボタンを出さず、承認待ちであることを出す", () => {
    renderApproval({ ...DETAIL, status: "PENDING_APPROVAL" }, true);
    expect(screen.queryByRole("button", { name: /承認を申請する/ })).not.toBeInTheDocument();
    expect(screen.getByText(/承認申請中です/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /請求書PDFを発行する/ })).toBeDisabled();
  });

  it("承認済みなら PDF を発行できる(入金は発行の後)", () => {
    const { onGeneratePDF } = renderApproval({ ...DETAIL, status: "APPROVED" }, true);
    fireEvent.click(screen.getByRole("button", { name: /請求書PDFを発行する/ }));
    expect(onGeneratePDF).toHaveBeenCalledWith("BL-1");
    expect(screen.getByRole("button", { name: "入金を記録する" })).toBeDisabled();
  });

  it("承認が OFF の時は、今までどおり下書きから PDF を発行でき、申請のボタンは出さない", () => {
    renderApproval(DETAIL, false);
    expect(screen.getByRole("button", { name: /請求書PDFを発行する/ })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /承認を申請する/ })).not.toBeInTheDocument();
  });
});

describe("BillingDetailModal: REQ-018 入金の承認", () => {
  it("承認待ちの入金は行に「承認待ち」を出し、合計を消込額とは別に出す。差戻しも行に出す", () => {
    render(
      <BillingDetailModal
        detail={{
          ...DETAIL,
          status: "ISSUED",
          paymentReceipts: [
            { id: "R-1", billingHeaderId: "BL-1", receivedDate: "2026-11-15", amount: 3000, method: "BANK_TRANSFER", reconciledById: "E", reconciledAt: "2026-11-15", approvalStatus: "PENDING" },
            { id: "R-2", billingHeaderId: "BL-1", receivedDate: "2026-11-15", amount: 1000, method: "CASH", reconciledById: "E", reconciledAt: "2026-11-15", approvalStatus: "REMANDED" },
          ],
        }}
        onClose={vi.fn()}
        onGeneratePDF={vi.fn()}
        onRecordPaymentReceipt={vi.fn(async () => true)}
        showMailModal={false}
        setShowMailModal={vi.fn()}
        recipientEmail=""
        setRecipientEmail={vi.fn()}
        partnerContacts={[]}
        selectedContactId=""
        onContactSelect={vi.fn()}
        onSendEmail={vi.fn()}
        isMailSending={false}
      />,
    );
    expect(screen.getByText("承認待ち ¥3,000")).toBeInTheDocument();
    expect(screen.getByText("🟡 承認待ち")).toBeInTheDocument();
    expect(screen.getByText("差戻し(消込に入れない)")).toBeInTheDocument();
  });
});

// BUG-120(BUG-114 の調べで見つけたもの): 発行・送信の結果を詳細画面の中に出す。送信のエラーは送信モーダルの中にも出す
describe("BillingDetailModal: 結果の表示(BUG-120)", () => {
  const props = {
    detail: DETAIL,
    onClose: vi.fn(),
    onGeneratePDF: vi.fn(),
    onRecordPaymentReceipt: vi.fn(async () => true),
    setShowMailModal: vi.fn(),
    recipientEmail: "",
    setRecipientEmail: vi.fn(),
    partnerContacts: [],
    selectedContactId: "",
    onContactSelect: vi.fn(),
    onSendEmail: vi.fn(),
    isMailSending: false,
  };

  it("成功のメッセージを詳細画面の中に出す", () => {
    render(<BillingDetailModal {...props} showMailModal={false} message="📧 メールの送信を予約しました" />);
    expect(screen.getByText("📧 メールの送信を予約しました")).toBeInTheDocument();
  });

  it("送信のエラーを、送信モーダルの中にも出す", () => {
    render(<BillingDetailModal {...props} showMailModal error="メール送信に失敗しました" />);
    expect(screen.getAllByText(/メール送信に失敗しました/).length).toBeGreaterThanOrEqual(2);
  });
});

// TSK-020: 入金消込の記録の欄は請求の登録の権限、請求書の送信は更新の権限がある時だけ使える(サーバーも 403 で止める)
describe("BillingDetailModal: 画面の権限", () => {
  it("登録・更新の権限が無い時は、入金消込を記録する欄を出さず、送信も押せない", () => {
    render(
      <BillingDetailModal
        detail={{ ...DETAIL, status: "ISSUED" }}
        onClose={vi.fn()}
        onGeneratePDF={vi.fn()}
        onRecordPaymentReceipt={vi.fn(async () => true)}
        showMailModal={false}
        setShowMailModal={vi.fn()}
        recipientEmail=""
        setRecipientEmail={vi.fn()}
        partnerContacts={[]}
        selectedContactId=""
        onContactSelect={vi.fn()}
        onSendEmail={vi.fn()}
        isMailSending={false}
        canRecordReceipt={false}
        canSendMail={false}
      />,
    );
    expect(screen.queryByText(/入金消込を記録する/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /請求書を再送付/ })).toBeDisabled();
  });
});

// REQ-030 手順2: 入金消込の取消。削除の権限がある時だけ出す。単体入金から作った入金は、単体入金の一覧で紐づけを解除する
describe("BillingDetailModal: 入金消込の取消", () => {
  const receipt = (overrides: Record<string, unknown>) => ({
    id: "PR-1", billingHeaderId: "BL-1", receivedDate: "2026-09-10T00:00:00.000Z", amount: 3000, method: "BANK_TRANSFER" as const,
    reconciledById: "EMP001", reconciledAt: "2026-09-10T00:00:00.000Z", approvalStatus: "APPROVED" as const, ...overrides,
  });
  function renderWith(paymentReceipts: ReturnType<typeof receipt>[], onCancel?: (b: string, r: string) => Promise<boolean>) {
    render(
      <BillingDetailModal
        detail={{ ...DETAIL, status: "ISSUED", paymentReceipts }}
        onClose={vi.fn()}
        onGeneratePDF={vi.fn()}
        onRecordPaymentReceipt={vi.fn(async () => true)}
        showMailModal={false}
        setShowMailModal={vi.fn()}
        recipientEmail=""
        setRecipientEmail={vi.fn()}
        partnerContacts={[]}
        selectedContactId=""
        onContactSelect={vi.fn()}
        onSendEmail={vi.fn()}
        isMailSending={false}
        onCancelPaymentReceipt={onCancel}
      />,
    );
  }

  it("承認済みの入金に取消を出し、押すと請求と入金の番号で取り消す", () => {
    const onCancel = vi.fn(async () => true);
    renderWith([receipt({})], onCancel);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onCancel).toHaveBeenCalledWith("BL-1", "PR-1");
  });

  it("承認待ち・取消申請中の入金には取消を出さず、取消申請中と表示する", () => {
    renderWith([receipt({ id: "PR-1", approvalStatus: "PENDING" }), receipt({ id: "PR-2", approvalStatus: "PENDING_DELETION" })], vi.fn());
    expect(screen.queryByRole("button", { name: "取消" })).not.toBeInTheDocument();
    expect(screen.getByText("🟠 取消申請中")).toBeInTheDocument();
  });

  it("単体入金から作った入金は取消を出さず、単体入金の番号を出す", () => {
    renderWith([receipt({ cashReceiptId: "CR-1" })], vi.fn());
    expect(screen.queryByRole("button", { name: "取消" })).not.toBeInTheDocument();
    expect(screen.getByText("単体入金[CR-1]")).toBeInTheDocument();
  });

  it("削除の権限が無い(取消の処理を渡さない)時は、取消を出さない", () => {
    renderWith([receipt({})]);
    expect(screen.queryByRole("button", { name: "取消" })).not.toBeInTheDocument();
  });
});

// REQ-030 手順4a: 入金の不足を差額として消込に含める・合計がマイナスの請求の返金
describe("BillingDetailModal: 入金の差額・返金", () => {
  function renderWith(
    detail: Partial<typeof DETAIL> & Record<string, unknown>,
    props: Partial<Parameters<typeof BillingDetailModal>[0]> = {},
  ) {
    const onRecordPaymentReceipt = vi.fn(async () => true);
    render(
      <BillingDetailModal
        detail={{ ...DETAIL, status: "ISSUED", ...detail } as never}
        onClose={vi.fn()}
        onGeneratePDF={vi.fn()}
        onRecordPaymentReceipt={onRecordPaymentReceipt}
        showMailModal={false}
        setShowMailModal={vi.fn()}
        recipientEmail=""
        setRecipientEmail={vi.fn()}
        partnerContacts={[]}
        selectedContactId=""
        onContactSelect={vi.fn()}
        onSendEmail={vi.fn()}
        isMailSending={false}
        {...props}
      />,
    );
    return onRecordPaymentReceipt;
  }

  it("未消込額より少ない入金は、差額を理由つきで消込に含めて記録できる", async () => {
    const onRecord = renderWith({});
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "10340" } });
    fireEvent.click(screen.getByLabelText(/不足の ¥660 を差額として消込に含め/));
    fireEvent.change(screen.getByLabelText("差額の理由"), { target: { value: "DISCOUNT" } });
    fireEvent.click(screen.getByRole("button", { name: "入金を記録する" }));
    await flush();
    expect(onRecord).toHaveBeenCalledWith(
      "BL-1",
      expect.objectContaining({ amount: 10340, adjustment: { reason: "DISCOUNT", amount: 660 } }),
    );
  });

  it("差額を含めない時は、差額を送らない(一部消込のまま)", async () => {
    const onRecord = renderWith({});
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: "入金を記録する" }));
    await flush();
    expect(onRecord).toHaveBeenCalledWith("BL-1", expect.not.objectContaining({ adjustment: expect.anything() }));
  });

  it("差額を含めた入金は、履歴に差額と理由を出す", () => {
    renderWith({
      paymentReceipts: [
        {
          id: "PR-1", billingHeaderId: "BL-1", receivedDate: "2026-09-10T00:00:00.000Z", amount: 10340, method: "BANK_TRANSFER",
          reconciledById: "EMP001", reconciledAt: "2026-09-10T00:00:00.000Z", approvalStatus: "APPROVED", adjustmentAmount: 660, adjustmentReason: "FEE",
        },
      ],
    });
    expect(screen.getByText(/差額 ¥660/)).toBeInTheDocument();
    expect(screen.getByText(/振込手数料/)).toBeInTheDocument();
  });

  it("合計がマイナスの請求は、0円で完了にせず、返金できる残りを出して返金を登録できる", () => {
    renderWith(
      { totalAmount: -1000, reconciledAmount: 0, refunds: [] },
      { onRegisterRefund: vi.fn(async () => true) },
    );
    expect(screen.queryByRole("button", { name: /0円で消込を完了する/ })).not.toBeInTheDocument();
    expect(screen.getByText("¥1,000")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "返金を登録" }));
    expect(screen.getByLabelText("返金額")).toHaveValue(1000);
  });
});

// REQ-030 手順6: 前受請求(ADVANCE)は、合計がプラスでも受け取った前受金を返金できる
describe("BillingDetailModal: REQ-030 手順6 前受請求の返金", () => {
  it("前受請求は、合計がプラスでも返金の欄を出し、差額と承認待ちの返金を除いた返金できる残りを出して返金を登録できる", () => {
    const onRegisterRefund = vi.fn(async () => true);
    render(
      <BillingDetailModal
        detail={{
          ...DETAIL,
          status: "ISSUED",
          billingType: "ADVANCE",
          totalAmount: 10000,
          reconciledAmount: 10000,
          paymentReceipts: [
            { id: "R-1", billingHeaderId: "BL-1", receivedDate: "2026-11-15", amount: 9000, method: "BANK_TRANSFER", reconciledById: "E", reconciledAt: "2026-11-15", approvalStatus: "APPROVED", adjustmentAmount: 1000, adjustmentReason: "FEE" },
          ],
          refunds: [
            refundFixture({ id: "RF-1", direction: "TO_CUSTOMER", refundDate: "2026-11-20T00:00:00.000Z", amount: 2000, method: "BANK_TRANSFER", sourceType: "BILLING", sourceId: "BL-1", approvalStatus: "PENDING" }),
          ],
        }}
        onClose={vi.fn()}
        onGeneratePDF={vi.fn()}
        onRecordPaymentReceipt={vi.fn(async () => true)}
        showMailModal={false}
        setShowMailModal={vi.fn()}
        recipientEmail=""
        setRecipientEmail={vi.fn()}
        partnerContacts={[]}
        selectedContactId=""
        onContactSelect={vi.fn()}
        onSendEmail={vi.fn()}
        isMailSending={false}
        onRegisterRefund={onRegisterRefund}
      />,
    );
    expect(screen.getByText("💴 前受金の返金(前受請求)")).toBeInTheDocument();
    // 受取 10,000 - 差額 1,000 - 承認待ちの返金 2,000 = 7,000
    expect(screen.getByText("¥7,000")).toBeInTheDocument();
    expect(screen.getByText(/返金すると受注は前受済でなくなります/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "返金を登録" }));
    expect(screen.getByLabelText("返金額")).toHaveValue(7000);
  });

  it("合計がプラスの通常の請求には、返金の欄を出さない", () => {
    render(
      <BillingDetailModal
        detail={{ ...DETAIL, status: "ISSUED", totalAmount: 10000, reconciledAmount: 10000 }}
        onClose={vi.fn()}
        onGeneratePDF={vi.fn()}
        onRecordPaymentReceipt={vi.fn(async () => true)}
        showMailModal={false}
        setShowMailModal={vi.fn()}
        recipientEmail=""
        setRecipientEmail={vi.fn()}
        partnerContacts={[]}
        selectedContactId=""
        onContactSelect={vi.fn()}
        onSendEmail={vi.fn()}
        isMailSending={false}
        onRegisterRefund={vi.fn(async () => true)}
      />,
    );
    expect(screen.queryByText(/返金/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "返金を登録" })).not.toBeInTheDocument();
  });
});

describe("BillingDetailModal: 入金を記録した前受請求の削除できない案内", () => {
  const NOTICE = /入金を記録した前受請求は削除できません/;
  const DELETE_BUTTON = /この請求を削除する/;
  const RECEIPT_ADVANCE = {
    ...DETAIL,
    billingType: "ADVANCE" as const,
    status: "ISSUED" as const,
    reconciledAmount: 1000,
  };

  function renderWithDeleteProp(detail: BillingDetail, withDelete: boolean) {
    render(
      <BillingDetailModal
        detail={detail}
        onClose={vi.fn()}
        onGeneratePDF={vi.fn()}
        onRecordPaymentReceipt={vi.fn(async () => true)}
        showMailModal={false}
        setShowMailModal={vi.fn()}
        recipientEmail=""
        setRecipientEmail={vi.fn()}
        partnerContacts={[]}
        selectedContactId=""
        onContactSelect={vi.fn()}
        onSendEmail={vi.fn()}
        isMailSending={false}
        onDeleteBilling={withDelete ? vi.fn(async () => true) : undefined}
      />,
    );
  }

  it("入金を記録した前受請求(消込額が0より大きい)では、削除できない案内を出す", () => {
    renderWithDeleteProp(RECEIPT_ADVANCE, true);

    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: DELETE_BUTTON })).not.toBeInTheDocument();
  });

  it("通常の請求(前受請求でない)では、削除できない案内を出さない", () => {
    renderWithDeleteProp({ ...RECEIPT_ADVANCE, billingType: "NORMAL" as const }, true);

    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it("削除の関数が渡されていなければ、削除できない案内を出さない", () => {
    renderWithDeleteProp(RECEIPT_ADVANCE, false);

    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });
});
