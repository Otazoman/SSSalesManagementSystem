import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ShipmentScanPanel } from "./ShipmentScanPanel";

// TSK-019: ShipmentScanPanel のテスト(修正再申請の表示と取消・スキャン対象の切替と読取結果・在庫残数の表示・送信ボタンの有効条件と文言)
// 出庫フォームの状態(useStockShipmentForm)・権限・バーコードの読取部品は差し替え、画面の分岐と呼び出しを確かめる
const h = vi.hoisted(() => ({
  perms: {} as Record<string, unknown>,
  form: {} as Record<string, unknown>,
  scanText: "",
  // 品目の読み取り照合(backend の by-scan-code)の差し替え。PERF-13
  lookup: vi.fn(),
}));

vi.mock("../../../_shared/api/product-scan", () => ({
  lookupProductByScanCode: (code: string) => h.lookup(code),
}));

vi.mock("../../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => h.perms,
}));
vi.mock("../_hooks/useStockShipmentForm", () => ({
  useStockShipmentForm: () => h.form,
}));
vi.mock("./BarcodeScanner", () => ({
  BarcodeScanner: (props: { label: string; onDetect: (text: string) => void }) => (
    <button type="button" onClick={() => props.onDetect(h.scanText)}>
      {props.label}
    </button>
  ),
}));
vi.mock("./ManualLocationPicker", () => ({ ManualLocationPicker: () => null }));
vi.mock("./ManualProductPicker", () => ({ ManualProductPicker: () => null }));

const location = { id: "LOC-1", name: "A-01", warehouseId: "WH-1" };
const product = { id: "ITEM-1", name: "ボルトA" };

function makeForm(overrides: Record<string, unknown> = {}) {
  return {
    instructions: [],
    shipmentInstructionId: "",
    setShipmentInstructionId: vi.fn(),
    instructionItems: [],
    applyInstructionItem: vi.fn(),
    salesOrderId: "",
    setSalesOrderId: vi.fn(),
    orders: [],
    orderItems: [],
    applyOrderItem: vi.fn(),
    partnerId: "",
    setPartnerId: vi.fn(),
    destinationWarehouseId: "",
    setDestinationWarehouseId: vi.fn(),
    allWarehouses: [],
    warehouses: [],
    // PERF-15: ロケーションは読んだ時に id で1件読む(Promise)
    findLocationById: vi.fn(() => Promise.resolve(null)),
    setSelectedLocation: vi.fn(),
    setSelectedProduct: vi.fn(),
    selectedLocation: null,
    selectedProduct: null,
    productAutoSelected: false,
    matchedStock: vi.fn(() => null),
    error: "",
    setError: vi.fn(),
    quantity: "",
    setQuantity: vi.fn(),
    addLine: vi.fn(),
    lines: [],
    updateLineQuantity: vi.fn(),
    removeLine: vi.fn(),
    applicantDepartmentSurrogateId: null,
    setApplicantDepartmentSurrogateId: vi.fn(),
    submit: vi.fn(),
    submitting: false,
    ...overrides,
  };
}

const line = {
  key: "L1",
  locationId: "LOC-1",
  locationName: "A-01",
  itemId: "ITEM-1",
  itemName: "ボルトA",
  quantity: 2,
};

beforeEach(() => {
  h.perms = { isShippingWfEnabled: false, departments: [], canCreate: true, canUpdate: true };
  h.form = makeForm();
  h.scanText = "";
});

describe("ShipmentScanPanel", () => {
  it("修正再申請のときは対象の出庫番号を示し、編集キャンセルで onCancelEdit を呼ぶ", () => {
    const onCancelEdit = vi.fn();
    render(
      <ShipmentScanPanel
        onSuccess={() => {}}
        editTarget={{ headerId: "SH-9" } as unknown as Parameters<typeof ShipmentScanPanel>[0]["editTarget"]}
        onCancelEdit={onCancelEdit}
      />,
    );
    expect(screen.getByText(/出庫\[SH-9/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "編集をキャンセル" }));
    expect(onCancelEdit).toHaveBeenCalledTimes(1);
  });

  it("ロケーションのスキャンは、有効なコードなら選択し、該当が無ければエラーを出す", async () => {
    h.form = makeForm({ findLocationById: vi.fn(() => Promise.resolve(location)) });
    h.scanText = " LOC-1 ";
    const { unmount } = render(<ShipmentScanPanel onSuccess={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "ロケーションQRスキャン" }));
    expect((h.form.findLocationById as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe("LOC-1");
    await waitFor(() => expect(h.form.setSelectedLocation).toHaveBeenCalledWith(location));
    expect(await screen.findByText("✅ ロケーションを読み取りました: LOC-1 (A-01)")).toBeTruthy();
    unmount();

    h.form = makeForm({ findLocationById: vi.fn(() => Promise.resolve(null)) });
    h.scanText = "XX-9";
    render(<ShipmentScanPanel onSuccess={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "ロケーションQRスキャン" }));
    await waitFor(() => expect(h.form.setError).toHaveBeenCalledWith("ロケーションコード「XX-9」に該当するロケーションが見つかりません"));
    expect(h.form.setSelectedLocation).not.toHaveBeenCalled();
  });

  it("品目バーコードのスキャン欄に切り替えると、バーコードを by-scan-code で照合して品目を選ぶ", async () => {
    h.lookup.mockResolvedValue(product);
    h.form = makeForm();
    h.scanText = "4901234567890";
    render(<ShipmentScanPanel onSuccess={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "② 品目バーコードをスキャン" }));
    fireEvent.click(screen.getByRole("button", { name: "品目バーコードスキャン" }));
    await waitFor(() => expect(h.form.setSelectedProduct).toHaveBeenCalledWith(product));
    expect(h.lookup).toHaveBeenCalledWith("4901234567890");
    expect(screen.getByText("✅ 品目を読み取りました: ITEM-1 (ボルトA)")).toBeTruthy();
  });

  it("品目が見つからない読み取りは、バーコードの文言をエラーとして出す", async () => {
    h.lookup.mockResolvedValue(null);
    h.form = makeForm();
    h.scanText = "9999";
    render(<ShipmentScanPanel onSuccess={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "② 品目バーコードをスキャン" }));
    fireEvent.click(screen.getByRole("button", { name: "品目バーコードスキャン" }));
    await waitFor(() => expect(h.form.setError).toHaveBeenCalledWith("バーコード「9999」に該当する品目が見つかりません"));
    expect(h.form.setSelectedProduct).not.toHaveBeenCalled();
  });

  it("外部倉庫(EXTERNAL)ではバーコード読取の欄を出さない", () => {
    render(<ShipmentScanPanel onSuccess={() => {}} warehouseType="EXTERNAL" />);
    expect(screen.queryByRole("button", { name: "ロケーションQRスキャン" })).toBeNull();
  });

  it("ロケーションと品目が両方選ばれていれば在庫残数を表示し、該当が無ければ警告を出す", () => {
    h.form = makeForm({
      selectedLocation: location,
      selectedProduct: product,
      matchedStock: vi.fn(() => ({ quantity: 5 })),
    });
    const { unmount } = render(<ShipmentScanPanel onSuccess={() => {}} />);
    expect(screen.getByText("在庫残数: 5")).toBeTruthy();
    unmount();

    h.form = makeForm({ selectedLocation: location, selectedProduct: product, matchedStock: vi.fn(() => null) });
    render(<ShipmentScanPanel onSuccess={() => {}} />);
    expect(screen.getByText("このロケーションに該当品目の在庫がありません")).toBeTruthy();
  });

  it("明細が無いと送信ボタンは押せず、明細があれば件数つきの文言で押せて submit を呼ぶ", () => {
    const { unmount } = render(<ShipmentScanPanel onSuccess={() => {}} />);
    expect((screen.getByRole("button", { name: "出庫確定(0件)" }) as HTMLButtonElement).disabled).toBe(true);
    unmount();

    h.form = makeForm({ lines: [line, { ...line, key: "L2" }] });
    render(<ShipmentScanPanel onSuccess={() => {}} />);
    const submit = screen.getByRole("button", { name: "出庫確定(2件)" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    expect(h.form.submit).toHaveBeenCalledTimes(1);
  });

  it("更新権限が無い修正再申請は送信できず、理由を示す", () => {
    h.perms = { ...h.perms, canUpdate: false };
    h.form = makeForm({ lines: [line] });
    render(
      <ShipmentScanPanel
        onSuccess={() => {}}
        editTarget={{ headerId: "SH-9" } as unknown as Parameters<typeof ShipmentScanPanel>[0]["editTarget"]}
      />,
    );
    expect((screen.getByRole("button", { name: "✏️ 修正して再申請する(1件)" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("出庫を変更する権限が無いため、修正して再申請できません。")).toBeTruthy();
  });

  it("出庫ワークフローが有効なら承認申請の文言になり、明細をクリックすると applyInstructionItem を呼ぶ", () => {
    h.perms = { ...h.perms, isShippingWfEnabled: true };
    const item = { id: "II-1", itemId: "ITEM-1", lotNumber: "NONE", instructedQuantity: 4 };
    h.form = makeForm({
      lines: [line],
      shipmentInstructionId: "SI-1",
      instructions: [{ id: "SI-1", salesOrderId: null, warehouseId: "WH-1" }],
      instructionItems: [item],
    });
    render(<ShipmentScanPanel onSuccess={() => {}} />);
    expect(screen.getByRole("button", { name: "✨ 出庫の承認を申請する(1件)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "ITEM-1 / NONE / 4" }));
    expect(h.form.applyInstructionItem).toHaveBeenCalledWith(item);
  });
});

describe("ShipmentScanPanel: BUG-163 選んだ受注の表示", () => {
  it("選んだ受注の番号と件名を出し、解除で外す", () => {
    h.form = makeForm({
      salesOrderId: "DOC-1",
      salesOrderRow: { id: "DOC-1", title: "製品X 一式", partnerId: "P-1" },
      setSalesOrderId: vi.fn(),
    });
    render(<ShipmentScanPanel onSuccess={() => {}} />);
    expect(screen.getByText("DOC-1")).toBeTruthy();
    expect(screen.getByText("製品X 一式")).toBeTruthy();
    expect(screen.getByText("P-1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "解除" }));
    expect(h.form.setSalesOrderId).toHaveBeenCalledWith("");
  });
});
