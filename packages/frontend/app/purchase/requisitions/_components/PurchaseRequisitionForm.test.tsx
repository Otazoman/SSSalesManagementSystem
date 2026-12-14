import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseRequisitionForm } from "./PurchaseRequisitionForm";

// TSK-019: PurchaseRequisitionForm のテスト(購買申請フォームの「ボタンの文言・出し分け」と、ロック・参照だけの表示・直送の指定・仕入先の注意を確かめる)
// 明細表・添付・承認の部署の選択は別の部品なので、ここでは置き換えて渡し方だけを見る。

vi.mock("../../../_shared/ui/DocumentCompletionControl", () => ({
  DocumentCompletionControl: () => null,
}));
vi.mock("../../../_shared/ui/ApplicantDepartmentSelect", () => ({
  ApplicantDepartmentSelect: () => <div data-testid="applicant-dept" />,
}));
vi.mock("./PurchaseRequisitionItemsTable", () => ({
  PurchaseRequisitionItemsTable: () => <div data-testid="items-table" />,
}));

function renderForm(overrides: Partial<React.ComponentProps<typeof PurchaseRequisitionForm>> = {}) {
  const handlers = {
    onSubmit: vi.fn((e: React.FormEvent) => e.preventDefault()),
    onSubmitForApproval: vi.fn(),
    onCancel: vi.fn(),
    setIsDirectShipment: vi.fn(),
    setTitle: vi.fn(),
  };
  const props = {
    editingId: null,
    editingStatus: null,
    title: "",
    setTitle: handlers.setTitle,
    departmentSurrogateId: "",
    setDepartmentSurrogateId: vi.fn(),
    requestType: "ONE_TIME",
    setRequestType: vi.fn(),
    memo: "",
    setMemo: vi.fn(),
    items: [],
    addItemRow: vi.fn(),
    updateItemRow: vi.fn(),
    onItemTypeChange: vi.fn(),
    onItemMasterSelect: vi.fn(),
    onItemQuantityChange: vi.fn(),
    removeItemRow: vi.fn(),
    moveItemUp: vi.fn(),
    moveItemDown: vi.fn(),
    partnerId: "",
    partnerName: "",
    partnerInputType: "MASTER" as const,
    onSupplierMasterSelect: vi.fn(),
    suppliers: [],
    projectId: "",
    setProjectId: vi.fn(),
    applicantId: "",
    setApplicantId: vi.fn(),
    inputPersonEmployeeNumber: "",
    setInputPersonEmployeeNumber: vi.fn(),
    userMaster: [],
    units: [],
    taxCategories: [],
    attachments: [],
    onAddAttachmentRow: vi.fn(),
    onRemoveAttachmentRow: vi.fn(),
    onFileSelection: vi.fn(),
    onAttachmentFileNameChange: vi.fn(),
    onAttachmentExternalUrlChange: vi.fn(),
    totalAmount: 0,
    taxAmount: 0,
    calcSubTotal: () => 0,
    calcGrossSubTotal: () => 0,
    calcDiscountTotal: () => 0,
    calcTax: () => 0,
    calcTaxBreakdown: () => ({ rate10: { excl: 0, tax: 0 }, rate8: { excl: 0, tax: 0 }, rate0: { excl: 0, tax: 0 } }),
    calcTotal: () => 0,
    allItems: [],
    projects: [],
    orgDepartments: [],
    isPurchaseRequisitionWfEnabled: false,
    isApprovedEdit: false,
    isLocked: false,
    applicantDepartments: [],
    applicantDepartmentSurrogateId: null,
    setApplicantDepartmentSurrogateId: vi.fn(),
    isSubmitting: false,
    onSubmit: handlers.onSubmit,
    onSubmitForApproval: handlers.onSubmitForApproval,
    onCancel: handlers.onCancel,
    ...overrides,
  } as unknown as React.ComponentProps<typeof PurchaseRequisitionForm>;
  const view = render(<PurchaseRequisitionForm {...props} />);
  return { ...view, handlers, props };
}

describe("PurchaseRequisitionForm: 保存ボタンの文言", () => {
  it("新規は下書き保存、編集中は保存と出す", () => {
    const { unmount } = renderForm();
    expect(screen.getByRole("button", { name: "この内容で下書き保存" })).toBeEnabled();
    unmount();

    renderForm({ editingId: "PR-1", editingStatus: "DRAFT", isPurchaseRequisitionWfEnabled: false });
    expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
  });

  it("承認済みの購買申請を編集すると、変更を申請するボタンになる", () => {
    renderForm({ editingId: "PR-1", editingStatus: "APPROVED", isApprovedEdit: true });
    expect(screen.getByRole("button", { name: "🔒 変更を申請する" })).toBeInTheDocument();
    expect(screen.getByText(/承認済みの購買申請です。/)).toBeInTheDocument();
  });

  it("保存中は「処理を実行中...」を出し、ボタンを押せなくする", () => {
    renderForm({ isSubmitting: true });
    const button = screen.getByRole("button", { name: "処理を実行中..." });
    expect(button).toBeDisabled();
  });

  it("必須の項目が空のままだと、保存ボタンを押しても送信しない", () => {
    const { handlers } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: "この内容で下書き保存" }));
    expect(handlers.onSubmit).not.toHaveBeenCalled();
  });

  it("フォームを送信すると、受け取った送信の処理を呼ぶ", () => {
    const { handlers, container } = renderForm();
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    expect(handlers.onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe("PurchaseRequisitionForm: 下書きからの承認申請・確定", () => {
  it("承認機能が有効な下書きには「承認を申請する」を出し、押すと承認の申請を呼ぶ", () => {
    const { handlers } = renderForm({ editingId: "PR-1", editingStatus: "DRAFT", isPurchaseRequisitionWfEnabled: true });
    expect(screen.queryByRole("button", { name: "✅ このまま確定する" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "🚀 承認を申請する" }));
    expect(handlers.onSubmitForApproval).toHaveBeenCalledTimes(1);
  });

  it("承認機能が無効な下書きには「このまま確定する」を出す", () => {
    const { handlers } = renderForm({ editingId: "PR-1", editingStatus: "DRAFT", isPurchaseRequisitionWfEnabled: false });
    expect(screen.queryByRole("button", { name: "🚀 承認を申請する" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "✅ このまま確定する" }));
    expect(handlers.onSubmitForApproval).toHaveBeenCalledTimes(1);
  });

  it("下書きでない申請には、確定・申請のボタンを出さない", () => {
    renderForm({ editingId: "PR-1", editingStatus: "APPROVED", isPurchaseRequisitionWfEnabled: true });
    expect(screen.queryByRole("button", { name: "🚀 承認を申請する" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "✅ このまま確定する" })).not.toBeInTheDocument();
  });
});

describe("PurchaseRequisitionForm: ロックと参照だけの表示", () => {
  it("承認処理中は、承認処理中の案内を出し、入力欄と保存ボタンを出さない", () => {
    renderForm({ isLocked: true, title: "備品購入" });
    expect(screen.getByText(/承認処理中のため、この購買申請は編集できません/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "この内容で下書き保存" })).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("備品購入")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "↩ 一覧画面へ戻る" })).not.toBeInTheDocument();
  });

  it("編集の権限が無い時は、参照だけの案内を出し、一覧へ戻るボタンだけを出す", () => {
    const { handlers } = renderForm({ editingId: "PR-1", editingStatus: "DRAFT", isReadOnly: true, title: "備品" });
    expect(screen.getByText("購買申請を変更する権限が無いため、参照だけの表示です。")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("備品")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "↩ 一覧画面へ戻る" }));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
  });

  it("登録の権限が無い新規では、登録できない案内を出す", () => {
    renderForm({ isReadOnly: true });
    expect(screen.getByText("購買申請を登録する権限がありません。")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "この内容で下書き保存" })).not.toBeInTheDocument();
  });

  it("通常の編集では、一覧へ戻るボタンで onCancel を呼ぶ", () => {
    const { handlers } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: "↩ 一覧画面へ戻る" }));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("PurchaseRequisitionForm: 仕入先と直送", () => {
  it("以前の自由入力の仕入先で保存されていて、マスタの仕入先が未選択なら、選び直す案内を出す", () => {
    renderForm({ partnerInputType: "DIRECT", partnerId: "", partnerName: "旧仕入先" });
    expect(screen.getByText(/以前は自由入力の仕入先「旧仕入先」で保存されています/)).toBeInTheDocument();
  });

  it("受注から作った時だけ直送の指定を出し、チェックの変更を渡す", () => {
    const setIsDirectShipment = vi.fn();
    renderForm({ directSalesOrderId: "SO-1", isDirectShipment: false, setIsDirectShipment });
    expect(screen.getByText("受注[SO-1]の得意先へ直送する")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(setIsDirectShipment).toHaveBeenCalledWith(true);
  });

  it("受注と関係のない申請には、直送の指定を出さない", () => {
    renderForm();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});

// BUG-158: 承認待ちの変更申請がある購買申請は、状態のバッジの横に「変更申請中」を出す(承認機能が無効の時は出さない)
describe("PurchaseRequisitionForm: 変更申請中の印(BUG-158)", () => {
  it("承認機能が有効で承認待ちの変更申請がある時は、承認済みの横に変更申請中を出す", () => {
    renderForm({ editingId: "PR-1", editingStatus: "APPROVED", isPurchaseRequisitionWfEnabled: true, hasPendingUpdateRequest: true });
    expect(screen.getByText("🟢 承認済み")).toBeInTheDocument();
    expect(screen.getByText("🟡 変更申請中")).toBeInTheDocument();
  });

  it("承認機能が無効の時は、変更申請があっても出さない", () => {
    renderForm({ editingId: "PR-1", editingStatus: "APPROVED", isPurchaseRequisitionWfEnabled: false, hasPendingUpdateRequest: true });
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });

  it("新規の起票(編集中の印なし)では出さない", () => {
    renderForm({ editingId: null, editingStatus: null, isPurchaseRequisitionWfEnabled: true, hasPendingUpdateRequest: false });
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });
});
