import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useDocumentAttachmentRows } from "./use-document-attachment-rows";

describe("useDocumentAttachmentRows", () => {
  it("行の追加・ファイル選択・名前と外部リンクの変更・削除ができる", () => {
    const { result } = renderHook(() => useDocumentAttachmentRows<{
      fileName: string;
      storageType: "R2" | "GOOGLE_DRIVE";
      externalUrl?: string | null;
    }>());

    act(() => result.current.handleAddAttachmentRow("R2"));
    act(() => result.current.handleAddAttachmentRow("GOOGLE_DRIVE"));
    expect(result.current.attachments).toEqual([
      { fileName: "", storageType: "R2", externalUrl: "" },
      { fileName: "", storageType: "GOOGLE_DRIVE", externalUrl: "" },
    ]);

    const file = new File(["x"], "spec.pdf", { type: "application/pdf" });
    act(() =>
      result.current.handleFileSelection(0, {
        target: { files: [file] },
      } as unknown as React.ChangeEvent<HTMLInputElement>),
    );
    expect(result.current.attachments[0].fileName).toBe("spec.pdf");
    expect(result.current.selectedFiles).toEqual({ "spec.pdf": file });

    act(() => result.current.handleAttachmentFileNameChange(1, "memo"));
    act(() => result.current.handleAttachmentExternalUrlChange(1, "https://example.com/a"));
    expect(result.current.attachments[1]).toEqual({
      fileName: "memo",
      storageType: "GOOGLE_DRIVE",
      externalUrl: "https://example.com/a",
    });

    act(() => result.current.handleRemoveAttachmentRow(0, "spec.pdf"));
    expect(result.current.attachments).toHaveLength(1);
    expect(result.current.attachments[0].fileName).toBe("memo");
    expect(result.current.selectedFiles).toEqual({});
  });

  it("ファイルが選ばれなかった時は何も変えない", () => {
    const { result } = renderHook(() => useDocumentAttachmentRows<{
      fileName: string;
      storageType: "R2" | "GOOGLE_DRIVE";
    }>());
    act(() => result.current.handleAddAttachmentRow("R2"));
    act(() =>
      result.current.handleFileSelection(0, {
        target: { files: [] },
      } as unknown as React.ChangeEvent<HTMLInputElement>),
    );
    expect(result.current.attachments).toEqual([{ fileName: "", storageType: "R2", externalUrl: "" }]);
    expect(result.current.selectedFiles).toEqual({});
  });
});
