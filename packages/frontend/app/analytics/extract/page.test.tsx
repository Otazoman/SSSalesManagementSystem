import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

const mockUsePagePermissions = vi.fn();
vi.mock("../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => mockUsePagePermissions(),
}));

async function importPage() {
  const mod = await import("./page");
  return mod.default;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const previewBody = {
  type: "sales_invoices",
  columns: [
    { key: "documentId", label: "伝票番号" },
    { key: "amount", label: "金額" },
  ],
  rows: [
    { documentId: "SI-1", amount: 1200 },
    { documentId: "SI-2", amount: null },
  ],
  totalCount: 150,
  previewLimit: 100,
};

beforeEach(() => {
  mockUsePagePermissions.mockReturnValue({ canRead: true, loading: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("AnalyticsExtractPage", () => {
  it("閲覧の権限が無ければ、権限の案内を出す", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: false, loading: false });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeInTheDocument();
  });

  it("抽出すると、条件をクエリにして呼び、先頭の行と総件数を出す", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("/api/analytics/extract?")) return jsonResponse(previewBody);
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });

    fireEvent.click(screen.getByRole("button", { name: /抽出する/ }));

    await waitFor(() => expect(screen.getByText(/全 150 行のうち、先頭 2 行を表示/)).toBeInTheDocument());
    expect(screen.getByText("SI-1")).toBeInTheDocument();
    expect(screen.getByText("1,200")).toBeInTheDocument();
    const extractCall = fetchMock.mock.calls.find(([url]) => String(url).startsWith("/api/analytics/extract?"));
    expect(extractCall?.[0]).toBe("/api/analytics/extract?type=sales_invoices");
  });

  it("CSV の上限を超えた時は、サーバーの文言を出す", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("/api/analytics/extract/csv-download")) {
        return jsonResponse({ success: false, message: "件数が多すぎます。条件を絞ってください(上限 10,000 行)" }, 400);
      }
      if (url.startsWith("/api/analytics/extract?")) return jsonResponse(previewBody);
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });

    // CSV は抽出の結果が 1 件以上ある時だけ押せるため、先に抽出する
    fireEvent.click(screen.getByRole("button", { name: /抽出する/ }));
    await waitFor(() => expect(screen.getByText(/全 150 行のうち/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /CSVをダウンロード/ }));

    await waitFor(() =>
      expect(screen.getByText("件数が多すぎます。条件を絞ってください(上限 10,000 行)")).toBeInTheDocument(),
    );
  });

  it("CSV ダウンロードは、抽出の前と、件数が 0 件の時は押せない", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("/api/analytics/extract?")) return jsonResponse({ ...previewBody, rows: [], totalCount: 0 });
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });

    const csvButton = () => screen.getByRole("button", { name: /CSVをダウンロード/ }) as HTMLButtonElement;
    expect(csvButton().disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /抽出する/ }));
    expect(await screen.findByText("条件に合うデータはありません。")).toBeInTheDocument();
    expect(csvButton().disabled).toBe(true);
  });

  it("件数が 1 件以上の抽出の後は、CSV ダウンロードを押せる", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.startsWith("/api/analytics/extract?") ? jsonResponse(previewBody) : jsonResponse([]))));
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: /抽出する/ }));
    await waitFor(() => expect(screen.getByText(/全 150 行のうち、先頭 2 行を表示/)).toBeInTheDocument());
    expect((screen.getByRole("button", { name: /CSVをダウンロード/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("抽出の後に条件を変えると、結果と CSV ボタンの有効が消える", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.startsWith("/api/analytics/extract?") ? jsonResponse(previewBody) : jsonResponse([]))));
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: /抽出する/ }));
    await waitFor(() => expect(screen.getByText("SI-1")).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText("期間の開始日"), { target: { value: "2026-04-01" } });

    expect(screen.queryByText("SI-1")).toBeNull();
    expect((screen.getByRole("button", { name: /CSVをダウンロード/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("抽出の応答が返る前に条件を変えたら、古い条件の結果は出さない", async () => {
    let resolveExtract: (res: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (url: string) =>
          url.startsWith("/api/analytics/extract?")
            ? new Promise<Response>((resolve) => (resolveExtract = resolve))
            : Promise.resolve(jsonResponse([])),
      ),
    );
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: /抽出する/ }));
    fireEvent.change(screen.getByLabelText("期間の開始日"), { target: { value: "2026-04-01" } });

    resolveExtract(jsonResponse(previewBody));
    await waitFor(() => expect(screen.getByRole("button", { name: /抽出する/ })).not.toHaveProperty("disabled", true));
    expect(screen.queryByText("SI-1")).toBeNull();
    expect((screen.getByRole("button", { name: /CSVをダウンロード/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("条件をクリアで、条件を初期値に戻し、結果・メッセージ・エラーを消す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/analytics/extract?")) return jsonResponse(previewBody);
        return jsonResponse([]);
      }),
    );
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.change(screen.getByLabelText("種類"), { target: { value: "billing" } });
    fireEvent.change(screen.getByLabelText("期間の開始日"), { target: { value: "2026-04-01" } });
    fireEvent.click(screen.getByRole("button", { name: /抽出する/ }));
    await waitFor(() => expect(screen.getByText("SI-1")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));

    expect((screen.getByLabelText("種類") as HTMLSelectElement).value).toBe("sales_invoices");
    expect((screen.getByLabelText("期間の開始日") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText("SI-1")).toBeNull();
    expect(screen.getByText(/条件を指定して「抽出する」を押すと/)).toBeInTheDocument();
    expect((screen.getByRole("button", { name: /CSVをダウンロード/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
