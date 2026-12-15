import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ShipmentInstructionPanel } from "./ShipmentInstructionPanel";
import { issueReportPdfs } from "../../../_shared/report-pdf/issue-report-pdf";
import type { ShipmentInstructionEditTarget } from "../_hooks/useShipmentInstructionForm";

// TSK-019: ShipmentInstructionPanel のテスト(新規発行の送信条件・権限による案内・履歴行の操作の出し分け・消込状況の展開・取消の確認と送信・一括発行の結果表示)
// 出荷指示フォーム・履歴の取得・権限・確認ダイアログ・PDF発行・メール/完了の部品は差し替え、画面の条件分岐と操作の送信内容を確かめる
const h = vi.hoisted(() => ({
  perms: {} as Record<string, unknown>,
  form: {} as Record<string, unknown>,
  history: {} as Record<string, unknown>,
  // ページ送りの確認用: 設定すると履歴の hook が状態(ページ・状態の絞り込み)を持つ(未設定なら従来どおり固定の値)
  paged: null as null | { pages: unknown[][] },
  confirm: vi.fn<(message: string) => Promise<boolean>>(async () => true),
}));

vi.mock("../../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => h.perms,
}));
vi.mock("../_hooks/useShipmentInstructionForm", () => ({
  useShipmentInstructionForm: () => h.form,
}));
vi.mock("../_hooks/useShipmentInstructionHistory", async () => {
  const React = await import("react");
  return {
    useShipmentInstructionHistory: () => {
      const [page, setPage] = React.useState(1);
      const [status, setStatus] = React.useState("");
      if (!h.paged) return h.history;
      return {
        ...h.history,
        page,
        setPage,
        status,
        setStatus,
        instructions: h.paged.pages[page - 1] ?? [],
        totalPages: h.paged.pages.length,
        total: h.paged.pages.flat().length,
        limit: 1,
      };
    },
  };
});
vi.mock("../../../_shared/hooks/use-csv-download", () => ({
  useCsvDownload: () => ({ download: vi.fn(async () => {}) }),
}));
vi.mock("../../../_shared/hooks/use-confirm", () => ({
  useConfirm: () => h.confirm,
}));
vi.mock("../../../_shared/report-pdf/issue-report-pdf", () => ({
  issueReportPdf: vi.fn(async () => ({ message: "PDFを発行しました" })),
  issueReportPdfs: vi.fn(async () => ({ results: [] })),
}));
vi.mock("./InstructionMailButton", () => ({ InstructionMailButton: () => null }));
vi.mock("./ManualProductPicker", () => ({ ManualProductPicker: () => null }));
vi.mock("../../../_shared/ui/DocumentCompletionControl", () => ({ DocumentCompletionControl: () => null }));

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const instructions = [
  {
    id: "SI-1",
    partnerId: "CUS-1",
    warehouseId: "WH-1",
    instructedShipDate: "2026-11-25T00:00:00.000Z",
    status: "APPROVED",
    memo: null,
    createdBy: "E001",
    instructionDocumentR2Path: null,
  },
  {
    id: "SI-2",
    partnerId: "CUS-2",
    warehouseId: "WH-1",
    instructedShipDate: "2026-11-26T00:00:00.000Z",
    status: "REMANDED",
    memo: null,
    createdBy: "E002",
    instructionDocumentR2Path: null,
  },
];

function makeForm(overrides: Record<string, unknown> = {}) {
  return {
    masterLoadFailures: [],
    customId: "",
    setCustomId: vi.fn(),
    partnerId: "",
    setPartnerId: vi.fn(),
    warehouseId: "",
    setWarehouseId: vi.fn(),
    warehouses: [],
    instructedShipDate: "",
    setInstructedShipDate: vi.fn(),
    memo: "",
    setMemo: vi.fn(),
    orderSuggestions: [],
    applyOrderSuggestion: vi.fn(),
    selectedProduct: null,
    setSelectedProduct: vi.fn(),
    lotNumber: "",
    setLotNumber: vi.fn(),
    quantity: "",
    setQuantity: vi.fn(),
    lineMemo: "",
    setLineMemo: vi.fn(),
    addLine: vi.fn(),
    lines: [],
    updateLineQuantity: vi.fn(),
    updateLineMemo: vi.fn(),
    removeLine: vi.fn(),
    applicantDepartmentSurrogateId: null,
    setApplicantDepartmentSurrogateId: vi.fn(),
    submit: vi.fn(),
    submitting: false,
    error: "",
    ...overrides,
  };
}

function makeHistory(overrides: Record<string, unknown> = {}) {
  return {
    masterLoadFailures: [],
    users: [],
    instructions,
    dateFrom: "",
    setDateFrom: vi.fn(),
    dateTo: "",
    setDateTo: vi.fn(),
    createdBy: "",
    setCreatedBy: vi.fn(),
    status: "",
    setStatus: vi.fn(),
    clearFilters: vi.fn(),
    csvDownloadUrl: "/api/shipment-instructions/csv-download",
    total: 2,
    page: 1,
    totalPages: 1,
    limit: 50,
    setPage: vi.fn(),
    setLimit: vi.fn(),
    loading: false,
    refetch: vi.fn(async () => {}),
    sortBy: null,
    sortDirection: "asc",
    sortKeys: [],
    setSort: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  h.perms = { isShippingInstructionWfEnabled: false, departments: [], canCreate: true, canUpdate: true };
  h.form = makeForm();
  h.history = makeHistory();
  h.confirm.mockClear();
  h.confirm.mockImplementation(async () => true);
  vi.mocked(issueReportPdfs).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  h.paged = null;
});

// 行の選択欄(見出しの全選択欄を除く)
const rowCheckboxes = () => screen.getAllByRole("checkbox").filter((el) => el.closest("tbody"));

// PERF-12: 選択はページをまたいで保持する。履歴の絞り込みが変わると解除する
describe("ShipmentInstructionPanel: ページをまたぐ選択", () => {
  const page1 = [instructions[0], instructions[1]];
  const page2 = [{ ...instructions[0], id: "SI-3" }];

  beforeEach(() => {
    h.paged = { pages: [page1, page2] };
    vi.mocked(issueReportPdfs).mockResolvedValue({ results: [] } as unknown as Awaited<ReturnType<typeof issueReportPdfs>>);
  });

  it("1ページ目と2ページ目で選んだ指示書を、まとめて一括発行する", async () => {
    render(<ShipmentInstructionPanel />);
    fireEvent.click(rowCheckboxes()[0]); // SI-1
    expect(screen.getByText("1件選択中")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(await screen.findByText("SI-3")).toBeTruthy();
    expect(screen.getByText("1件選択中")).toBeTruthy();

    fireEvent.click(rowCheckboxes()[0]); // SI-3
    expect(screen.getByText("2件選択中")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "📄 選択した指示書を一括発行・送信(2件)" }));

    await waitFor(() =>
      expect(issueReportPdfs).toHaveBeenCalledWith(
        "/api/shipment-instructions",
        ["SI-1", "SI-3"],
        expect.anything(),
      ),
    );
  });

  it("履歴の状態の絞り込みを変えると、選択は解除される", async () => {
    render(<ShipmentInstructionPanel />);
    fireEvent.click(rowCheckboxes()[0]);
    expect(screen.getByText("1件選択中")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "🔴 差戻し" }));
    await waitFor(() => expect(screen.queryByText(/件選択中/)).toBeNull());
  });
});

describe("ShipmentInstructionPanel", () => {
  it("明細が無いと「出荷指示を発行」は押せず、明細があれば件数つきで押して submit を呼ぶ", () => {
    const { unmount } = render(<ShipmentInstructionPanel />);
    expect((screen.getByRole("button", { name: "出荷指示を発行(0件)" }) as HTMLButtonElement).disabled).toBe(true);
    unmount();

    h.form = makeForm({ lines: [{ key: "L1", itemId: "ITEM-1", itemName: "ボルトA", lotNumber: "NONE", instructedQuantity: 2, memo: "" }] });
    render(<ShipmentInstructionPanel />);
    const submit = screen.getByRole("button", { name: "出荷指示を発行(1件)" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    expect(h.form.submit).toHaveBeenCalledTimes(1);
  });

  it("登録権限が無いと、発行できない旨を示して送信を無効にする", () => {
    h.perms = { ...h.perms, canCreate: false };
    h.form = makeForm({ lines: [{ key: "L1", itemId: "ITEM-1", itemName: "ボルトA", lotNumber: "NONE", instructedQuantity: 2, memo: "" }] });
    render(<ShipmentInstructionPanel />);
    expect((screen.getByRole("button", { name: "出荷指示を発行(1件)" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("出荷指示を登録する権限が無いため、発行できません。")).toBeTruthy();
  });

  it("履歴では承認済みに消込状況を、差戻しに修正して再申請を出し、更新権限が無いと修正を出さない", () => {
    const { unmount } = render(<ShipmentInstructionPanel />);
    expect(screen.getByRole("button", { name: "📋 消込状況" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "✏️ 修正して再申請" })).toBeTruthy();
    // 取消は承認済み・一部実績・差戻しの行に出る(この2行はどちらも対象)
    expect(screen.getAllByRole("button", { name: "🚫 取消" })).toHaveLength(2);
    unmount();

    h.perms = { ...h.perms, canUpdate: false };
    render(<ShipmentInstructionPanel />);
    expect(screen.queryByRole("button", { name: "✏️ 修正して再申請" })).toBeNull();
    expect(screen.queryByRole("button", { name: "🚫 取消" })).toBeNull();
  });

  it("消込状況を開くと明細の指示数量・消込済み・残数量を取得して表示する", async () => {
    const fetchMock = vi.fn<FetchFn>(async () => json({
        items: [
          { id: "I1", itemId: "ITEM-1", lotNumber: "NONE", instructedQuantity: 5, fulfilledQuantity: 2, remainingQuantity: 3 },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<ShipmentInstructionPanel />);
    fireEvent.click(screen.getByRole("button", { name: "📋 消込状況" }));
    expect(await screen.findByText("ITEM-1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "▲ 消込状況を閉じる" })).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/shipment-instructions/SI-1");
    expect(screen.getByText("3")).toBeTruthy();
  });

  it("取消は確認で「はい」の時だけ取消APIを呼び、完了後に履歴を取り直す", async () => {
    const fetchMock = vi.fn<FetchFn>(async () => json({ message: "出荷指示を取り消しました" }));
    vi.stubGlobal("fetch", fetchMock);
    const refetch = vi.fn(async () => {});
    h.history = makeHistory({ refetch });
    render(<ShipmentInstructionPanel />);

    h.confirm.mockImplementation(async () => false);
    fireEvent.click(screen.getAllByRole("button", { name: "🚫 取消" })[0]);
    await waitFor(() => expect(h.confirm).toHaveBeenCalled());
    expect(fetchMock).not.toHaveBeenCalled();

    h.confirm.mockImplementation(async () => true);
    fireEvent.click(screen.getAllByRole("button", { name: "🚫 取消" })[0]);
    expect(await screen.findByText("出荷指示を取り消しました")).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/shipment-instructions/SI-1/cancel");
    expect(init.method).toBe("POST");
    expect(refetch).toHaveBeenCalled();
  });

  it("一括発行で1件もPDFが発行できなければ、件数と理由をエラーとして表示する", async () => {
    vi.mocked(issueReportPdfs).mockResolvedValueOnce({
      results: [{ id: "SI-1", success: false, message: "明細がありません" }],
    } as unknown as Awaited<ReturnType<typeof issueReportPdfs>>);
    render(<ShipmentInstructionPanel />);
    fireEvent.click(rowCheckboxes()[0]);
    expect(screen.getByText("1件選択中")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "📄 選択した指示書を一括発行・送信(1件)" }));

    expect(await screen.findByText(/1件中0件のPDFを発行しました。明細がありません/)).toBeTruthy();
    expect(issueReportPdfs).toHaveBeenCalledWith(
      "/api/shipment-instructions",
      ["SI-1"],
      expect.objectContaining({ defaultErrorMessage: "一括PDF発行・送信に失敗しました" }),
    );
  });

  it("編集入口(initialEditTarget)があれば修正再申請の表示になり、管理番号の入力欄は出さない", () => {
    render(
      <ShipmentInstructionPanel
        initialEditTarget={{
          headerId: "SI-2",
          partnerId: "CUS-2",
          warehouseId: "WH-1",
          instructedShipDate: "2026-11-26",
          memo: null,
          items: [],
        } as unknown as ShipmentInstructionEditTarget}
      />,
    );
    expect(screen.getByText(/出荷指示\[SI-2/)).toBeTruthy();
    expect(screen.queryByText(/管理番号\(任意/)).toBeNull();
    expect(screen.getByRole("button", { name: "編集をキャンセル" })).toBeTruthy();
  });
});
