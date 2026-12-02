import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, type RenderOptions } from "@testing-library/react";
import type { ReactElement } from "react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { ReceiptInstructionPanel } from "./ReceiptInstructionPanel";

// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const render = (ui: ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: SwrTestWrapper, ...options });

// TSK-019: ReceiptInstructionPanel のテスト(権限による発行・修正・一括発行の出し分け・一括選択の件数・差戻しの修正入口・取消の確認と送信・発行ボタンの件数表示)
// 入荷指示フォーム(useReceiptInstructionForm)・権限・確認ダイアログ・PDF発行・メール送信の部品は差し替え、一覧と行操作の組み立てを確かめる
const h = vi.hoisted(() => ({
  perms: { isReceivingInstructionWfEnabled: false, departments: [] as unknown[], canCreate: true, canUpdate: true },
  confirm: vi.fn<(message: string) => Promise<boolean>>(async () => true),
  form: {} as Record<string, unknown>,
}));

vi.mock("../../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => h.perms,
}));
vi.mock("../../../_shared/hooks/use-pagination-setting", () => ({
  usePaginationSetting: () => ({ paginationEnabled: false }),
}));
vi.mock("../../../_shared/hooks/use-csv-download", () => ({
  useCsvDownload: () => ({ download: vi.fn(async () => {}) }),
}));
vi.mock("../../../_shared/hooks/use-confirm", () => ({
  useConfirm: () => h.confirm,
}));
vi.mock("../_hooks/useReceiptInstructionForm", () => ({
  useReceiptInstructionForm: () => h.form,
}));
vi.mock("../../../_shared/ui/DocumentCompletionControl", () => ({ DocumentCompletionControl: () => null }));
vi.mock("./InstructionMailButton", () => ({ InstructionMailButton: () => null }));
vi.mock("./ManualProductPicker", () => ({ ManualProductPicker: () => null }));
vi.mock("../../../_shared/report-pdf/issue-report-pdf", () => ({
  issueReportPdf: vi.fn(async () => ({ success: true, message: "PDFを発行しました" })),
  issueReportPdfs: vi.fn(async () => ({ results: [] })),
}));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeForm(overrides: Record<string, unknown> = {}) {
  return {
    warehouses: [],
    partners: [],
    products: [],
    applicantDepartmentSurrogateId: null,
    setApplicantDepartmentSurrogateId: vi.fn(),
    customId: "",
    setCustomId: vi.fn(),
    partnerId: "",
    setPartnerId: vi.fn(),
    orderId: "",
    warehouseId: "",
    setWarehouseId: vi.fn(),
    instructedReceiveDate: "2026-12-01",
    setInstructedReceiveDate: vi.fn(),
    memo: "",
    setMemo: vi.fn(),
    selectedProduct: null,
    setSelectedProduct: vi.fn(),
    lotNumber: "",
    setLotNumber: vi.fn(),
    quantity: "",
    setQuantity: vi.fn(),
    lineMemo: "",
    setLineMemo: vi.fn(),
    lines: [],
    addLine: vi.fn(),
    removeLine: vi.fn(),
    updateLineQuantity: vi.fn(),
    updateLineMemo: vi.fn(),
    submit: vi.fn(),
    submitting: false,
    error: "",
    setError: vi.fn(),
    ...overrides,
  };
}

const headers = [
  {
    id: "RI-1",
    partnerId: "P-SUP",
    warehouseId: "WH-EXT",
    instructedReceiveDate: "2026-12-01T00:00:00.000Z",
    status: "APPROVED",
    memo: null,
    instructionDocumentR2Path: null,
    createdBy: "E001",
    createdAt: "2026-11-20T00:00:00.000Z",
    orderId: null,
  },
  {
    id: "RI-2",
    partnerId: "P-SUP",
    warehouseId: "WH-EXT",
    instructedReceiveDate: "2026-12-02T00:00:00.000Z",
    status: "REMANDED",
    memo: null,
    instructionDocumentR2Path: null,
    createdBy: "E001",
    createdAt: "2026-11-21T00:00:00.000Z",
    orderId: null,
  },
];

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith("/api/receipt-instructions/RI-2/cancel")) return json({ message: "取消しました" });
  if (init?.method === "POST") return json({ message: "ok" });
  if (url === "/api/receipt-instructions/RI-2") {
    return json({
      header: { ...headers[1], orderId: null },
      items: [
        {
          id: "I1",
          itemId: "ITEM-1",
          warehouseId: "WH-EXT",
          locationId: "LOC-1",
          lotNumber: "NONE",
          instructedQuantity: 3,
          accountCode: "ACC-1",
          memo: null,
        },
      ],
    });
  }
  if (url.startsWith("/api/receipt-instructions")) return json(headers);
  if (url.startsWith("/api/users")) return json([]);
  return json([]);
});

beforeEach(() => {
  h.perms.isReceivingInstructionWfEnabled = false;
  h.perms.canCreate = true;
  h.perms.canUpdate = true;
  h.confirm.mockReset();
  h.confirm.mockResolvedValue(true);
  h.form = makeForm();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ReceiptInstructionPanel", () => {
  it("一覧の行を表示し、消込状況は発行済みの行にだけ出す", async () => {
    render(<ReceiptInstructionPanel />);
    expect(await screen.findByText("RI-1")).toBeTruthy();
    expect(screen.getByText("RI-2")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "📋 消込状況" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "✏️ 修正して再申請" })).toHaveLength(1);
  });

  it("発行済みの指示にチェックを入れると件数が出て、一括発行の文言に件数が入る", async () => {
    render(<ReceiptInstructionPanel />);
    await screen.findByText("RI-1");
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByText("1件を選択中")).toBeTruthy();
    expect(screen.getByRole("button", { name: "📄 選択した指示書を一括発行・送信(1件)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "選択解除" }));
    expect(screen.queryByText("1件を選択中")).toBeNull();
  });

  it("明細が無い間は発行できず、件数入りの文言を出す", async () => {
    render(<ReceiptInstructionPanel />);
    const button = (await screen.findByRole("button", { name: "入荷指示を発行(0件)" })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("作成権限が無いと発行ボタンは押せず、権限の案内を出す", async () => {
    h.perms.canCreate = false;
    h.form = makeForm({ lines: [{ key: "k1" }] });
    render(<ReceiptInstructionPanel />);
    const button = (await screen.findByRole("button", { name: "入荷指示を発行(1件)" })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText("入荷指示を登録する権限が無いため、発行できません。")).toBeTruthy();
  });

  it("差戻しの修正入口を押すと指示の内容を読み、修正モードの見出しを出す", async () => {
    render(<ReceiptInstructionPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "✏️ 修正して再申請" }));
    expect(await screen.findByText(/入荷指示\[RI-2\]を修正して再申請します/)).toBeTruthy();
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toContain("/api/receipt-instructions/RI-2");
  });

  it("取消は確認で「いいえ」なら送らず、「はい」なら取消APIを呼ぶ", async () => {
    render(<ReceiptInstructionPanel />);
    await screen.findByText("RI-1");
    // 取消は承認済み(RI-1)と差戻し(RI-2)の行に出るため、先頭の RI-1 の行を使う
    const cancelButton = screen.getAllByRole("button", { name: "🚫 取消" })[0];

    h.confirm.mockResolvedValueOnce(false);
    fireEvent.click(cancelButton);
    await waitFor(() => expect(h.confirm).toHaveBeenCalledTimes(1));
    expect(h.confirm.mock.calls[0][0]).toContain("入荷指示[RI-1]を取消しますか");
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/cancel"))).toBe(false);

    fireEvent.click(cancelButton);
    await waitFor(() =>
      expect(fetchMock.mock.calls.map((c) => String(c[0]))).toContain("/api/receipt-instructions/RI-1/cancel"),
    );
  });
});
