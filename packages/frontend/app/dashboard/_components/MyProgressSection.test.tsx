// TSK-019: MyProgressSection のテスト(表示権限・社員番号の固定・続き案内の出し分け)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";

const mockUsePermissionContext = vi.fn();
vi.mock("../../_shared/app/permission-context", () => ({
  usePermissionContext: () => mockUsePermissionContext(),
}));

const mockUseProgress = vi.fn();
vi.mock("../../progress/_hooks/useProgress", () => ({
  useProgress: (...args: unknown[]) => mockUseProgress(...args),
}));

vi.mock("../../progress/_components/ProgressTable", () => ({
  ProgressTable: ({ rows }: { rows: unknown[] }) => <div data-testid="progress-table">{rows.length}件</div>,
}));

async function importSection() {
  const mod = await import("./MyProgressSection");
  return mod.MyProgressSection;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("MyProgressSection(表示条件)", () => {
  it("ユーザーが無い場合は何も描画しない", async () => {
    mockUsePermissionContext.mockReturnValue({ user: null });
    const MyProgressSection = await importSection();

    const { container } = render(<MyProgressSection />);

    expect(container).toBeEmptyDOMElement();
    expect(mockUseProgress).not.toHaveBeenCalled();
  });

  it("進捗確認の閲覧権限が無ければ何も描画しない", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "sales", permissions: [], employeeNumber: "EMP001" },
    });
    const MyProgressSection = await importSection();

    const { container } = render(<MyProgressSection />);

    expect(container).toBeEmptyDOMElement();
    expect(mockUseProgress).not.toHaveBeenCalled();
  });

  it("社員番号が無いユーザーは権限があっても何も描画しない", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "admin", permissions: [], employeeNumber: "" },
    });
    const MyProgressSection = await importSection();

    const { container } = render(<MyProgressSection />);

    expect(container).toBeEmptyDOMElement();
  });

  it("progress_overview:read 権限があれば、社員番号を固定して useProgress を呼ぶ", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "sales", permissions: ["progress_overview:read"], employeeNumber: "EMP001" },
    });
    mockUseProgress.mockReturnValue({ rows: [], hasMore: false, loading: false, error: "" });
    const MyProgressSection = await importSection();

    render(<MyProgressSection />);

    expect(mockUseProgress).toHaveBeenCalledWith(true, {
      fixedEmployeeNumber: "EMP001",
      defaultLimit: 10,
    });
    expect(screen.getByText("🧭 あなたの担当分の進捗")).toBeInTheDocument();
  });
});

describe("MyProgressSection(表示内容)", () => {
  it("読み込み中は読み込み表示を出し、一覧は描画しない", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "admin", permissions: [], employeeNumber: "EMP001" },
    });
    mockUseProgress.mockReturnValue({ rows: [], hasMore: false, loading: true, error: "" });
    const MyProgressSection = await importSection();

    render(<MyProgressSection />);

    expect(screen.getByText("読み込み中...")).toBeInTheDocument();
    expect(screen.queryByTestId("progress-table")).not.toBeInTheDocument();
  });

  it("読み込み完了後は一覧を描画し、続きがあれば案内を出す", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "admin", permissions: [], employeeNumber: "EMP001" },
    });
    mockUseProgress.mockReturnValue({
      rows: [{ id: "R-1" }, { id: "R-2" }],
      hasMore: true,
      loading: false,
      error: "",
    });
    const MyProgressSection = await importSection();

    render(<MyProgressSection />);

    expect(screen.getByTestId("progress-table")).toHaveTextContent("2件");
    expect(
      screen.getByText("進行中の案件を新しい順に2件表示しています。続きは進捗確認画面で確認できます。"),
    ).toBeInTheDocument();
  });

  it("続きが無ければ案内を出さない", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "admin", permissions: [], employeeNumber: "EMP001" },
    });
    mockUseProgress.mockReturnValue({ rows: [{ id: "R-1" }], hasMore: false, loading: false, error: "" });
    const MyProgressSection = await importSection();

    render(<MyProgressSection />);

    expect(screen.queryByText(/続きは進捗確認画面/)).not.toBeInTheDocument();
  });

  it("エラーがあればバナーに表示する", async () => {
    mockUsePermissionContext.mockReturnValue({
      user: { id: "U-1", roleId: "admin", permissions: [], employeeNumber: "EMP001" },
    });
    mockUseProgress.mockReturnValue({ rows: [], hasMore: false, loading: false, error: "進捗を取得できません" });
    const MyProgressSection = await importSection();

    render(<MyProgressSection />);

    expect(screen.getByText("進捗を取得できません")).toBeInTheDocument();
  });
});
