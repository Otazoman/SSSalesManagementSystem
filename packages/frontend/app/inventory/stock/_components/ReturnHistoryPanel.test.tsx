import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ReturnHistoryPanel } from "./ReturnHistoryPanel";
import type { ReturnRecord } from "../_types";

// TSK-019: ReturnHistoryPanel のテスト(方向の表示・差戻し時の修正再申請ボタンの権限と条件・CSVインポートの無効条件・CSV/再読込の動作)
// 権限・ページ設定・CSV・返品履歴の取得は差し替え、画面の組み立てと操作の条件を確かめる
const h = vi.hoisted(() => ({
  perms: {} as Record<string, unknown>,
  history: {} as Record<string, unknown>,
  download: vi.fn<(url: string) => Promise<void>>(async () => {}),
}));

vi.mock("../../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => h.perms,
}));
vi.mock("../_hooks/useReturnHistory", () => ({
  useReturnHistory: () => h.history,
}));
vi.mock("../../../_shared/hooks/use-pagination-setting", () => ({
  usePaginationSetting: () => ({ paginationEnabled: false }),
}));
vi.mock("../../../_shared/hooks/use-csv-download", () => ({
  useCsvDownload: () => ({ download: h.download }),
}));

const rows: ReturnRecord[] = [
  { approvalFlowId: null, currentApprovalLayer: 1,
    id: "RET-1",
    itemId: "ITEM-1",
    warehouseId: "WH-1",
    locationId: "LOC-1",
    lotNumber: "NONE",
    accountCode: "ACC-1",
    qualityStatus: "NORMAL",
    direction: "OUTBOUND",
    quantity: 3,
    returnReason: "破損",
    returnDate: "2026-11-20T00:00:00.000Z",
    status: "REMANDED",
    memo: null,
    createdBy: "E001",
    createdAt: "2026-11-20T00:00:00.000Z",
  },
  { approvalFlowId: null, currentApprovalLayer: 1,
    id: "RET-2",
    itemId: "ITEM-2",
    warehouseId: "WH-1",
    locationId: "LOC-2",
    lotNumber: "NONE",
    accountCode: "ACC-1",
    qualityStatus: "NORMAL",
    direction: "INBOUND",
    quantity: 1,
    returnReason: null,
    returnDate: "2026-11-21T00:00:00.000Z",
    status: "APPROVED",
    memo: null,
    createdBy: "E002",
    createdAt: "2026-11-21T00:00:00.000Z",
  },
];

function makeHistory(overrides: Record<string, unknown> = {}) {
  return {
    baseUrl: "/api/stock-returns",
    csvDownloadUrl: "/api/stock-returns/csv-download",
    returns: rows,
    users: [],
    items: [],
    warehouses: [],
    locations: [],
    direction: "",
    setDirection: vi.fn(),
    dateFrom: "",
    setDateFrom: vi.fn(),
    dateTo: "",
    setDateTo: vi.fn(),
    createdBy: "",
    setCreatedBy: vi.fn(),
    itemId: "",
    setItemId: vi.fn(),
    warehouseId: "",
    setWarehouseId: vi.fn(),
    locationId: "",
    setLocationId: vi.fn(),
    status: "",
    setStatus: vi.fn(),
    clearFilters: vi.fn(),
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
  h.perms = { isReturnWfEnabled: false, canCreate: true, canUpdate: true };
  h.history = makeHistory();
  h.download.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ReturnHistoryPanel", () => {
  it("方向を日本語の表示にして、返品理由と該当件数を出す", () => {
    render(<ReturnHistoryPanel />);
    // 方向の選択肢と表の両方に同じ文言があるため、表のセルで確かめる
    expect(screen.getByRole("cell", { name: "仕入先へ返品" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "得意先から返品" })).toBeTruthy();
    expect(screen.getByText("破損")).toBeTruthy();
    expect(screen.getByRole("cell", { name: "-" })).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
  });

  it("修正して再申請は差戻し(REMANDED)の行にだけ出し、押すと行の内容を onEdit に渡す", () => {
    const onEdit = vi.fn();
    render(<ReturnHistoryPanel onEdit={onEdit} />);
    const buttons = screen.getAllByRole("button", { name: "✏️ 修正して再申請" });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onEdit).toHaveBeenCalledWith("RET-1", rows[0]);
  });

  it("更新権限が無い時、または onEdit が無い時は修正再申請ボタンを出さない", () => {
    const { unmount } = render(<ReturnHistoryPanel onEdit={vi.fn()} />);
    unmount();
    h.perms = { ...h.perms, canUpdate: false };
    const { unmount: unmount2 } = render(<ReturnHistoryPanel onEdit={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "✏️ 修正して再申請" })).toBeNull();
    unmount2();

    h.perms = { ...h.perms, canUpdate: true };
    render(<ReturnHistoryPanel />);
    expect(screen.queryByRole("button", { name: "✏️ 修正して再申請" })).toBeNull();
  });

  it("登録権限が無い時はCSVインポートを無効にし、理由を title で示す", () => {
    h.perms = { ...h.perms, canCreate: false };
    render(<ReturnHistoryPanel />);
    const button = screen.getByRole("button", { name: "📤 CSVインポート" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("登録する権限が無いため、CSVインポートは利用できません");
  });

  it("承認機能が有効な時もCSVインポートは押せ、承認申請中で取り込む旨を表示する", () => {
    h.perms = { ...h.perms, isReturnWfEnabled: true };
    render(<ReturnHistoryPanel />);
    const button = screen.getByRole("button", { name: "📤 CSVインポート" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(screen.getByText("承認機能が有効なため、CSV の伝票は承認申請中で取り込みます。承認されると在庫に反映されます")).toBeInTheDocument();
  });

  it("CSVダウンロードは現在の条件つきのURL(csvDownloadUrl)で実行する", () => {
    render(<ReturnHistoryPanel />);
    fireEvent.click(screen.getByRole("button", { name: "📥 CSVダウンロード" }));
    expect(h.download).toHaveBeenCalledWith("/api/stock-returns/csv-download");
  });

  it("再読込ボタンで返品履歴を取り直し、方向の変更は setDirection に渡す", () => {
    const setDirection = vi.fn();
    h.history = makeHistory({ setDirection });
    const refetch = (h.history as { refetch: () => Promise<void> }).refetch;
    render(<ReturnHistoryPanel />);
    fireEvent.click(screen.getByRole("button", { name: "🔄 再読込" }));
    expect(refetch).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "INBOUND" } });
    expect(setDirection).toHaveBeenCalledWith("INBOUND");
  });
});
