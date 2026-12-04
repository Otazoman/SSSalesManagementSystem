import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { PaymentDetailModal } from "./PaymentDetailModal";
import { PaymentDetail } from "../_types";
import { refundFixture } from "../../../_shared/_test-support/refund-api-fixtures";
import { paymentHeaderFixture } from "../../_test-support/payment-api-fixtures";

// BUG-045: 確認(useConfirm)は結果を Promise で返すため、クリックの後に確認の結果を待つ
const flush = () => act(async () => {});

const DETAIL: PaymentDetail = {
  ...paymentHeaderFixture({
    id: "PAY-1",
    partnerId: "P-1",
    title: "テスト支払",
    paymentDate: "2026-09-01T00:00:00.000Z",
    mode: "PER_TRANSACTION",
    status: "DRAFT",
    totalAmount: 11000,
    taxAmount: 1000,
  }),
  items: [],
  disbursements: [],
};

function renderModal(onClose = vi.fn()) {
  render(
    <PaymentDetailModal
      detail={DETAIL}
      onClose={onClose}
      onRecordDisbursement={vi.fn(async () => true)}
    />,
  );
  return onClose;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PaymentDetailModal(編集キャンセル時の確認)", () => {
  it("支払消込欄を編集後に✕を押すと確認し、続けるを選ぶと閉じない", async () => {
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

describe("PaymentDetailModal: BUG-051 支払額を超える支払", () => {
  // REQ-030 手順4b: 支払消込の承認が有効な時だけ、未消込額を超える支払を記録できない(無効なら超えた分を仮払金(単体支払)にする)
  it("支払消込の承認が有効な時は、未消込額を超える金額では理由を表示し、支払を記録できない", () => {
    render(
      <PaymentDetailModal
        detail={{ ...DETAIL, reconciledAmount: 1000 }}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
        disbursementApprovalEnabled
      />,
    );

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "10001" } });

    expect(screen.getByText(/未消込額\(¥10,000\)を超える金額は記録できません/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "支払を記録する" })).toBeDisabled();
  });

  it("REQ-030 手順4b: 支払消込の承認が無効な時は、未消込額を超えた分を仮払金(単体支払)にすると表示し、記録できる", () => {
    render(
      <PaymentDetailModal
        detail={{ ...DETAIL, reconciledAmount: 1000 }}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
      />,
    );

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "10001" } });

    expect(screen.getByText(/超えた分は、仮払金\(単体支払\)として登録します/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "支払を記録する" })).toBeEnabled();
  });

  it("未消込額ちょうどなら記録できる", () => {
    render(
      <PaymentDetailModal
        detail={{ ...DETAIL, reconciledAmount: 1000 }}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
      />,
    );

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "10000" } });

    expect(screen.getByRole("button", { name: "支払を記録する" })).toBeEnabled();
  });
});

describe("PaymentDetailModal: BUG-087 記録した後の✕", () => {
  function renderWith(saved: boolean) {
    const onClose = vi.fn();
    render(
      <PaymentDetailModal detail={DETAIL} onClose={onClose} onRecordDisbursement={vi.fn(async () => saved)} />,
    );
    return onClose;
  }

  it("支払の記録に成功した後は、✕で確認を出さずに閉じる", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    const onClose = renderWith(true);

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: "支払を記録する" }));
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
    fireEvent.click(screen.getByRole("button", { name: "支払を記録する" }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "ダイアログを閉じる" }));
    await flush();

    expect(confirmSpy).toHaveBeenCalledWith("保存していない編集を破棄しますか？");
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("PaymentDetailModal: BUG-094 0円の支払", () => {
  it("支払額が0円で未完了なら「0円で消込を完了する」を出し、0円で記録する", async () => {
    const onRecordDisbursement = vi.fn(async () => true);
    render(
      <PaymentDetailModal
        detail={{ ...DETAIL, totalAmount: 0, taxAmount: 0 }}
        onClose={vi.fn()}
        onRecordDisbursement={onRecordDisbursement}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "0円で消込を完了する" }));
    await flush();
    expect(onRecordDisbursement).toHaveBeenCalledWith("PAY-1", expect.objectContaining({ amount: 0 }));
  });

  it("未消込額がある時・消込済みの時は出さない", () => {
    const { unmount } = render(
      <PaymentDetailModal detail={DETAIL} onClose={vi.fn()} onRecordDisbursement={vi.fn(async () => true)} />,
    );
    expect(screen.queryByRole("button", { name: "0円で消込を完了する" })).not.toBeInTheDocument();
    unmount();
    render(
      <PaymentDetailModal
        detail={{ ...DETAIL, totalAmount: 0, taxAmount: 0, reconciliationStatus: "RECONCILED" }}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
      />,
    );
    expect(screen.queryByRole("button", { name: "0円で消込を完了する" })).not.toBeInTheDocument();
  });
});

describe("PaymentDetailModal: REQ-018 支払の消込の承認", () => {
  it("承認待ちの支払は「承認待ち ¥…」で出し、記録できる金額から引く", () => {
    render(
      <PaymentDetailModal
        detail={{
          ...DETAIL,
          disbursements: [
            { id: "D-1", paymentHeaderId: "PAY-1", paidDate: "2026-11-15", amount: 6000, method: "BANK_TRANSFER", reconciledById: "E", reconciledAt: "2026-11-15", memo: null, cashDisbursementId: null, adjustmentAmount: 0, adjustmentReason: null, approvalStatus: "PENDING" },
          ],
        }}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
        disbursementApprovalEnabled
      />,
    );
    expect(screen.getByText("承認待ち ¥6,000")).toBeInTheDocument();
    expect(screen.getByText("🟡 承認待ち")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "6000" } });
    expect(screen.getByText(/承認待ちを除く/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "支払を記録する" })).toBeDisabled();
  });
});

// REQ-026: 支払の承認が ON の時は、承認済みになるまで支払を記録できず、下書きなら承認申請のボタンを出す
describe("PaymentDetailModal(支払の承認)", () => {
  it("承認が ON で下書きの時は、申請のボタンを出し、支払の記録はできない", () => {
    const onSubmit = vi.fn();
    render(
      <PaymentDetailModal
        detail={DETAIL}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
        approvalEnabled
        onSubmitForApproval={onSubmit}
      />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "1000" } });
    expect(screen.getByRole("button", { name: "支払を記録する" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /承認を申請する/ }));
    expect(onSubmit).toHaveBeenCalledWith("PAY-1");
  });

  it("承認済みなら、申請の案内を出さずに支払を記録できる", () => {
    render(
      <PaymentDetailModal
        detail={{ ...DETAIL, status: "APPROVED" }}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
        approvalEnabled
        onSubmitForApproval={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "1000" } });
    expect(screen.getByRole("button", { name: "支払を記録する" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /承認を申請する/ })).not.toBeInTheDocument();
  });
});

// TSK-020: 支払消込の記録の欄は、支払の登録の権限がある時だけ出す(サーバーも 403 で止める)
describe("PaymentDetailModal: 画面の権限", () => {
  it("登録の権限が無い時は、支払消込を記録する欄を出さない", () => {
    render(
      <PaymentDetailModal
        detail={DETAIL}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
        canRecordDisbursement={false}
      />,
    );
    expect(screen.queryByText(/支払消込を記録する/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "支払を記録する" })).not.toBeInTheDocument();
  });
});

// REQ-030 手順2: 支払消込の取消・支払の削除(削除の権限がある時だけ処理を渡す)
describe("PaymentDetailModal: 支払消込の取消・支払の削除", () => {
  const disbursement = {
    id: "PD-1", paymentHeaderId: "PAY-1", paidDate: "2026-09-10T00:00:00.000Z", amount: 1000, method: "BANK_TRANSFER" as const,
    reconciledById: "EMP001", reconciledAt: "2026-09-10T00:00:00.000Z", approvalStatus: "APPROVED" as const,
    memo: null, cashDisbursementId: null, adjustmentAmount: 0, adjustmentReason: null,
  };

  it("承認済みの支払消込に取消を出し、押すと支払と支払消込の番号で取り消す。支払消込がある支払は削除を出さない", () => {
    const onCancel = vi.fn(async () => true);
    render(
      <PaymentDetailModal
        detail={{ ...DETAIL, disbursements: [disbursement] }}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
        onCancelDisbursement={onCancel}
        onDeletePayment={vi.fn(async () => true)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onCancel).toHaveBeenCalledWith("PAY-1", "PD-1");
    expect(screen.queryByRole("button", { name: /この支払を削除する/ })).not.toBeInTheDocument();
  });

  it("下書きで支払消込が無い支払は削除でき、下書きでない支払は削除を出さない", () => {
    const onDelete = vi.fn(async () => true);
    const { unmount } = render(
      <PaymentDetailModal detail={DETAIL} onClose={vi.fn()} onRecordDisbursement={vi.fn(async () => true)} onDeletePayment={onDelete} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /この支払を削除する/ }));
    expect(onDelete).toHaveBeenCalledWith("PAY-1");
    unmount();

    render(
      <PaymentDetailModal
        detail={{ ...DETAIL, status: "APPROVED" }}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
        onDeletePayment={onDelete}
      />,
    );
    expect(screen.queryByRole("button", { name: /この支払を削除する/ })).not.toBeInTheDocument();
  });
});

// REQ-030 手順4b: 支払の不足を差額として消込に含める・合計がマイナスの支払の返金
describe("PaymentDetailModal: 支払の差額・返金", () => {
  it("未消込額より少ない支払は、差額を理由つきで消込に含めて記録できる", async () => {
    const onRecord = vi.fn(async () => true);
    render(<PaymentDetailModal detail={{ ...DETAIL, status: "APPROVED" }} onClose={vi.fn()} onRecordDisbursement={onRecord} />);
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "10340" } });
    fireEvent.click(screen.getByLabelText(/不足の ¥660 を差額として消込に含め/));
    fireEvent.change(screen.getByLabelText("差額の理由"), { target: { value: "FEE" } });
    fireEvent.click(screen.getByRole("button", { name: "支払を記録する" }));
    await flush();
    expect(onRecord).toHaveBeenCalledWith("PAY-1", expect.objectContaining({ amount: 10340, adjustment: { reason: "FEE", amount: 660 } }));
  });

  it("合計がマイナスの支払は、0円で完了にせず、返金を登録できる", () => {
    render(
      <PaymentDetailModal
        detail={{ ...DETAIL, totalAmount: -1000, reconciledAmount: 0, refunds: [] }}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
        onRegisterRefund={vi.fn(async () => true)}
      />,
    );
    expect(screen.queryByRole("button", { name: /0円で消込を完了する/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "返金を登録" }));
    expect(screen.getByLabelText("返金額")).toHaveValue(1000);
  });
});

// REQ-030 手順6: 前払の支払(ADVANCE)は、合計がプラスでも支払った前渡金を仕入先から返金してもらえる
describe("PaymentDetailModal: REQ-030 手順6 前払の支払の返金", () => {
  it("前払の支払は、合計がプラスでも返金の欄を出し、差額と承認待ちの返金を除いた返金できる残りを出して返金を登録できる", () => {
    const onRegisterRefund = vi.fn(async () => true);
    render(
      <PaymentDetailModal
        detail={{
          ...DETAIL,
          status: "APPROVED",
          paymentType: "ADVANCE",
          totalAmount: 10000,
          reconciledAmount: 10000,
          disbursements: [
            { id: "D-1", paymentHeaderId: "PAY-1", paidDate: "2026-11-15", amount: 9000, method: "BANK_TRANSFER", reconciledById: "E", reconciledAt: "2026-11-15", memo: null, cashDisbursementId: null, approvalStatus: "APPROVED", adjustmentAmount: 1000, adjustmentReason: "FEE" },
          ],
          refunds: [
            refundFixture({ id: "RF-1", direction: "FROM_SUPPLIER", refundDate: "2026-11-20T00:00:00.000Z", amount: 2000, method: "BANK_TRANSFER", sourceType: "PAYMENT", sourceId: "PAY-1", approvalStatus: "PENDING" }),
          ],
        }}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
        onRegisterRefund={onRegisterRefund}
      />,
    );
    expect(screen.getByText("💴 前渡金の返金(前払の支払)")).toBeInTheDocument();
    // 支払 10,000 - 差額 1,000 - 承認待ちの返金 2,000 = 7,000
    expect(screen.getByText("¥7,000")).toBeInTheDocument();
    expect(screen.getByText(/返金を登録すると発注は前払済みでなくなります/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "返金を登録" }));
    expect(screen.getByLabelText("返金額")).toHaveValue(7000);
  });

  it("合計がプラスの通常の支払には、返金の欄を出さない", () => {
    render(
      <PaymentDetailModal
        detail={{ ...DETAIL, status: "APPROVED", totalAmount: 10000, reconciledAmount: 10000 }}
        onClose={vi.fn()}
        onRecordDisbursement={vi.fn(async () => true)}
        onRegisterRefund={vi.fn(async () => true)}
      />,
    );
    expect(screen.queryByText(/返金/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "返金を登録" })).not.toBeInTheDocument();
  });
});
