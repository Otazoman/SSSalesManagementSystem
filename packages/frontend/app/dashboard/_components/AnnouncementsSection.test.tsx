// TSK-019: AnnouncementsSection のテスト(お知らせの取得・重要表示・0件と取得失敗時の表示)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render as rtlRender, screen } from "@testing-library/react";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";

const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui, { wrapper: SwrTestWrapper });

const mockApiFetch = vi.fn();
vi.mock("../../_shared/hooks/use-api-fetch", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

vi.mock("../../_shared/ui/RichHtml", () => ({
  RichHtml: ({ html }: { html: string }) => <div data-testid="rich-html">{html}</div>,
}));

async function importSection() {
  const mod = await import("./AnnouncementsSection");
  return mod.AnnouncementsSection;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("AnnouncementsSection", () => {
  it("公開中のお知らせを取得し、掲載日をスラッシュ区切りで表示する", async () => {
    mockApiFetch.mockResolvedValue([
      { id: "A-1", title: "停止のお知らせ", body: "", publishDate: "2026-09-01", isImportant: false },
    ]);
    const AnnouncementsSection = await importSection();

    render(<AnnouncementsSection />);

    expect(await screen.findByText("停止のお知らせ")).toBeInTheDocument();
    expect(screen.getByText("2026/09/01")).toBeInTheDocument();
    expect(mockApiFetch).toHaveBeenCalledWith("/api/announcements/active");
  });

  it("isImportantのお知らせには「重要」バッジを付ける", async () => {
    mockApiFetch.mockResolvedValue([
      { id: "A-1", title: "重要な連絡", body: "", publishDate: "2026-09-01", isImportant: true },
      { id: "A-2", title: "通常の連絡", body: "", publishDate: "2026-09-02", isImportant: false },
    ]);
    const AnnouncementsSection = await importSection();

    render(<AnnouncementsSection />);

    await screen.findByText("重要な連絡");
    expect(screen.getAllByText("重要")).toHaveLength(1);
  });

  it("本文がある場合のみ本文を展開表示用に描画する", async () => {
    mockApiFetch.mockResolvedValue([
      { id: "A-1", title: "本文あり", body: "<p>本文です</p>", publishDate: "2026-09-01", isImportant: false },
      { id: "A-2", title: "本文なし", body: "", publishDate: "2026-09-02", isImportant: false },
    ]);
    const AnnouncementsSection = await importSection();

    render(<AnnouncementsSection />);

    await screen.findByText("本文あり");
    const bodies = screen.getAllByTestId("rich-html");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toHaveTextContent("本文です");
  });

  it("お知らせが0件のときは「現在お知らせはありません」を表示する", async () => {
    mockApiFetch.mockResolvedValue([]);
    const AnnouncementsSection = await importSection();

    render(<AnnouncementsSection />);

    expect(await screen.findByText("現在お知らせはありません")).toBeInTheDocument();
  });

  it("取得に失敗してもダッシュボードを壊さず、0件の表示にする", async () => {
    mockApiFetch.mockRejectedValue(new Error("network"));
    const AnnouncementsSection = await importSection();

    render(<AnnouncementsSection />);

    expect(await screen.findByText("現在お知らせはありません")).toBeInTheDocument();
    expect(screen.getByText("📢 システムからのお知らせ")).toBeInTheDocument();
  });
});
