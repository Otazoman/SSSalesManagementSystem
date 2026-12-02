import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AcceptanceInspectionPanel } from "./AcceptanceInspectionPanel";
import {
  issueReportPdf,
  bulkSendWithIssuedPdf,
} from "../../../_shared/report-pdf/issue-report-pdf";

// TSK-019: AcceptanceInspectionPanel のテスト(承認済みの行だけ発行・送信を出す・未発行時の最新版エラー・一括送信の選択と確認・更新権限による無効化)
// 履歴の取得・権限・確認ダイアログ・PDF発行は差し替え、画面の条件分岐と操作の送信内容を確かめる
const h = vi.hoisted(() => ({
  perms: { canUpdate: true } as { canUpdate: boolean },
  history: {} as Record<string, unknown>,
  confirm: vi.fn<(message: string) => Promise<boolean>>(async () => true),
}));

vi.mock("../../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => h.perms,
}));
vi.mock("../_hooks/useInventoryHistory", () => ({
  useInventoryHistory: () => h.history,
}));
vi.mock("../../../_shared/hooks/use-pagination-setting", () => ({
  usePaginationSetting: () => ({ paginationEnabled: false }),
}));
vi.mock("../../../_shared/hooks/use-confirm", () => ({
  useConfirm: () => h.confirm,
}));
vi.mock("../../../_shared/report-pdf/issue-report-pdf", () => ({
  issueReportPdf: vi.fn(async () => ({ message: "検収書PDFを生成しました" })),
  sendWithIssuedPdf: vi.fn(async () => ({ message: "個別送信を予約しました" })),
  bulkSendWithIssuedPdf: vi.fn(async () => ({ message: "一括送信を予約しました" })),
}));

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const headers = [
  {
    id: "RC-1",
    receivedDate: "2026-11-20T00:00:00.000Z",
    supplierInvoiceNumber: null,
    status: "APPROVED",
    memo: null,
    createdBy: "E001",
    createdAt: "2026-11-20T00:00:00.000Z",
    partnerId: "SUP-1",
    orderId: "PO-1",
    sourceWarehouseId: null,
  },
  {
    id: "RC-2",
    receivedDate: "2026-11-21T00:00:00.000Z",
    supplierInvoiceNumber: null,
    status: "UNAPPROVED",
    memo: null,
    createdBy: "E002",
    createdAt: "2026-11-21T00:00:00.000Z",
    partnerId: null,
    orderId: null,
    sourceWarehouseId: null,
  },
];

function makeHistory(overrides: Record<string, unknown> = {}) {
  return {
    headers,
    partners: [{ id: "SUP-1", name: "仕入先A" }],
    users: [],
    warehouses: [],
    locations: [],
    dateFrom: "",
    setDateFrom: vi.fn(),
    dateTo: "",
    setDateTo: vi.fn(),
    partnerId: "",
    setPartnerId: vi.fn(),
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
    detailError: "",
    ...overrides,
  };
}

beforeEach(() => {
  h.perms = { canUpdate: true };
  h.history = makeHistory();
  h.confirm.mockClear();
  h.confirm.mockImplementation(async () => true);
  vi.mocked(issueReportPdf).mockClear();
  vi.mocked(bulkSendWithIssuedPdf).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AcceptanceInspectionPanel", () => {
  it("承認済みの入庫だけ 発行・最新版・送信 の操作を出し、それ以外は「-」を出す", () => {
    render(<AcceptanceInspectionPanel />);
    expect(screen.getAllByRole("button", { name: "📄 検収書発行" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "📥 最新版" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "✉️ 送信" })).toBeTruthy();
    // 未承認の行は操作列・発注番号が「-」になる
    expect(screen.getAllByRole("cell", { name: "-" }).length).toBeGreaterThan(0);
  });

  it("発注番号は元の発注へのリンクになる", () => {
    render(<AcceptanceInspectionPanel />);
    const link = screen.getByRole("link", { name: "🔗 PO-1" });
    expect(link.getAttribute("href")).toBe("/purchase/orders?editId=PO-1");
  });

  it("発行ボタンは在庫の検収書PDF発行を呼び、結果のメッセージを表示する", async () => {
    render(<AcceptanceInspectionPanel />);
    fireEvent.click(screen.getByRole("button", { name: "📄 検収書発行" }));
    expect(await screen.findByText("検収書PDFを生成しました")).toBeTruthy();
    expect(issueReportPdf).toHaveBeenCalledWith(
      "/api/stock-receipts",
      "RC-1",
      expect.objectContaining({ defaultErrorMessage: "検収書PDFの生成に失敗しました" }),
    );
  });

  it("最新版をダウンロードしようとしてPDFが一つも無いと、先に発行を促すエラーを出す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<FetchFn>(async () => json({ id: "RC-1", attachments: [{ id: "A1", fileType: "EXCEL", uploadedAt: "2026-11-20T00:00:00.000Z" }] })),
    );
    const openSpy = vi.fn();
    vi.stubGlobal("open", openSpy);
    render(<AcceptanceInspectionPanel />);
    fireEvent.click(screen.getByRole("button", { name: "📥 最新版" }));
    expect(
      await screen.findByText("この入庫にはまだ検収書PDFが発行されていません。先に「発行」を押してください。"),
    ).toBeTruthy();
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("選択が無いと一括送信は押せず、行を選ぶと件数つきで押せる", async () => {
    render(<AcceptanceInspectionPanel />);
    const bulk = screen.getByRole("button", { name: "選択したデータをメール一括送信 (0件) 📧" }) as HTMLButtonElement;
    expect(bulk.disabled).toBe(true);

    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    const bulkAfter = screen.getByRole("button", { name: "選択したデータをメール一括送信 (1件) 📧" }) as HTMLButtonElement;
    expect(bulkAfter.disabled).toBe(false);

    fireEvent.click(bulkAfter);
    await waitFor(() => expect(bulkSendWithIssuedPdf).toHaveBeenCalledTimes(1));
    expect(vi.mocked(bulkSendWithIssuedPdf).mock.calls[0][0]).toBe("/api/stock-receipts");
    expect(vi.mocked(bulkSendWithIssuedPdf).mock.calls[0][1]).toEqual(["RC-1"]);
    expect(await screen.findByText("一括送信を予約しました")).toBeTruthy();
  });

  it("確認で「いいえ」を選ぶと一括送信しない", async () => {
    h.confirm.mockImplementation(async () => false);
    render(<AcceptanceInspectionPanel />);
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.click(screen.getByRole("button", { name: "選択したデータをメール一括送信 (1件) 📧" }));
    await waitFor(() => expect(h.confirm).toHaveBeenCalled());
    expect(bulkSendWithIssuedPdf).not.toHaveBeenCalled();
  });

  it("更新権限が無いと、チェックボックスと操作ボタンを無効にする", () => {
    h.perms = { canUpdate: false };
    render(<AcceptanceInspectionPanel />);
    const checkboxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(checkboxes[0].disabled).toBe(true);
    expect((screen.getByRole("button", { name: "📄 検収書発行" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "✉️ 送信" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("送信先が「a@」「a @b」のように形式が不正なら、送信できず、確認も送信も行わない", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith("/api/partner-contacts")) return json([]);
      return json({});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<AcceptanceInspectionPanel />);
    fireEvent.click(screen.getByRole("button", { name: "✉️ 送信" }));
    await screen.findByText("✉️ 検収書の個別メール送信");
    const input = screen.getByPlaceholderText("example@supplier.com");

    for (const bad of ["a@", "a @b"]) {
      fireEvent.change(input, { target: { value: bad } });
      expect(screen.getByText("有効な送信先メールアドレスを入力してください")).toBeTruthy();
      expect((screen.getByRole("button", { name: "送信" }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(h.confirm).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("send-email"))).toBe(false);
  });

  it("送信ボタンで検収書の個別メール送信モーダルを開く", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith("/api/partner-contacts")) return json([]);
      return json({});
    }));
    render(<AcceptanceInspectionPanel />);
    fireEvent.click(screen.getByRole("button", { name: "✉️ 送信" }));
    expect(await screen.findByText("✉️ 検収書の個別メール送信")).toBeTruthy();
    expect(screen.getByDisplayValue("RC-1")).toBeTruthy();
  });
});
