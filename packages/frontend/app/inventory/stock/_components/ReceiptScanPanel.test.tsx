import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { ReceiptScanPanel } from "./ReceiptScanPanel";

// TSK-019: ReceiptScanPanel のテスト(スキャン結果の照合と反映・外部倉庫では読取りを出さない・明細の表示と数量変更・送信ボタンの件数表示と権限による無効化・修正再申請の表示)
// 入庫フォームの状態(useStockReceiptForm)と権限は差し替え、画面の組み立てと呼び出しを確かめる
const h = vi.hoisted(() => ({
  perms: { isReceivingWfEnabled: false, departments: [] as unknown[], canCreate: true, canUpdate: true },
  detect: { current: null as null | ((text: string) => void) },
  form: {} as Record<string, unknown>,
  // 品目の読み取り照合(backend の by-scan-code)の差し替え。PERF-13
  lookup: vi.fn(),
}));

vi.mock("../../../_shared/api/product-scan", () => ({
  lookupProductByScanCode: (code: string) => h.lookup(code),
}));

vi.mock("../../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => h.perms,
}));
vi.mock("../_hooks/useStockReceiptForm", () => ({
  useStockReceiptForm: () => h.form,
}));
vi.mock("./BarcodeScanner", () => ({
  BarcodeScanner: ({ label, onDetect }: { label: string; onDetect: (text: string) => void }) => {
    h.detect.current = onDetect;
    return <div>{label}</div>;
  },
}));

const location = { id: "LOC-1", warehouseId: "WH-1", name: "A-01", status: "active" };
const product = { id: "ITEM-1", name: "ボルトA", productBarcode: "4901234567890", accountCode: null, baseUnitCode: "PCS", status: "active" };

function makeForm(overrides: Record<string, unknown> = {}) {
  return {
    instructions: [],
    receiptInstructionId: "",
    setReceiptInstructionId: vi.fn(),
    instructionItems: [],
    applyInstructionItem: vi.fn(),
    orderId: "",
    setOrderId: vi.fn(),
    orderOptions: [],
    orderItems: [],
    applyOrderItem: vi.fn(),
    partnerId: "",
    setPartnerId: vi.fn(),
    sourceWarehouseId: "",
    setSourceWarehouseId: vi.fn(),
    allWarehouses: [],
    warehouses: [],
    selectedLocation: null,
    setSelectedLocation: vi.fn(),
    selectedProduct: null,
    setSelectedProduct: vi.fn(),
    // PERF-15: ロケーションは読んだ時に id で1件読む(Promise)
    findLocationById: vi.fn(() => Promise.resolve(null)),
    lotNumber: "",
    setLotNumber: vi.fn(),
    quantity: "",
    setQuantity: vi.fn(),
    inspectionStatus: "PASSED",
    setInspectionStatus: vi.fn(),
    inspectionMemo: "",
    setInspectionMemo: vi.fn(),
    addLine: vi.fn(),
    lines: [],
    updateLineQuantity: vi.fn(),
    removeLine: vi.fn(),
    applicantDepartmentSurrogateId: null,
    setApplicantDepartmentSurrogateId: vi.fn(),
    submit: vi.fn(),
    submitting: false,
    error: "",
    setError: vi.fn(),
    ...overrides,
  };
}

const line = {
  key: "k1",
  locationId: "LOC-1",
  locationName: "A-01",
  itemId: "ITEM-1",
  itemName: "ボルトA",
  lotNumber: "NONE",
  inspectionStatus: "DAMAGED",
  quantity: 4,
};

beforeEach(() => {
  h.perms.isReceivingWfEnabled = false;
  h.perms.canCreate = true;
  h.perms.canUpdate = true;
  h.form = makeForm();
});

describe("ReceiptScanPanel", () => {
  it("ロケーションを読み取ると、該当のロケーションを選択して読み取り結果を出す", async () => {
    const findLocationById = vi.fn(() => Promise.resolve(location));
    h.form = makeForm({ findLocationById });
    const setSelected = (h.form as { setSelectedLocation: ReturnType<typeof vi.fn> }).setSelectedLocation;
    render(<ReceiptScanPanel onSuccess={vi.fn()} />);
    act(() => h.detect.current?.(" LOC-1 "));
    expect(findLocationById).toHaveBeenCalledWith("LOC-1");
    await waitFor(() => expect(setSelected).toHaveBeenCalledWith(location));
    expect(await screen.findByText("✅ ロケーションを読み取りました: LOC-1 (A-01)")).toBeTruthy();
  });

  it("該当しないロケーションコードはエラーとして setError に渡し、選択はしない", async () => {
    const setError = vi.fn();
    const setSelected = vi.fn();
    h.form = makeForm({ setError, setSelectedLocation: setSelected });
    render(<ReceiptScanPanel onSuccess={vi.fn()} />);
    act(() => h.detect.current?.("LOC-X"));
    await waitFor(() => expect(setError).toHaveBeenCalledWith("ロケーションコード「LOC-X」に該当するロケーションが見つかりません"));
    expect(setSelected).not.toHaveBeenCalled();
  });

  it("品目バーコードのモードでは、読み取った値を by-scan-code で照合して選択する", async () => {
    h.lookup.mockResolvedValue(product);
    const setSelectedProduct = vi.fn();
    h.form = makeForm({ setSelectedProduct });
    render(<ReceiptScanPanel onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "② 品目バーコードをスキャン" }));
    expect(screen.getByText("品目バーコードスキャン")).toBeTruthy();

    await act(async () => {
      h.detect.current?.(" 4901234567890 ");
    });
    expect(h.lookup).toHaveBeenCalledWith("4901234567890");
    expect(setSelectedProduct).toHaveBeenCalledWith(product);
    expect(screen.getByText("✅ 品目を読み取りました: ITEM-1 (ボルトA)")).toBeTruthy();
  });

  it("品目が見つからない時は、バーコードの文言をエラーとして出し、選択はしない", async () => {
    h.lookup.mockResolvedValue(null);
    const setError = vi.fn();
    const setSelectedProduct = vi.fn();
    h.form = makeForm({ setError, setSelectedProduct });
    render(<ReceiptScanPanel onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "② 品目バーコードをスキャン" }));

    await act(async () => {
      h.detect.current?.("9999");
    });
    await waitFor(() => expect(setError).toHaveBeenCalledWith("バーコード「9999」に該当する品目が見つかりません"));
    expect(setSelectedProduct).not.toHaveBeenCalled();
  });

  it("照合に失敗したら、その内容をエラーとして setError に渡す", async () => {
    h.lookup.mockRejectedValue(new Error("品目の読み取り照合に失敗しました"));
    const setError = vi.fn();
    h.form = makeForm({ setError });
    render(<ReceiptScanPanel onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "② 品目バーコードをスキャン" }));

    await act(async () => {
      h.detect.current?.("4901234567890");
    });
    await waitFor(() => expect(setError).toHaveBeenCalledWith("品目の読み取り照合に失敗しました"));
  });

  it("外部倉庫(EXTERNAL)の画面では読取りの欄を出さない", () => {
    render(<ReceiptScanPanel onSuccess={vi.fn()} warehouseType="EXTERNAL" />);
    expect(screen.queryByText("ロケーションQRスキャン")).toBeNull();
    expect(screen.queryByRole("button", { name: "① ロケーションをスキャン" })).toBeNull();
  });

  it("明細が無い間は入庫確定できず、明細があると件数を出して確定できる", () => {
    const { unmount } = render(<ReceiptScanPanel onSuccess={vi.fn()} />);
    expect((screen.getByRole("button", { name: "入庫確定(0件)" }) as HTMLButtonElement).disabled).toBe(true);
    unmount();

    h.form = makeForm({ lines: [line, { ...line, key: "k2" }] });
    render(<ReceiptScanPanel onSuccess={vi.fn()} />);
    expect((screen.getByRole("button", { name: "入庫確定(2件)" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("明細の数量を変えると updateLineQuantity へ渡し、削除で removeLine を呼ぶ", () => {
    const updateLineQuantity = vi.fn();
    const removeLine = vi.fn();
    h.form = makeForm({ lines: [line], updateLineQuantity, removeLine });
    render(<ReceiptScanPanel onSuccess={vi.fn()} />);

    // 「🔴 破損」は検品結果の選択肢にも出るため、明細の行の中で確かめる
    expect(screen.getByRole("row", { name: /ITEM-1/ }).textContent).toContain("🔴 破損");
    fireEvent.change(screen.getByDisplayValue("4"), { target: { value: "7" } });
    expect(updateLineQuantity).toHaveBeenCalledWith("k1", 7);

    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    expect(removeLine).toHaveBeenCalledWith("k1");
  });

  it("作成権限が無いと確定できず、権限の案内を出す", () => {
    h.perms.canCreate = false;
    h.form = makeForm({ lines: [line] });
    render(<ReceiptScanPanel onSuccess={vi.fn()} />);
    expect((screen.getByRole("button", { name: "入庫確定(1件)" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("入庫を登録する権限が無いため、登録できません。")).toBeTruthy();
  });

  it("修正モードでは修正の見出しを出し、再申請のボタン文言になる", () => {
    h.form = makeForm({ lines: [line] });
    render(
      <ReceiptScanPanel
        onSuccess={vi.fn()}
        editTarget={{ headerId: "RC-7", items: [] }}
        onCancelEdit={vi.fn()}
      />,
    );
    expect(screen.getByText(/入庫\[RC-7\]を修正して再申請します/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "編集をキャンセル" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "✏️ 修正して再申請する(1件)" })).toBeTruthy();
  });
});

describe("ReceiptScanPanel: BUG-163 選んだ発注の表示", () => {
  it("選んだ発注の番号と件名を出し、解除で外す", () => {
    h.form = makeForm({
      orderId: "DOC-1",
      orderRow: { id: "DOC-1", title: "製品X 一式", partnerId: "P-1" },
      setOrderId: vi.fn(),
    });
    render(<ReceiptScanPanel onSuccess={() => {}} />);
    expect(screen.getByText("DOC-1")).toBeTruthy();
    expect(screen.getByText("製品X 一式")).toBeTruthy();
    expect(screen.getByText("P-1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "解除" }));
    expect(h.form.setOrderId).toHaveBeenCalledWith("");
  });
});
