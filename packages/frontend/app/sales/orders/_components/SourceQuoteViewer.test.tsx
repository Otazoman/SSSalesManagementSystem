import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import type { ReactElement } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SourceQuoteViewer } from "./SourceQuoteViewer";
import { issueReportPdf } from "../../../_shared/report-pdf/issue-report-pdf";

// TSK-019: SourceQuoteViewer のテスト(元の見積の PDF を最新の版で表示・未生成時の生成の確認・閲覧専用の表示)

const renderWithSwr = (ui: ReactElement) => render(ui, { wrapper: SwrTestWrapper });

vi.mock("../../../_shared/report-pdf/issue-report-pdf", () => ({
  issueReportPdf: vi.fn(async () => {}),
}));

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(issueReportPdf).mockClear();
});

describe("SourceQuoteViewer: PDFの表示", () => {
  it("PDF の添付が複数あれば、最後に上げた PDF をプレビューする", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({
          id: "QT-1-1",
          attachments: [
            { id: "A-OLD", fileName: "old.pdf", storageType: "R2", attachmentR2Path: "p/old", fileType: "PDF", uploadedAt: "2026-09-01" },
            { id: "A-NEW", fileName: "new.pdf", storageType: "R2", attachmentR2Path: "p/new", fileType: "PDF", uploadedAt: "2026-09-05" },
            { id: "A-XLS", fileName: "x.xlsx", storageType: "R2", attachmentR2Path: "p/x", fileType: "XLSX", uploadedAt: "2026-09-09" },
          ],
        }),
      ),
    );
    renderWithSwr(<SourceQuoteViewer quoteId="QT-1-1" />);

    fireEvent.click(screen.getByRole("button", { name: /対象見積\[QT-1-1\]の見積書PDFをプレビュー/ }));
    const frame = await screen.findByTitle("見積書PDFプレビュー(QT-1-1)");
    expect(frame).toHaveAttribute("src", "/api/quotes/download/QT-1-1/A-NEW");
  });

  it("PDF が未生成なら、その旨と生成のボタンを出す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ id: "QT-1-1", attachments: [] })));
    renderWithSwr(<SourceQuoteViewer quoteId="QT-1-1" />);

    fireEvent.click(screen.getByRole("button", { name: /プレビュー/ }));
    expect(await screen.findByText("この見積の見積書PDFはまだ生成されていません。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "📄 見積書PDFを生成する" })).toBeInTheDocument();
  });

  it("取得に失敗したら、エラーを出す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "権限がありません" }), { status: 403, headers: { "Content-Type": "application/json" } })),
    );
    renderWithSwr(<SourceQuoteViewer quoteId="QT-1-1" />);

    fireEvent.click(screen.getByRole("button", { name: /プレビュー/ }));
    expect(await screen.findByText("⚠️ 権限がありません")).toBeInTheDocument();
  });
});

describe("SourceQuoteViewer: PDFの生成", () => {
  it("確認でキャンセルしたら、PDF を生成しない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ id: "QT-1-1", attachments: [] })));
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWithSwr(<SourceQuoteViewer quoteId="QT-1-1" />);

    fireEvent.click(screen.getByRole("button", { name: /プレビュー/ }));
    fireEvent.click(await screen.findByRole("button", { name: "📄 見積書PDFを生成する" }));
    await waitFor(() => expect(window.confirm).toHaveBeenCalled());
    expect(issueReportPdf).not.toHaveBeenCalled();
  });

  it("確認を了承すると見積書の PDF を生成する", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ id: "QT-1-1", attachments: [] })));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWithSwr(<SourceQuoteViewer quoteId="QT-1-1" />);

    fireEvent.click(screen.getByRole("button", { name: /プレビュー/ }));
    fireEvent.click(await screen.findByRole("button", { name: "📄 見積書PDFを生成する" }));
    await waitFor(() => expect(issueReportPdf).toHaveBeenCalledWith("/api/quotes", "QT-1-1", expect.anything()));
  });
});

describe("SourceQuoteViewer: 閉じる", () => {
  it("閉じるを押すと、プレビューの枠を閉じる", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ id: "QT-1-1", attachments: [] })));
    renderWithSwr(<SourceQuoteViewer quoteId="QT-1-1" />);

    fireEvent.click(screen.getByRole("button", { name: /プレビュー/ }));
    await screen.findByText("この見積の見積書PDFはまだ生成されていません。");
    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(screen.queryByText("この見積の見積書PDFはまだ生成されていません。")).not.toBeInTheDocument();
  });
});
