import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseRecognitionForm } from "./PurchaseRecognitionForm";

// TSK-019: PurchaseRecognitionForm のテスト(仕入フォームの権限・ロックによる入力欄の無効化(fieldset)と、通常仕入だけの受入紐づけ欄、発注の選択モーダルの出し分けを確かめる)
// 各入力部品の中身は別のテストで確かめるので、ここでは子の部品を置き換えて、渡し方だけを見る。

const hook = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const seen = vi.hoisted(() => ({ statusActions: [] as Array<Record<string, unknown>> }));

vi.mock("../_hooks/usePurchaseRecognitionForm", () => ({
  usePurchaseRecognitionForm: () => hook.value,
}));

vi.mock("../../../_shared/ui/DocumentCompletionControl", () => ({
  DocumentCompletionControl: () => null,
}));
vi.mock("./PurchaseRecognitionCompanyAndTermsFields", () => ({
  PurchaseRecognitionCompanyAndTermsFields: () => <div data-testid="company-terms" />,
}));
vi.mock("./PurchaseRecognitionBasicFields", () => ({
  PurchaseRecognitionBasicFields: () => <div data-testid="basic-fields" />,
}));
vi.mock("./PurchaseRecognitionItemsTable", () => ({
  PurchaseRecognitionItemsTable: () => <div data-testid="items-table" />,
}));
vi.mock("./PurchaseRecognitionReceiptLinkSection", () => ({
  PurchaseRecognitionReceiptLinkSection: () => <div data-testid="receipt-link" />,
}));
vi.mock("./PurchaseRecognitionAttachmentsSection", () => ({
  PurchaseRecognitionAttachmentsSection: () => <div data-testid="attachments" />,
}));
vi.mock("./PurchaseRecognitionStatusAndActions", () => ({
  PurchaseRecognitionStatusAndActions: (props: Record<string, unknown>) => {
    seen.statusActions.push(props);
    return <div data-testid="status-actions" />;
  },
}));
vi.mock("./OrderPickerModal", () => ({
  OrderPickerModal: () => <div data-testid="order-picker" />,
}));

function baseHook(overrides: Record<string, unknown> = {}) {
  return {
    recognitionTitle: "",
    setRecognitionTitle: vi.fn(),
    partnerId: "",
    orderId: "",
    setOrderId: vi.fn(),
    recognitionDate: "2026-11-01",
    setRecognitionDate: vi.fn(),
    status: "DRAFT",
    setStatus: vi.fn(),
    documentType: "PURCHASE",
    setDocumentType: vi.fn(),
    originalRecognitionId: "",
    setOriginalRecognitionId: vi.fn(),
    purchasePersonEmployeeNumber: "",
    purchasePersonDepartment: "",
    setPurchasePersonDepartment: vi.fn(),
    inputPersonEmployeeNumber: "",
    setInputPersonEmployeeNumber: vi.fn(),
    memo: "",
    setMemo: vi.fn(),
    projectId: "",
    setProjectId: vi.fn(),
    receiptIds: [],
    setReceiptIds: vi.fn(),
    companyName: "",
    setCompanyName: vi.fn(),
    companyAddress: "",
    setCompanyAddress: vi.fn(),
    companyTel: "",
    setCompanyTel: vi.fn(),
    companyFax: "",
    setCompanyFax: vi.fn(),
    paymentTerms: "",
    setPaymentTerms: vi.fn(),
    items: [],
    attachments: [],
    showOrderPicker: false,
    setShowOrderPicker: vi.fn(),
    openOrderPicker: vi.fn(),
    applyOrderSelection: vi.fn(),
    handlePartnerChange: vi.fn(),
    handlePurchasePersonChange: vi.fn(),
    handleItemChange: vi.fn(),
    handleItemTypeChange: vi.fn(),
    handleAddItemRow: vi.fn(),
    handleRemoveItemRow: vi.fn(),
    handleMoveItemUp: vi.fn(),
    handleMoveItemDown: vi.fn(),
    handleAddAttachmentRow: vi.fn(),
    handleRemoveAttachmentRow: vi.fn(),
    handleFileSelection: vi.fn(),
    handleAttachmentFileNameChange: vi.fn(),
    handleAttachmentExternalUrlChange: vi.fn(),
    calcSubTotal: () => 0,
    calcGrossSubTotal: () => 0,
    calcDiscountTotal: () => 0,
    calcTax: () => 0,
    calcTaxBreakdown: () => ({ rate10: { excl: 0, tax: 0 }, rate8: { excl: 0, tax: 0 }, rate0: { excl: 0, tax: 0 } }),
    calcTotal: () => 0,
    handleFormSubmit: vi.fn((e: React.FormEvent) => e.preventDefault()),
    buildCurrentPayload: vi.fn(() => ({})),
    originalCandidates: [],
    ...overrides,
  };
}

function renderForm(props: Partial<React.ComponentProps<typeof PurchaseRecognitionForm>> = {}, hookOverrides = {}) {
  hook.value = baseHook(hookOverrides);
  seen.statusActions.length = 0;
  return render(
    <PurchaseRecognitionForm
      editingId={null}
      recognitionId=""
      partners={[]}
      products={[]}
      userMaster={[]}
      onBackToList={vi.fn()}
      onSubmit={vi.fn()}
      isSubmitting={false}
      isPurchaseRecognitionWfEnabled={false}
      onSubmitForApproval={vi.fn()}
      onSubmitApprovedEdit={vi.fn()}
      onGeneratePDF={vi.fn()}
      {...props}
    />,
  );
}

const fieldsetOf = (container: HTMLElement) => container.querySelector("fieldset") as HTMLFieldSetElement;

beforeEach(() => {
  seen.statusActions.length = 0;
});

describe("PurchaseRecognitionForm: 権限による入力欄の無効化", () => {
  it("新規で登録の権限があれば、入力欄は有効で、一覧へ戻る表示は読み取り専用ではない", () => {
    const { container } = renderForm({ canCreate: true });
    expect(fieldsetOf(container)).toBeEnabled();
    expect(seen.statusActions.at(-1)).toMatchObject({ isReadOnly: false });
  });

  it("新規で登録の権限が無ければ、入力欄を無効にし、読み取り専用として部品へ伝える", () => {
    const { container } = renderForm({ canCreate: false });
    expect(fieldsetOf(container)).toBeDisabled();
    expect(seen.statusActions.at(-1)).toMatchObject({ isReadOnly: true });
  });

  it("編集中は、更新の権限が無いと入力欄を無効にする(登録の権限は見ない)", () => {
    const { container } = renderForm({ editingId: "SR-1", recognitionId: "SR-1", canCreate: true, canUpdate: false });
    expect(fieldsetOf(container)).toBeDisabled();
    expect(seen.statusActions.at(-1)).toMatchObject({ isReadOnly: true, editingId: "SR-1" });
  });

  it("承認機能が有効で承認の申請中・削除の申請中なら、権限があっても入力欄を無効にする", () => {
    const { container, unmount } = renderForm(
      { editingId: "SR-1", recognitionId: "SR-1", canUpdate: true, isPurchaseRecognitionWfEnabled: true },
      { status: "PENDING_APPROVAL" },
    );
    expect(fieldsetOf(container)).toBeDisabled();
    unmount();

    const again = renderForm(
      { editingId: "SR-1", recognitionId: "SR-1", canUpdate: true, isPurchaseRecognitionWfEnabled: true },
      { status: "PENDING_DELETION" },
    );
    expect(fieldsetOf(again.container)).toBeDisabled();
  });

  it("承認機能が無効なら、申請中の状態でもロックしない", () => {
    const { container } = renderForm(
      { editingId: "SR-1", recognitionId: "SR-1", canUpdate: true, isPurchaseRecognitionWfEnabled: false },
      { status: "PENDING_APPROVAL" },
    );
    expect(fieldsetOf(container)).toBeEnabled();
  });
});

describe("PurchaseRecognitionForm: 部品の出し分け", () => {
  it("通常仕入の時だけ、受入(検収)の紐づけ欄を出す", () => {
    const { unmount } = renderForm({}, { documentType: "PURCHASE" });
    expect(screen.getByTestId("receipt-link")).toBeInTheDocument();
    unmount();

    renderForm({}, { documentType: "RETURN" });
    expect(screen.queryByTestId("receipt-link")).not.toBeInTheDocument();
  });

  it("発注の選択を開いている時だけ、発注の選択モーダルを出す", () => {
    const { unmount } = renderForm({}, { showOrderPicker: false });
    expect(screen.queryByTestId("order-picker")).not.toBeInTheDocument();
    unmount();

    renderForm({}, { showOrderPicker: true });
    expect(screen.getByTestId("order-picker")).toBeInTheDocument();
  });

  it("保存の操作は、フォームの送信として受け取った処理を呼ぶ", () => {
    const handleFormSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const { container } = renderForm({}, { handleFormSubmit });
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    expect(handleFormSubmit).toHaveBeenCalledTimes(1);
  });
});
