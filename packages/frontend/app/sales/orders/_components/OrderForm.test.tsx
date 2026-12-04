import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { OrderForm } from "./OrderForm";

// TSK-019: OrderForm のテスト(権限が無い時と承認待ちの時は入力欄を止める・前受の受注の前受請求の作成の出し分けと作成)
// 入力の状態は useOrderForm が持つため、フックと子の部品は差し替え、この画面の判断だけを見る

const hook = vi.hoisted(() => ({ value: {} as Record<string, unknown>, canBilling: true }));

vi.mock("../_hooks/useOrderForm", () => ({
  useOrderForm: () => hook.value,
}));
vi.mock("../../../_shared/app/use-page-permission", () => ({
  useHasPermission: () => hook.canBilling,
}));
vi.mock("../../../_shared/ui/DocumentCompletionControl", () => ({ DocumentCompletionControl: () => null }));
vi.mock("./OrderFormHeader", () => ({ OrderFormHeader: () => null }));
vi.mock("./OrderCompanyAndTermsFields", () => ({ OrderCompanyAndTermsFields: () => null }));
vi.mock("./OrderBasicFields", () => ({ OrderBasicFields: () => null }));
vi.mock("./OrderItemsTable", () => ({ OrderItemsTable: () => null }));
vi.mock("./OrderAttachmentsSection", () => ({ OrderAttachmentsSection: () => null }));
vi.mock("./OrderStatusAndActions", () => ({ OrderStatusAndActions: () => null }));
vi.mock("./OrderShipmentProgress", () => ({ OrderShipmentProgress: () => null }));
vi.mock("./OrderMailModal", () => ({ OrderMailModal: () => null }));

function fakeHook(overrides: Record<string, unknown> = {}) {
  const noop = () => {};
  return {
    orderTitle: "",
    setOrderTitle: noop,
    partnerId: "P-1",
    sourceQuoteId: null,
    orderDate: "2026-09-01",
    setOrderDate: noop,
    status: "DRAFT",
    setStatus: noop,
    salesPersonEmployeeNumber: "",
    salesPersonDepartment: "",
    setSalesPersonDepartment: noop,
    inputPersonEmployeeNumber: "",
    setInputPersonEmployeeNumber: noop,
    memo: "",
    setMemo: noop,
    projectId: "",
    setProjectId: noop,
    companyName: "",
    setCompanyName: noop,
    companyZip: "",
    setCompanyZip: noop,
    companyAddress: "",
    setCompanyAddress: noop,
    companyTel: "",
    setCompanyTel: noop,
    companyFax: "",
    setCompanyFax: noop,
    deliveryDate: "",
    setDeliveryDate: noop,
    deliveryPlace: "",
    setDeliveryPlace: noop,
    deliveryDestinationId: "",
    setDeliveryDestinationId: noop,
    deliveryDestinations: [],
    paymentTerms: "",
    setPaymentTerms: noop,
    isPrepaid: false,
    prepaidAt: null,
    transactionType: "NORMAL",
    setTransactionType: noop,
    items: [],
    attachments: [],
    recipientEmail: "",
    setRecipientEmail: noop,
    showMailModal: false,
    setShowMailModal: noop,
    partnerContacts: [],
    selectedContactId: "",
    isEmailRestrictedToContacts: false,
    handleContactSelect: noop,
    handleSalesPersonChange: noop,
    handlePartnerChange: noop,
    handleItemChange: noop,
    handleItemTypeChange: noop,
    handleAddItemRow: noop,
    handleRemoveItemRow: noop,
    handleMoveItemUp: noop,
    handleMoveItemDown: noop,
    handleAddAttachmentRow: noop,
    handleRemoveAttachmentRow: noop,
    handleFileSelection: noop,
    handleAttachmentFileNameChange: noop,
    handleAttachmentExternalUrlChange: noop,
    calcSubTotal: () => 0,
    calcGrossSubTotal: () => 0,
    calcDiscountTotal: () => 0,
    calcTax: () => 0,
    calcTaxBreakdown: () => ({ rate10: { excl: 0, tax: 0 }, rate8: { excl: 0, tax: 0 }, rate0: { excl: 0, tax: 0 } }),
    calcTotal: () => 0,
    handleFormSubmit: (e: { preventDefault: () => void }) => e.preventDefault(),
    buildCurrentPayload: () => ({}),
    handleSingleMailSendAction: noop,
    ...overrides,
  };
}

function renderForm(props: Record<string, unknown> = {}, hookOverrides: Record<string, unknown> = {}) {
  hook.value = fakeHook(hookOverrides);
  return render(
    <OrderForm
      editingId={null}
      orderId=""
      partners={[]}
      products={[]}
      userMaster={[]}
      onBackToList={vi.fn()}
      onSubmit={vi.fn()}
      isSubmitting={false}
      isSalesOrderWfEnabled={false}
      onSubmitForApproval={vi.fn()}
      onRetryBackorder={vi.fn()}
      onSubmitApprovedEdit={vi.fn()}
      onGeneratePDF={vi.fn()}
      fetchSpecialPrice={vi.fn()}
      initialData={null}
      {...props}
    />,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  hook.canBilling = true;
});

describe("OrderForm: 権限による参照だけの表示", () => {
  it("編集中で更新の権限が無い時は、入力欄をまとめて止める", () => {
    const { container } = renderForm({ editingId: "SO-1", canUpdate: false });
    expect(container.querySelector("fieldset")).toBeDisabled();
  });

  it("新規で登録の権限が無い時は、入力欄をまとめて止める", () => {
    const { container } = renderForm({ canCreate: false });
    expect(container.querySelector("fieldset")).toBeDisabled();
  });

  it("権限があり、承認待ちでなければ、入力欄は押せる", () => {
    const { container } = renderForm({ editingId: "SO-1", canUpdate: true });
    expect(container.querySelector("fieldset")).not.toBeDisabled();
  });

  it("承認の機能が有効で承認待ちの受注は、権限があっても入力欄を止める", () => {
    const { container } = renderForm(
      { editingId: "SO-1", canUpdate: true, isSalesOrderWfEnabled: true },
      { status: "PENDING_APPROVAL" },
    );
    expect(container.querySelector("fieldset")).toBeDisabled();
  });
});

describe("OrderForm: 前受請求", () => {
  it("保存していない前受の受注では、保存すると作れる旨を出し、作成の口は出さない", () => {
    renderForm({}, { transactionType: "ADVANCE" });
    expect(screen.getByText("保存すると前受請求を作れます")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "前受請求を作成" })).not.toBeInTheDocument();
  });

  it("保存済みの前受の受注で登録の権限があれば、前受請求を作成できる", async () => {
    const fetchMock = vi.fn<(url?: unknown, init?: unknown) => Promise<Response>>(
      async () =>
        new Response(JSON.stringify({ id: "BL-9", message: "前受請求を作成しました" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderForm(
      { editingId: "SO-1", initialData: { id: "SO-1", transactionType: "ADVANCE", totalAmount: 5000 } },
      { transactionType: "ADVANCE" },
    );

    fireEvent.click(screen.getByRole("button", { name: "前受請求を作成" }));

    expect(
      await screen.findByText("前受請求を作成しました。請求管理で承認・発行し、入金を記録してください"),
    ).toBeInTheDocument();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/sales-orders/SO-1/advance-billing");
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("POST");
    // 作ったあとは、前受請求の番号をリンクで出す
    await waitFor(() => expect(screen.getByRole("link", { name: "BL-9" })).toBeInTheDocument());
  });

  it("請求の登録の権限が無い時は、前受請求の作成の口を出さない", () => {
    hook.canBilling = false;
    renderForm(
      { editingId: "SO-1", initialData: { id: "SO-1", transactionType: "ADVANCE", totalAmount: 5000 } },
      { transactionType: "ADVANCE" },
    );
    expect(screen.queryByRole("button", { name: "前受請求を作成" })).not.toBeInTheDocument();
  });

  it("作成に失敗したら、そのエラーを出す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "残高が不足しています" }), { status: 400, headers: { "Content-Type": "application/json" } })),
    );
    renderForm(
      { editingId: "SO-1", initialData: { id: "SO-1", transactionType: "ADVANCE", totalAmount: 5000 } },
      { transactionType: "ADVANCE" },
    );
    fireEvent.click(screen.getByRole("button", { name: "前受請求を作成" }));
    expect(await screen.findByText("残高が不足しています")).toBeInTheDocument();
  });
});
