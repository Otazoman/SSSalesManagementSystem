import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { usePurchaseRecognitionSaveActions } from "./usePurchaseRecognitionSaveActions";
import type { PurchaseRecognitionFormPayload } from "../_types";

// TSK-019: usePurchaseRecognitionSaveActions のテスト(仕入の保存(新規 POST / 更新 PUT)と、承認済み仕入の変更申請の送る内容・入力チェックを確かめる)

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** 保存後の要約の取引先名は by-ids で読む(PERF-13)。それ以外の呼び出しは response の応答 */
function routedFetch(response: () => Response) {
  return vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).startsWith("/api/partners/by-ids")) return json([{ id: "P-1", name: "仕入先A" }]);
    return response();
  });
}

/** 保存の呼び出し(取引先名の by-ids を除く) */
const saveCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter((c) => !String(c[0]).startsWith("/api/partners/by-ids"));

function basePayload(overrides: Partial<PurchaseRecognitionFormPayload> = {}): PurchaseRecognitionFormPayload {
  return {
    recognitionId: "",
    recognitionTitle: "定期仕入",
    partnerId: "P-1",
    orderId: "",
    recognitionDate: "2026-11-01",
    status: "DRAFT",
    documentType: "PURCHASE",
    originalRecognitionId: "",
    totalAmount: 1100,
    taxAmount: 100,
    memo: "  ",
    companyDepartment: " D-1 ",
    purchasePersonEmployeeNumber: "E-1",
    inputPersonEmployeeNumber: "",
    items: [{ itemId: "I-1", itemName: "", inputType: "MASTER", quantity: 2, unitPrice: 500, unitCode: "", taxCategoryCode: "T10" }],
    attachments: [],
    selectedFiles: {},
    receiptIds: ["R-1"],
    companyName: "自社",
    companyAddress: "東京",
    companyTel: "",
    companyFax: "",
    paymentTerms: "月末締め",
    projectId: "PJ-1",
    ...overrides,
  };
}

function makeProps(overrides: Record<string, unknown> = {}) {
  return {
    editingId: null as string | null,
    setEditingId: vi.fn(),
    setRecognitionId: vi.fn(),
    setViewMode: vi.fn(),
    filters: {},
    filterStatus: "all",
    syncRecognitions: vi.fn(async () => {}),
    setError: vi.fn(),
    setMessage: vi.fn(),
    setIsSubmitting: vi.fn(),
    applicantDepartmentSurrogateId: "D-9",
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("usePurchaseRecognitionSaveActions: 保存の入力チェック", () => {
  it("品目 ID が空の明細があれば、送らずにエラーを出す", async () => {
    const fetchMock = vi.fn(async () => json({}));
    vi.stubGlobal("fetch", fetchMock);
    const props = makeProps();
    const { result } = renderHook(() => usePurchaseRecognitionSaveActions(props));

    await act(async () => {
      await result.current.handleFormSubmitAction(basePayload({ items: [{ itemId: "", inputType: "MASTER", quantity: 1, unitPrice: 0 }] }));
    });
    expect(props.setError).toHaveBeenCalledWith("品目IDまたは品目名が未入力の明細行があります");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(props.setIsSubmitting).toHaveBeenLastCalledWith(false);
  });

  it("手入力の明細で品目名が空なら、送らずにエラーを出す", async () => {
    const fetchMock = vi.fn(async () => json({}));
    vi.stubGlobal("fetch", fetchMock);
    const props = makeProps();
    const { result } = renderHook(() => usePurchaseRecognitionSaveActions(props));

    await act(async () => {
      await result.current.handleFormSubmitAction(
        basePayload({ items: [{ itemId: "FREE-1", itemName: "", inputType: "DIRECT", quantity: 1, unitPrice: 1 }] }),
      );
    });
    expect(props.setError).toHaveBeenCalledWith("品目IDまたは品目名が未入力の明細行があります");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("返品・値引は元伝票が必須で、無ければ送らない。赤伝(訂正)は元伝票が無くても送れる", async () => {
    const fetchMock = routedFetch(() => json({ id: "SR-1" }));
    vi.stubGlobal("fetch", fetchMock);
    const props = makeProps();
    const { result } = renderHook(() => usePurchaseRecognitionSaveActions(props));

    await act(async () => {
      await result.current.handleFormSubmitAction(basePayload({ documentType: "RETURN", originalRecognitionId: "" }));
    });
    expect(props.setError).toHaveBeenCalledWith("返品・値引の場合は対象となる元仕入伝票の指定が必要です");
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.handleFormSubmitAction(basePayload({ documentType: "CORRECTION", originalRecognitionId: "" }));
    });
    expect(saveCalls(fetchMock)).toHaveLength(1);
  });
});

describe("usePurchaseRecognitionSaveActions: 新規・更新の保存", () => {
  it("新規は register へ POST し、仕入データ(JSON)と添付ファイルを FormData で送る", async () => {
    const fetchMock = routedFetch(() => json({ id: "SR-1" }));
    vi.stubGlobal("fetch", fetchMock);
    const props = makeProps();
    const { result } = renderHook(() => usePurchaseRecognitionSaveActions(props));
    const file = new File(["pdf"], "invoice.pdf", { type: "application/pdf" });

    await act(async () => {
      await result.current.handleFormSubmitAction(basePayload({ selectedFiles: { 0: file } }));
    });

    const [url, init] = saveCalls(fetchMock)[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/purchase-recognitions/register");
    expect(init.method).toBe("POST");
    const form = init.body as FormData;
    const data = JSON.parse(form.get("recognitionData") as string);
    expect(data).toMatchObject({
      title: "定期仕入",
      partnerId: "P-1",
      memo: null, // 空白だけのメモは null
      companyDepartment: "D-1", // 前後の空白は除く
      company_department: "D-1",
      projectId: "PJ-1",
      receiptIds: ["R-1"],
    });
    expect(data.items[0]).toMatchObject({ itemId: "I-1", quantity: 2, unitPrice: 500, unitCode: null, taxCategoryCode: "T10" });
    expect(form.get("files[invoice.pdf]")).toBeInstanceOf(File);

    expect(props.setMessage).toHaveBeenCalledWith("仕入情報を新規登録しました");
    expect(result.current.savedRecognitionSummary).toEqual({
      id: "SR-1",
      title: "定期仕入",
      partnerName: "仕入先A",
      totalAmount: 1100,
      // BUG-167: 新規は必ず下書きとして保存される
      status: "DRAFT",
    });
    expect(props.setIsSubmitting).toHaveBeenLastCalledWith(false);
  });

  it("編集中は PUT で該当の仕入を更新し、更新の文言を出す", async () => {
    const fetchMock = vi.fn(async () => json({ id: "SR-7" }));
    vi.stubGlobal("fetch", fetchMock);
    const props = makeProps({ editingId: "SR-7" });
    const { result } = renderHook(() => usePurchaseRecognitionSaveActions(props));

    await act(async () => {
      await result.current.handleFormSubmitAction(basePayload());
    });

    const [url, init] = saveCalls(fetchMock)[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/purchase-recognitions/SR-7");
    expect(init.method).toBe("PUT");
    expect(props.setMessage).toHaveBeenCalledWith("仕入情報を更新しました");
  });

  it("添付は R2 以外だけ外部URLを残して前後の空白を除き、種類の無いものは OTHER にする", async () => {
    const fetchMock = routedFetch(() => json({ id: "SR-1" }));
    vi.stubGlobal("fetch", fetchMock);
    const props = makeProps();
    const { result } = renderHook(() => usePurchaseRecognitionSaveActions(props));

    await act(async () => {
      await result.current.handleFormSubmitAction(
        basePayload({
          attachments: [
            { id: "A-1", fileName: "", storageType: "GOOGLE_DRIVE", externalUrl: " https://example.com/a ", file_type: "PDF" },
            { fileName: "scan.pdf", storageType: "R2", attachmentR2Path: "r2/scan.pdf", externalUrl: "https://ignored" },
          ],
        }),
      );
    });

    const data = JSON.parse(((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData).get("recognitionData") as string);
    expect(data.attachments).toEqual([
      { id: "A-1", fileName: "unnamed_file", storageType: "GOOGLE_DRIVE", attachmentR2Path: null, externalUrl: "https://example.com/a", fileType: "PDF" },
      { fileName: "scan.pdf", storageType: "R2", attachmentR2Path: "r2/scan.pdf", externalUrl: null, fileType: "OTHER" },
    ]);
  });

  it("保存に失敗したら、サーバーの文言をエラーに出し、送信中の表示を戻す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "同じ管理コードがあります" }, 409)));
    const props = makeProps();
    const { result } = renderHook(() => usePurchaseRecognitionSaveActions(props));

    await act(async () => {
      await result.current.handleFormSubmitAction(basePayload());
    });
    expect(props.setError).toHaveBeenCalledWith("同じ管理コードがあります");
    expect(props.setIsSubmitting).toHaveBeenLastCalledWith(false);
  });
});

describe("usePurchaseRecognitionSaveActions: 承認済み仕入の変更申請", () => {
  it("編集中でなければ何もしない", async () => {
    const fetchMock = vi.fn(async () => json({}));
    vi.stubGlobal("fetch", fetchMock);
    const props = makeProps({ editingId: null });
    const { result } = renderHook(() => usePurchaseRecognitionSaveActions(props));
    await act(async () => {
      await result.current.handleSubmitApprovedEditAction(basePayload());
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("header と明細を、対象・申請者の部署と一緒に変更申請へ送り、一覧へ戻る", async () => {
    const fetchMock = vi.fn(async () => json({}));
    vi.stubGlobal("fetch", fetchMock);
    const props = makeProps({ editingId: "SR-7" });
    const { result } = renderHook(() => usePurchaseRecognitionSaveActions(props));

    await act(async () => {
      await result.current.handleSubmitApprovedEditAction(basePayload());
    });

    const [url, init] = saveCalls(fetchMock)[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/approvals/request-update");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      targetType: "purchase_recognitions",
      targetId: "SR-7",
      requestType: "UPDATE",
      applicantDepartmentSurrogateId: "D-9",
      comment: "仕入[SR-7]の変更申請",
    });
    expect(body.payload.header).toMatchObject({ title: "定期仕入", memo: null, companyDepartment: "D-1", projectId: "PJ-1" });
    expect(body.payload.items[0]).toMatchObject({ itemId: "I-1", quantity: 2, unitPrice: 500 });
    expect(props.setMessage).toHaveBeenCalledWith("仕入の変更を申請しました");
    expect(props.setViewMode).toHaveBeenCalledWith("LIST");
  });
});
