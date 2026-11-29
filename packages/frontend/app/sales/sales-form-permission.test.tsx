import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QuoteStatusAndActions } from "./quotes/_components/QuoteStatusAndActions";
import { QuoteFormHeader } from "./quotes/_components/QuoteFormHeader";
import { OrderStatusAndActions } from "./orders/_components/OrderStatusAndActions";
import { OrderFormHeader } from "./orders/_components/OrderFormHeader";
import { SalesInvoiceStatusAndActions } from "./invoices/_components/SalesInvoiceStatusAndActions";
import { SalesInvoiceFormHeader } from "./invoices/_components/SalesInvoiceFormHeader";

// TSK-020: 販売の伝票のフォームは、権限が無い時は参照だけの表示にする
// (保存・承認の申請・変更の申請・改定登録・再引当・メール送信を出さない/押せない。PDF の発行は参照のため押せる)

const common = {
  memo: "",
  setMemo: vi.fn(),
  setStatus: vi.fn(),
  isSubmitting: false,
  onSubmitForApproval: vi.fn(),
  onSubmitApprovedEdit: vi.fn(),
};

describe("TSK-020: 見積のフォーム", () => {
  it("更新の権限が無い時は、保存・承認の申請・改定登録を出さず、参照だけと表示する", () => {
    render(
      <QuoteStatusAndActions
        {...common}
        status="DRAFT"
        isQuoteWfEnabled
        editingId="Q-1"
        isReadOnly
        onSubmitRevisionUp={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /承認を申請する/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /改定登録/ })).not.toBeInTheDocument();
    expect(screen.getByText("見積を変更する権限が無いため、参照だけの表示です。")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("審査時の注意点など")).toBeDisabled();
  });

  it("承認機能が無効でも、更新の権限が無い時はステータスを選べない", () => {
    render(
      <QuoteStatusAndActions
        {...common}
        status="DRAFT"
        isQuoteWfEnabled={false}
        editingId="Q-1"
        isReadOnly
        onSubmitRevisionUp={vi.fn()}
      />,
    );
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("更新の権限はあるが登録の権限が無い時は、保存はできるが改定登録は出さない", () => {
    render(
      <QuoteStatusAndActions
        {...common}
        status="DRAFT"
        isQuoteWfEnabled={false}
        editingId="Q-1"
        canRevisionUp={false}
        onSubmitRevisionUp={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "保存" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /改定登録/ })).not.toBeInTheDocument();
  });

  it("更新の権限が無い時は、メール送信を押せないが PDF は発行できる", () => {
    render(
      <QuoteFormHeader
        editingId="Q-1"
        quoteId="Q-1"
        status="APPROVED"
        isMailSending={false}
        siblingVersions={[]}
        onOpenEditForm={vi.fn()}
        onOpenMailModal={vi.fn()}
        onGeneratePDF={vi.fn()}
        canSendMail={false}
      />,
    );
    expect(screen.getByRole("button", { name: /メール送信/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /PDF見積書を発行/ })).toBeEnabled();
  });
});

describe("TSK-020: 受注のフォーム", () => {
  it("更新の権限が無い時は、保存・変更の申請・再引当を出さない/押せない", () => {
    render(
      <OrderStatusAndActions
        {...common}
        status="APPROVED"
        isSalesOrderWfEnabled
        editingId="SO-1"
        isReadOnly
        hasBackorder
        onRetryBackorder={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: /変更を申請する/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /再引当を試みる/ })).toBeDisabled();
    expect(screen.getByText("受注を変更する権限が無いため、参照だけの表示です。")).toBeInTheDocument();
  });

  it("新規で登録の権限が無い時は、登録のボタンを出さない", () => {
    render(
      <OrderStatusAndActions {...common} status="DRAFT" isSalesOrderWfEnabled={false} editingId={null} isReadOnly />,
    );
    expect(screen.queryByRole("button", { name: "登録" })).not.toBeInTheDocument();
    expect(screen.getByText("受注を登録する権限がありません。")).toBeInTheDocument();
  });

  it("更新の権限が無い時は、メール送信を押せないが PDF は発行できる", () => {
    render(
      <OrderFormHeader
        editingId="SO-1"
        orderId="SO-1"
        status="APPROVED"
        isMailSending={false}
        onOpenMailModal={vi.fn()}
        onGeneratePDF={vi.fn()}
        canSendMail={false}
      />,
    );
    expect(screen.getByRole("button", { name: /メール送信/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /PDFを発行/ })).toBeEnabled();
  });
});

describe("TSK-020: 売上のフォーム", () => {
  it("更新の権限が無い時は、保存・承認の申請を出さない", () => {
    render(
      <SalesInvoiceStatusAndActions {...common} status="DRAFT" isSalesInvoiceWfEnabled editingId="SI-1" isReadOnly />,
    );
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /承認を申請する/ })).not.toBeInTheDocument();
    expect(screen.getByText("売上を変更する権限が無いため、参照だけの表示です。")).toBeInTheDocument();
  });

  it("更新の権限が無い時は、メール送信を押せない", () => {
    render(
      <SalesInvoiceFormHeader
        editingId="SI-1"
        invoiceId="SI-1"
        status="APPROVED"
        onOpenMailModal={vi.fn()}
        onGeneratePDF={vi.fn()}
        canSendMail={false}
      />,
    );
    expect(screen.getByRole("button", { name: /送信/ })).toBeDisabled();
  });

  it("権限がある時は、今までどおり保存できる", () => {
    render(<SalesInvoiceStatusAndActions {...common} status="DRAFT" isSalesInvoiceWfEnabled={false} editingId="SI-1" />);
    expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
  });
});
