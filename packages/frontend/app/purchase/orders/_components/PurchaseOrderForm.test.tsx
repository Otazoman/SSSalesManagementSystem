import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PurchaseOrderForm } from "./PurchaseOrderForm";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

function baseProps(overrides: Partial<Parameters<typeof PurchaseOrderForm>[0]> = {}) {
  return {
    editingId: null,
    editingStatus: null,
    title: "",
    setTitle: vi.fn(),
    partnerId: "",
    onSupplierMasterSelect: vi.fn(),
    requestId: null,
    orderDate: "2026-01-01",
    setOrderDate: vi.fn(),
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
    projectId: "",
    setProjectId: vi.fn(),
    purchasePersonEmployeeNumber: "",
    setPurchasePersonEmployeeNumber: vi.fn(),
    inputPersonEmployeeNumber: "",
    setInputPersonEmployeeNumber: vi.fn(),
    companyName: "",
    setCompanyName: vi.fn(),
    companyDepartment: "",
    setCompanyDepartment: vi.fn(),
    companyAddress: "",
    setCompanyAddress: vi.fn(),
    companyTel: "",
    setCompanyTel: vi.fn(),
    companyFax: "",
    setCompanyFax: vi.fn(),
    deliveryDate: "",
    setDeliveryDate: vi.fn(),
    deliveryPlace: "",
    setDeliveryPlace: vi.fn(),
    deliveryPlaceAddress: "",
    setDeliveryPlaceAddress: vi.fn(),
    deliveryLocationId: "",
    setDeliveryLocationId: vi.fn(),
    deliveryWarehouseId: "",
    setDeliveryWarehouseId: vi.fn(),
    businessLocations: [],
    warehouses: [],
    paymentTerms: "",
    setPaymentTerms: vi.fn(),
    isPaid: false,
    setIsPaid: vi.fn(),
    paidAt: "",
    setPaidAt: vi.fn(),
    transactionType: "NORMAL" as const,
    setTransactionType: vi.fn(),
    userMaster: [],
    units: [],
    taxCategories: [],
    accounts: [],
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
    calcTaxBreakdown: () => ({
      rate10: { excl: 0, tax: 0 },
      rate8: { excl: 0, tax: 0 },
      rate0: { excl: 0, tax: 0 },
    }),
    calcTotal: () => 0,
    projects: [],
    isPurchaseOrderWfEnabled: false,
    isApprovedEdit: false,
    isLocked: false,
    isSubmitting: false,
    onSubmit: vi.fn(),
    onSubmitForApproval: vi.fn(),
    deliveryDateReflection: { mode: "NONE" as const, addDays: 0 },
    setDeliveryDateReflection: vi.fn(),
    onSaveDeliveryDatesOnly: vi.fn(),
    onGeneratePdf: vi.fn(),
    onOpenMailModal: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
}

// 新規要望(2026-09-23): 発注の納品場所を「拠点用」「倉庫用」の2つの独立した選択欄から選べる
describe("PurchaseOrderForm: 納品場所(拠点/倉庫)選択", () => {
  it("営業拠点を選択すると、deliveryPlaceへ名称がコピーされ倉庫選択はクリアされる", async () => {
    const user = userEvent.setup();
    const setDeliveryLocationId = vi.fn();
    const setDeliveryWarehouseId = vi.fn();
    const setDeliveryPlace = vi.fn();
    render(
      <PurchaseOrderForm
        {...baseProps({
          businessLocations: [{ id: "BL-1", name: "東京営業所" }],
          deliveryWarehouseId: "WH-1",
          setDeliveryLocationId,
          setDeliveryWarehouseId,
          setDeliveryPlace,
        })}
      />,
    );

    const locationSelect = screen
      .getByText("-- 営業拠点から選択 --")
      .closest("select") as HTMLSelectElement;
    await user.selectOptions(locationSelect, "BL-1");

    expect(setDeliveryLocationId).toHaveBeenCalledWith("BL-1");
    expect(setDeliveryWarehouseId).toHaveBeenCalledWith("");
    expect(setDeliveryPlace).toHaveBeenCalledWith("東京営業所");
  });

  it("倉庫を選択すると、deliveryPlaceへ名称がコピーされ拠点選択はクリアされる", async () => {
    const user = userEvent.setup();
    const setDeliveryLocationId = vi.fn();
    const setDeliveryWarehouseId = vi.fn();
    const setDeliveryPlace = vi.fn();
    render(
      <PurchaseOrderForm
        {...baseProps({
          warehouses: [{ id: "WH-1", name: "本社倉庫" }],
          deliveryLocationId: "BL-1",
          setDeliveryLocationId,
          setDeliveryWarehouseId,
          setDeliveryPlace,
        })}
      />,
    );

    const warehouseSelect = screen
      .getByText("-- 倉庫から選択 --")
      .closest("select") as HTMLSelectElement;
    await user.selectOptions(warehouseSelect, "WH-1");

    expect(setDeliveryWarehouseId).toHaveBeenCalledWith("WH-1");
    expect(setDeliveryLocationId).toHaveBeenCalledWith("");
    expect(setDeliveryPlace).toHaveBeenCalledWith("本社倉庫");
  });

  it("納品場所は手入力もできる(拠点/倉庫を選択していなくても入力欄は使える)", async () => {
    const setDeliveryPlace = vi.fn();
    const user = userEvent.setup();
    render(<PurchaseOrderForm {...baseProps({ setDeliveryPlace })} />);

    await user.type(screen.getByPlaceholderText("下の拠点/倉庫選択、または直接入力"), "A");

    expect(setDeliveryPlace).toHaveBeenCalledWith("A");
  });
});

// PERF-13: 仕入先は候補検索(PartnerSearchSelect)で選ぶ。候補の取得は有効・仮登録だけ(取引停止は候補に出さない)
describe("PurchaseOrderForm: BUG-063 取引停止の仕入先", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetMasterRowBatchForTests();
  });

  it("新規登録では、候補を有効・仮登録の仕入先だけで検索する(取引停止の仕入先は候補に出さない)", async () => {
    const spy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/partners") {
        return jsonResponse([{ id: "SUPP-1", name: "仕入先A", type: "SUPPLIER", status: "active" }]);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", spy);
    const user = userEvent.setup();
    render(<PurchaseOrderForm {...baseProps({ partnerId: "" })} />);

    await user.type(screen.getByRole("combobox", { name: "仕入先" }), "仕入");

    expect(await screen.findByRole("option", { name: "SUPP-1 仕入先A" })).toBeInTheDocument();
    const searchUrls = spy.mock.calls
      .map((c) => new URL(String(c[0]), "http://localhost"))
      .filter((u) => u.pathname === "/api/partners");
    expect(searchUrls.length).toBeGreaterThan(0);
    for (const u of searchUrls) {
      expect(u.searchParams.get("types")).toBe("SUPPLIER,BOTH");
      expect(u.searchParams.get("statuses")).toBe("active,temporary");
    }
    // 全件の一覧は読まない(取引先の一覧の要求は、検索(keyword 付き)だけ)
    expect(searchUrls.every((u) => u.searchParams.has("keyword"))).toBe(true);
  });

  it("仕入先を候補から選ぶと、選んだ仕入先の ID を渡す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname === "/api/partners") {
          return jsonResponse({ data: [{ id: "SUP-1", name: "仕入先A", type: "SUPPLIER", status: "active" }], pagination: { total: 1 } });
        }
        return jsonResponse([]);
      }),
    );
    const user = userEvent.setup();
    const onSupplierMasterSelect = vi.fn();
    render(
      <SwrTestWrapper>
        <PurchaseOrderForm {...baseProps({ partnerId: "", onSupplierMasterSelect })} />
      </SwrTestWrapper>,
    );

    await user.type(screen.getByRole("combobox", { name: "仕入先" }), "仕入");
    await user.click(await screen.findByRole("option", { name: "SUP-1 仕入先A" }));
    expect(onSupplierMasterSelect).toHaveBeenCalledWith("SUP-1");
  });

  it("既に取引停止の仕入先が選ばれている伝票では、その仕入先の名前を表示に残す", async () => {
    const spy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/partners/by-ids") {
        return jsonResponse([{ id: "SUPP-5", name: "仕入先E(取引停止)", type: "SUPPLIER", status: "suspended" }]);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", spy);
    render(<PurchaseOrderForm {...baseProps({ partnerId: "SUPP-5", editingId: "PO-1" })} />);

    await waitFor(() => expect(screen.getByDisplayValue("SUPP-5 仕入先E(取引停止)")).toBeInTheDocument());
  });
});

// TSK-020: 更新の権限が無い時は参照だけの表示にする(入力欄を無効にし、保存・申請・メール送信を出さない/押せない)
describe("PurchaseOrderForm: 画面の権限", () => {
  it("更新の権限が無い時は、入力欄を無効にし、保存・承認の申請を出さず、一覧へ戻れる", () => {
    render(
      <PurchaseOrderForm
        {...baseProps({ editingId: "PO-1", editingStatus: "DRAFT", isPurchaseOrderWfEnabled: true, isReadOnly: true, canUpdate: false })}
      />,
    );
    expect(screen.getByText("発注を変更する権限が無いため、参照だけの表示です。")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /承認を申請する/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /一覧画面へ戻る/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /メール送信/ })).toBeDisabled();
    expect(screen.queryByText(/承認処理中のため/)).not.toBeInTheDocument();
  });

  it("権限がある時は、今までどおり保存できる", () => {
    render(<PurchaseOrderForm {...baseProps({ editingId: "PO-1", editingStatus: "DRAFT" })} />);
    expect(screen.getByRole("button", { name: "保存" })).toBeInTheDocument();
  });
});

// 申請部門: 承認を申請するボタンと同じ条件(下書き・承認機能が有効・編集中)で、複数部門所属の時だけ出す
describe("PurchaseOrderForm: 申請部署の選択", () => {
  const departments = [
    { surrogateId: "dept-a", id: "D001", name: "資材部" },
    { surrogateId: "dept-b", id: "D002", name: "総務部" },
  ];

  it("下書きで承認機能が有効な時は、申請部署を選ぶ欄を承認申請ボタンの近くに出す", () => {
    render(
      <PurchaseOrderForm
        {...baseProps({
          editingId: "PO-1",
          editingStatus: "DRAFT",
          isPurchaseOrderWfEnabled: true,
          applicantDepartments: departments,
          applicantDepartmentSurrogateId: "dept-a",
        })}
      />,
    );
    expect(screen.getByText("申請部署")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /承認を申請する/ })).toBeInTheDocument();
  });

  it("承認機能が無効、または承認処理中でロックされている時は出さない", () => {
    const { unmount } = render(
      <PurchaseOrderForm
        {...baseProps({
          editingId: "PO-1",
          editingStatus: "DRAFT",
          isPurchaseOrderWfEnabled: false,
          applicantDepartments: departments,
          applicantDepartmentSurrogateId: "dept-a",
        })}
      />,
    );
    expect(screen.queryByText("申請部署")).not.toBeInTheDocument();
    unmount();

    render(
      <PurchaseOrderForm
        {...baseProps({
          editingId: "PO-1",
          editingStatus: "PENDING_APPROVAL",
          isLocked: true,
          isPurchaseOrderWfEnabled: true,
          applicantDepartments: departments,
          applicantDepartmentSurrogateId: "dept-a",
        })}
      />,
    );
    expect(screen.queryByText("申請部署")).not.toBeInTheDocument();
  });
});
