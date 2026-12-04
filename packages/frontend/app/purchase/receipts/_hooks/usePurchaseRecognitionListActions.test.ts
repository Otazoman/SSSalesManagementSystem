import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { usePurchaseRecognitionListActions } from "./usePurchaseRecognitionListActions";
import { issueReportPdf } from "../../../_shared/report-pdf/issue-report-pdf";

// TSK-019: usePurchaseRecognitionListActions のテスト(仕入一覧の操作(新規・編集・赤伝の起票・CSV取込・PDF発行・承認申請・削除)を確かめる)
// 確認はブラウザの confirm を使う(ConfirmProvider の外のため)。

vi.mock("../../../_shared/report-pdf/issue-report-pdf", () => ({
  issueReportPdf: vi.fn(),
}));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const detail = { id: "RC-1", title: "定期仕入", status: "APPROVED", items: [] };

function makeProps(overrides: Partial<Parameters<typeof usePurchaseRecognitionListActions>[0]> = {}) {
  return {
    canDelete: true,
    syncRecognitions: vi.fn(async () => {}),
    handleImportCSV: vi.fn(async () => true),
    handleDeleteRecognition: vi.fn(async () => true),
    handleSubmitForApproval: vi.fn(async () => true),
    setMessage: vi.fn(),
    setError: vi.fn(),
    applicantDepartmentSurrogateId: "D-1",
    ...overrides,
  };
}

function renderActions(overrides: Partial<Parameters<typeof usePurchaseRecognitionListActions>[0]> = {}) {
  const props = makeProps(overrides);
  const hook = renderHook(() => usePurchaseRecognitionListActions(props));
  return { ...hook, props };
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => json(detail)));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(issueReportPdf).mockReset();
});

describe("usePurchaseRecognitionListActions: 一覧と画面の切り替え", () => {
  it("最初に全件の条件で一覧を取得する", async () => {
    const { props } = renderActions();
    await waitFor(() =>
      expect(props.syncRecognitions).toHaveBeenCalledWith(expect.objectContaining({ status: "all" })),
    );
  });

  it("新規を開くと入力画面になり、編集中の ID を持たない", async () => {
    const { result } = renderActions();
    act(() => result.current.handleOpenNewForm());
    expect(result.current.viewMode).toBe("FORM");
    expect(result.current.editingId).toBeNull();
    expect(result.current.initialFormData).toBeNull();
  });

  it("編集を開くと、取得した仕入を入力画面へ渡す", async () => {
    const { result } = renderActions();
    await act(async () => {
      await result.current.handleOpenEditForm("RC-1");
    });
    expect(result.current.viewMode).toBe("FORM");
    expect(result.current.editingId).toBe("RC-1");
    expect(result.current.recognitionId).toBe("RC-1");
    expect(result.current.initialFormData).toEqual(detail);
  });

  it("編集の取得に失敗したら、画面の上にエラーを出し、入力画面へ移らない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "見つかりません" }, 404)));
    const { result, props } = renderActions();
    await act(async () => {
      await result.current.handleOpenEditForm("RC-404");
    });
    expect(props.setError).toHaveBeenCalledWith("見つかりません");
    expect(result.current.viewMode).toBe("LIST");
  });

  it("赤伝を起票すると、元の仕入を赤伝の元として渡し、編集の ID は持たない", async () => {
    const { result } = renderActions();
    await act(async () => {
      await result.current.handleIssueRedSlip("RC-1");
    });
    expect(result.current.viewMode).toBe("FORM");
    expect(result.current.redSlipSource).toEqual(detail);
    expect(result.current.editingId).toBeNull();
  });

  it("新規を開くと、赤伝の元を消す", async () => {
    const { result } = renderActions();
    await act(async () => {
      await result.current.handleIssueRedSlip("RC-1");
    });
    act(() => result.current.handleOpenNewForm());
    expect(result.current.redSlipSource).toBeNull();
  });

  it("検索条件をクリアすると、条件と状態を初期値へ戻す", () => {
    const { result } = renderActions();
    act(() => {
      result.current.setFilters((prev) => ({ ...prev, title: "定期", partnerId: "P-1" }));
      result.current.setFilterStatus("APPROVED");
    });
    act(() => result.current.handleClearSearch());
    expect(result.current.filters.title).toBe("");
    expect(result.current.filters.partnerId).toBe("");
    expect(result.current.filterStatus).toBe("all");
  });
});

describe("usePurchaseRecognitionListActions: CSV取込", () => {
  const fileEvent = () => {
    const file = new File(["header"], "recognitions.csv", { type: "text/csv" });
    const target = { files: [file], value: "recognitions.csv" };
    return { file, event: { target } as unknown as React.ChangeEvent<HTMLInputElement>, target };
  };

  it("確認でキャンセルしたら取り込まず、選択したファイルの値を空にする", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { result, props } = renderActions();
    const { event, target } = fileEvent();

    await act(async () => {
      await result.current.handleCSVImportChange(event);
    });
    expect(props.handleImportCSV).not.toHaveBeenCalled();
    expect(target.value).toBe("");
  });

  it("確認で OK なら取り込み、成功したら一覧を取り直す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { result, props } = renderActions();
    const { event, file } = fileEvent();
    const before = vi.mocked(props.syncRecognitions).mock.calls.length;

    await act(async () => {
      await result.current.handleCSVImportChange(event);
    });
    expect(props.handleImportCSV).toHaveBeenCalledWith(file);
    expect(vi.mocked(props.syncRecognitions).mock.calls.length).toBeGreaterThan(before);
  });

  it("取り込みに失敗したら、一覧は取り直さない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { result, props } = renderActions({ handleImportCSV: vi.fn(async () => false) });
    const { event } = fileEvent();
    await act(async () => {
      await result.current.handleCSVImportChange(event);
    });
    expect(props.syncRecognitions).toHaveBeenCalledTimes(1); // 初回の読み込みだけ
  });
});

describe("usePurchaseRecognitionListActions: PDF発行・承認申請・削除", () => {
  it("PDF発行に成功したら、完了文言を出し、編集画面を開いて一覧を取り直す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(issueReportPdf).mockResolvedValue({ success: true });
    const { result, props } = renderActions();

    await act(async () => {
      await result.current.handleGeneratePDF("RC-1");
    });
    expect(issueReportPdf).toHaveBeenCalledWith("/api/purchase-recognitions", "RC-1", expect.any(Object));
    // 成功の文言は一度出されるが、直後の編集画面の取得で空文字に戻される(疑いのあるバグ。報告済み。ここでは出された事実だけ確かめる)
    expect(props.setMessage).toHaveBeenCalledWith(expect.stringContaining("仕入計上書PDFの生成に成功しました"));
    await waitFor(() => expect(result.current.editingId).toBe("RC-1"));
  });

  it("PDF発行に成功したら、編集画面の再取得の後も完了文言が最後に残る", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(issueReportPdf).mockResolvedValue({ success: true });
    const { result, props } = renderActions();

    await act(async () => {
      await result.current.handleGeneratePDF("RC-1");
    });
    await waitFor(() => expect(result.current.editingId).toBe("RC-1"));
    expect(props.setMessage).toHaveBeenLastCalledWith(
      "✅ 仕入計上書PDFの生成に成功しました。添付ファイル欄をご確認ください。",
    );
  });

  it("PDF発行に失敗したら、エラーを出して完了文言は消す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(issueReportPdf).mockRejectedValue(new Error("PDF生成に失敗しました(テスト)"));
    const { result, props } = renderActions();

    await act(async () => {
      await result.current.handleGeneratePDF("RC-1");
    });
    expect(props.setError).toHaveBeenLastCalledWith("PDF生成に失敗しました(テスト)");
    expect(props.setMessage).toHaveBeenLastCalledWith("");
  });

  it("PDF発行の確認でキャンセルしたら、発行しない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { result } = renderActions();
    await act(async () => {
      await result.current.handleGeneratePDF("RC-1");
    });
    expect(issueReportPdf).not.toHaveBeenCalled();
  });

  it("承認申請が成功したら一覧へ戻る", async () => {
    const { result, props } = renderActions();
    act(() => result.current.handleOpenNewForm());
    await act(async () => {
      await result.current.handleSubmitForApprovalAction("RC-1");
    });
    expect(props.handleSubmitForApproval).toHaveBeenCalledWith("RC-1", "D-1");
    expect(result.current.viewMode).toBe("LIST");
  });

  it("承認申請が失敗したら、入力画面に残る", async () => {
    const { result } = renderActions({ handleSubmitForApproval: vi.fn(async () => false) });
    act(() => result.current.handleOpenNewForm());
    await act(async () => {
      await result.current.handleSubmitForApprovalAction("RC-1");
    });
    expect(result.current.viewMode).toBe("FORM");
  });

  it("削除の権限が無いと、確認も削除も行わない", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { result, props } = renderActions({ canDelete: false });
    await act(async () => {
      await result.current.handleDeleteAction("RC-1");
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(props.handleDeleteRecognition).not.toHaveBeenCalled();
  });

  it("削除の権限があり確認で OK なら削除し、成功したら一覧を取り直す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { result, props } = renderActions();
    const before = vi.mocked(props.syncRecognitions).mock.calls.length;
    await act(async () => {
      await result.current.handleDeleteAction("RC-1");
    });
    expect(props.handleDeleteRecognition).toHaveBeenCalledWith("RC-1");
    expect(vi.mocked(props.syncRecognitions).mock.calls.length).toBeGreaterThan(before);
  });

  it("削除の確認でキャンセルしたら削除しない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { result, props } = renderActions();
    await act(async () => {
      await result.current.handleDeleteAction("RC-1");
    });
    expect(props.handleDeleteRecognition).not.toHaveBeenCalled();
  });
});
