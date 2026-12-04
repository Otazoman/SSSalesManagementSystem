// TSK-019: MyPendingApprovalsSection のテスト(表示権限の判定・承認待ち取得の条件・一覧と残件案内)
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
  const mod = await import("./MyPendingApprovalsSection");
  return mod.MyPendingApprovalsSection;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("MyPendingApprovalsSection", () => {
  it("ユーザーが無い場合は何も描画しない", async () => {
    mockUsePermissionContext.mockReturnValue({ user: null });
    const MyPendingApprovalsSection = await importSection();

    const { container } = render(<MyPendingApprovalsSection />);

    expect(container).toBeEmptyDOMElement();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("承認タスクの閲覧権限が無ければ何も描画しない", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "sales", permissions: ["wf_histories:read"] },
    });
    const MyPendingApprovalsSection = await importSection();

    const { container } = render(<MyPendingApprovalsSection />);

    expect(container).toBeEmptyDOMElement();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("wf_tasks:menu 権限があれば表示し、自分の承認待ち(my-pending)を件数付きで取得する", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "sales", permissions: ["wf_tasks:menu"] },
    });
    mockApiFetch.mockResolvedValue({ data: [], pagination: { total: 0 } });
    const MyPendingApprovalsSection = await importSection();

    render(<MyPendingApprovalsSection />);

    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    const url = String(mockApiFetch.mock.calls[0][0]);
    expect(url).toContain("/api/workflow-tasks/my-pending?");
    expect(url).toContain("userId=U-1");
    expect(url).toContain("page=1");
    expect(url).toContain("limit=10");
    expect(screen.getByText("✅ あなたの承認待ち案件")).toBeInTheDocument();
  });

  it("承認待ちが0件のときは案内文を表示する", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "admin", permissions: [] },
    });
    mockApiFetch.mockResolvedValue({ data: [], pagination: { total: 0 } });
    const MyPendingApprovalsSection = await importSection();

    render(<MyPendingApprovalsSection />);

    expect(await screen.findByText("承認待ちの案件はありません")).toBeInTheDocument();
  });

  it("一覧に対象名・承認段階・申請者を表示する", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "admin", permissions: [] },
    });
    mockApiFetch.mockResolvedValue({
      data: [
        {
          logId: "L-1",
          targetName: "見積A",
          requestType: "見積",
          layer: 2,
          applicantId: "EMP002",
          createdAt: "2026-09-09T00:00:00.000Z",
        },
      ],
      pagination: { total: 1 },
    });
    const MyPendingApprovalsSection = await importSection();

    render(<MyPendingApprovalsSection />);

    expect(await screen.findByText("見積A")).toBeInTheDocument();
    expect(screen.getByText("第2承認")).toBeInTheDocument();
    expect(screen.getByText("EMP002")).toBeInTheDocument();
  });

  it("総件数が表示件数より多いときは承認タスク管理画面への案内を出す", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "admin", permissions: [] },
    });
    mockApiFetch.mockResolvedValue({
      data: [
        {
          logId: "L-1",
          targetName: "見積A",
          requestType: "見積",
          layer: 1,
          applicantId: "EMP002",
          createdAt: "2026-09-09T00:00:00.000Z",
        },
      ],
      pagination: { total: 5 },
    });
    const MyPendingApprovalsSection = await importSection();

    render(<MyPendingApprovalsSection />);

    expect(
      await screen.findByText("全5件のうち、1件を表示しています。残りは承認タスク管理画面で確認できます。"),
    ).toBeInTheDocument();
  });

  it("取得に失敗したらエラーを表示する", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "admin", permissions: [] },
    });
    mockApiFetch.mockRejectedValue(new Error("取得できません"));
    const MyPendingApprovalsSection = await importSection();

    render(<MyPendingApprovalsSection />);

    expect(await screen.findByText("取得できません")).toBeInTheDocument();
  });
});
