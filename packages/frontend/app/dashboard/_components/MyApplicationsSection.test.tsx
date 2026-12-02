// TSK-019: MyApplicationsSection のテスト(表示権限の判定・自分の申請の取得条件・一覧の状態表示)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render as rtlRender, screen, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";

const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui, { wrapper: SwrTestWrapper });

const mockUsePermissionContext = vi.fn();
vi.mock("../../_shared/app/permission-context", () => ({
  usePermissionContext: () => mockUsePermissionContext(),
}));

const mockApiFetch = vi.fn();
vi.mock("../../_shared/hooks/use-api-fetch", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

async function importSection() {
  const mod = await import("./MyApplicationsSection");
  return mod.MyApplicationsSection;
}

function userWith(overrides: Record<string, unknown> = {}) {
  return {
    user: {
      id: "U-1",
      roleId: "sales",
      permissions: [] as string[],
      employeeNumber: "EMP001",
      ...overrides,
    },
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("MyApplicationsSection(表示条件)", () => {
  it("ユーザーが無い場合は何も描画しない", async () => {
    mockUsePermissionContext.mockReturnValue({ user: null });
    const MyApplicationsSection = await importSection();

    const { container } = render(<MyApplicationsSection />);

    expect(container).toBeEmptyDOMElement();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("申請履歴の閲覧権限が無い一般ロールは何も描画せず、APIも呼ばない", async () => {
    mockUsePermissionContext.mockReturnValue(userWith({ permissions: ["wf_tasks:read"] }));
    const MyApplicationsSection = await importSection();

    const { container } = render(<MyApplicationsSection />);

    expect(container).toBeEmptyDOMElement();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("wf_histories:read 権限があれば表示し、申請者=自分・要対応(ACTIVE_TASKS)で取得する", async () => {
    mockUsePermissionContext.mockReturnValue(userWith({ permissions: ["wf_histories:read"] }));
    mockApiFetch.mockResolvedValue({ data: [], pagination: { total: 0 } });
    const MyApplicationsSection = await importSection();

    render(<MyApplicationsSection />);

    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    const url = String(mockApiFetch.mock.calls[0][0]);
    expect(url).toContain("/api/workflow-tasks/history?");
    expect(url).toContain("applicantId=U-1");
    expect(url).toContain("status=ACTIVE_TASKS");
    expect(url).toContain("limit=10");
    expect(screen.getByText("📋 あなたの申請(承認待ち・差戻し)")).toBeInTheDocument();
  });

  it("roleIdがadminなら権限配列が無くても表示する", async () => {
    mockUsePermissionContext.mockReturnValue(userWith({ roleId: "admin" }));
    mockApiFetch.mockResolvedValue({ data: [], pagination: { total: 0 } });
    const MyApplicationsSection = await importSection();

    render(<MyApplicationsSection />);

    expect(screen.getByText("📋 あなたの申請(承認待ち・差戻し)")).toBeInTheDocument();
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
  });
});

describe("MyApplicationsSection(一覧)", () => {
  it("ステータスを日本語ラベルに変換し、承認ステップを表示する", async () => {
    mockUsePermissionContext.mockReturnValue(userWith({ roleId: "admin" }));
    mockApiFetch.mockResolvedValue({
      data: [
        { logId: "L-1", targetName: "見積A", requestType: "見積", status: "PENDING", layer: 1 },
        { logId: "L-2", targetName: "受注B", requestType: "受注", status: "REMANDED", layer: 2 },
      ],
      pagination: { total: 2 },
    });
    const MyApplicationsSection = await importSection();

    render(<MyApplicationsSection />);

    expect(await screen.findByText("承認待ち")).toBeInTheDocument();
    expect(screen.getByText("差戻し(要修正)")).toBeInTheDocument();
    expect(screen.getByText("第1承認")).toBeInTheDocument();
    expect(screen.getByText("第2承認")).toBeInTheDocument();
  });

  it("想定外のステータスはそのままのコードを表示する", async () => {
    mockUsePermissionContext.mockReturnValue(userWith({ roleId: "admin" }));
    mockApiFetch.mockResolvedValue({
      data: [{ logId: "L-3", targetName: "X", requestType: "見積", status: "UNKNOWN_X", layer: 1 }],
      pagination: { total: 1 },
    });
    const MyApplicationsSection = await importSection();

    render(<MyApplicationsSection />);

    expect(await screen.findByText("UNKNOWN_X")).toBeInTheDocument();
  });

  it("対象が0件のときは案内文を表示する", async () => {
    mockUsePermissionContext.mockReturnValue(userWith({ roleId: "admin" }));
    mockApiFetch.mockResolvedValue({ data: [], pagination: { total: 0 } });
    const MyApplicationsSection = await importSection();

    render(<MyApplicationsSection />);

    expect(
      await screen.findByText("承認待ち・差戻し中のあなたの申請はありません"),
    ).toBeInTheDocument();
  });

  it("総件数が表示件数より多いときは残件数の案内を出す", async () => {
    mockUsePermissionContext.mockReturnValue(userWith({ roleId: "admin" }));
    mockApiFetch.mockResolvedValue({
      data: [{ logId: "L-1", targetName: "見積A", requestType: "見積", status: "PENDING", layer: 1 }],
      pagination: { total: 12 },
    });
    const MyApplicationsSection = await importSection();

    render(<MyApplicationsSection />);

    expect(
      await screen.findByText("全12件のうち、1件を表示しています。残りは申請履歴・進捗一覧画面で確認できます。"),
    ).toBeInTheDocument();
  });

  it("取得に失敗したらエラーを表示する", async () => {
    mockUsePermissionContext.mockReturnValue(userWith({ roleId: "admin" }));
    mockApiFetch.mockRejectedValue(new Error("通信エラーです"));
    const MyApplicationsSection = await importSection();

    render(<MyApplicationsSection />);

    expect(await screen.findByText("通信エラーです")).toBeInTheDocument();
  });
});
