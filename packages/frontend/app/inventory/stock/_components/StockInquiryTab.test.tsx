import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { StockInquiryTab } from "./StockInquiryTab";
import type { StockRecord } from "../_types";

// TSK-019: StockInquiryTab のテスト(作成権限による操作ボタンの出し分け・各モーダルの起動・編集入口の初期表示・再読込とCSVの送信条件)
// 在庫照会の取得(useStockInquiry)・CSV・ページ設定・検索欄・輸送中セクションは差し替え、タブ自身の組み立てを確かめる
const h = vi.hoisted(() => ({
  inquiry: {} as Record<string, unknown>,
  download: vi.fn<(url: string) => Promise<void>>(async () => {}),
}));

vi.mock("../_hooks/useStockInquiry", () => ({
  useStockInquiry: () => h.inquiry,
}));
vi.mock("../../../_shared/hooks/use-csv-download", () => ({
  useCsvDownload: () => ({ download: h.download }),
}));
vi.mock("../../../_shared/hooks/use-pagination-setting", () => ({
  usePaginationSetting: () => ({ paginationEnabled: false }),
}));
vi.mock("./StockSearchPanel", () => ({ StockSearchPanel: () => null }));
vi.mock("./transfers/InTransitStockSection", () => ({ InTransitStockSection: () => null }));

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const stock: StockRecord = {
  id: "S1",
  itemId: "ITEM-1",
  itemName: "ボルトA",
  warehouseId: "WH-1",
  warehouseName: "本社倉庫",
  locationId: "LOC-1",
  locationName: "A-01",
  lotNumber: "NONE",
  accountCode: "ACC-1",
  qualityStatus: "NORMAL",
  quantity: 10,
  updatedAt: "2026-11-01T00:00:00.000Z",
};

function makeInquiry(overrides: Record<string, unknown> = {}) {
  return {
    warehouses: [],
    locations: [],
    products: [],
    masterError: "",
    warehouseId: "WH-1",
    setWarehouseId: vi.fn(),
    locationId: "",
    setLocationId: vi.fn(),
    itemId: "",
    setItemId: vi.fn(),
    qualityStatus: "",
    setQualityStatus: vi.fn(),
    clearFilters: vi.fn(),
    stocks: [stock],
    page: 1,
    setPage: vi.fn(),
    limit: 50,
    setLimit: vi.fn(),
    total: 1,
    totalPages: 1,
    loading: false,
    refetch: vi.fn(async () => {}),
    sortBy: null,
    sortDirection: "asc",
    sortKeys: [],
    setSort: vi.fn(),
    ...overrides,
  };
}

const baseProps = {
  enabled: true,
  canCreate: true,
  isDamageWfEnabled: false,
  isReturnWfEnabled: false,
  isDisposalWfEnabled: false,
};

beforeEach(() => {
  h.inquiry = makeInquiry();
  h.download.mockClear();
  vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => json([])));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("StockInquiryTab", () => {
  it("該当件数を表示する", () => {
    h.inquiry = makeInquiry({ total: 42 });
    render(<StockInquiryTab {...baseProps} />);
    expect(screen.getByText("42")).toBeTruthy();
  });

  it("作成権限が無い時は品質区分変更・返品・廃棄のボタンを出さず、引当確認だけ出す", () => {
    render(<StockInquiryTab {...baseProps} canCreate={false} />);
    expect(screen.queryByRole("button", { name: "🔴 品質区分変更" })).toBeNull();
    expect(screen.queryByRole("button", { name: "↩️ 返品" })).toBeNull();
    expect(screen.queryByRole("button", { name: "🗑️ 廃棄" })).toBeNull();
    expect(screen.getByRole("button", { name: "🔒 引当確認" })).toBeTruthy();
  });

  it("品質区分変更ボタンを押すと新規作成の品質区分変更モーダルが開く", () => {
    render(<StockInquiryTab {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: "🔴 品質区分変更" }));
    expect(screen.getByText("🔴 品質区分変更", { selector: "h4" })).toBeTruthy();
    expect(screen.getByText(/在庫残数: 10|残数: 10/)).toBeTruthy();
  });

  it("編集入口(initialReclassifyEditTarget)があれば修正再申請モードで最初から開き、閉じると onEditConsumed を呼ぶ", async () => {
    const onEditConsumed = vi.fn();
    render(
      <StockInquiryTab
        {...baseProps}
        initialReclassifyEditTarget={{
          reclassificationId: "RC-1",
          record: { currentApprovalLayer: 1, approvalFlowId: null,
            id: "RC-1",
            itemId: "ITEM-1",
            warehouseId: "WH-1",
            locationId: "LOC-1",
            lotNumber: "NONE",
            accountCode: "ACC-1",
            fromQualityStatus: "NORMAL",
            toQualityStatus: "DAMAGED",
            quantity: 2,
            status: "REJECTED",
            memo: null,
            createdBy: "E001",
            createdAt: "2026-11-20T00:00:00.000Z",
          },
        }}
        onEditConsumed={onEditConsumed}
      />,
    );
    expect(screen.getByText("✏️ 品質区分変更の修正・再申請")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    // 閉じる操作は未保存の確認(非同期)を経由するため、完了を待つ
    await waitFor(() => expect(onEditConsumed).toHaveBeenCalled());
    expect(screen.queryByText("✏️ 品質区分変更の修正・再申請")).toBeNull();
  });

  it("再読込ボタンで在庫照会を取り直す", () => {
    const refetch = vi.fn(async () => {});
    h.inquiry = makeInquiry({ refetch });
    render(<StockInquiryTab {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: "🔄 再読込" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("在庫表CSVは現在の絞り込み条件をクエリにして送る", async () => {
    h.inquiry = makeInquiry({ warehouseId: "WH-1", locationId: "", itemId: "ITEM-1", qualityStatus: "DAMAGED" });
    render(<StockInquiryTab {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: "📊 在庫表CSV" }));
    await waitFor(() => expect(h.download).toHaveBeenCalledTimes(1));
    expect(h.download.mock.calls[0][0]).toBe(
      "/api/stocks/csv-download?warehouseId=WH-1&itemId=ITEM-1&qualityStatus=DAMAGED",
    );
  });

  it("引当確認ボタンで引当中の受注モーダルが開く", async () => {
    render(<StockInquiryTab {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: "🔒 引当確認" }));
    expect(await screen.findByText("🔒 引当中の受注 (ボルトA)")).toBeTruthy();
  });
});
