// TSK-019: usePurchaseRecognitions のテスト(仕入一覧の検索条件・ページング・並び順・CSV出力/取込・削除依頼・承認申請)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { usePurchaseRecognitions } from "./usePurchaseRecognitions";
import { todayJst } from "shared/date/jst-date";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

// REQ-038: 一覧の担当者の既定値を確かめるため、ログイン中のユーザーを置く。このテストはシステム管理者(既定値は空)として動かす
const mockUsePermissionContext = vi.fn();
vi.mock("../../../_shared/app/permission-context", () => ({
  usePermissionContext: () => mockUsePermissionContext(),
}));
beforeEach(() => {
  mockUsePermissionContext.mockReturnValue({ user: { id: "admin-1", employeeNumber: "A001", roleId: "admin" } });
});


function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubFetch(handler?: (url: string, init?: RequestInit) => Response | undefined) {
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const res = handler?.(url, init);
    if (res) return res;
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

function urlsCalled(spy: ReturnType<typeof vi.fn>) {
  return spy.mock.calls.map((c) => String(c[0]));
}

function lastListParams(spy: ReturnType<typeof vi.fn>) {
  const listUrl = urlsCalled(spy).filter((u) => u.startsWith("/api/purchase-recognitions?")).at(-1) as string;
  return new URL(listUrl, "http://localhost").searchParams;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("usePurchaseRecognitions: マスタの取得", () => {
  it("閲覧権限があれば部署・ユーザー等のマスタを取得する。取引先と品目は全件を読まない(候補検索で選ぶ・PERF-13)", async () => {
    const spy = stubFetch();

    renderHook(() => usePurchaseRecognitions({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(urlsCalled(spy)).toContain("/api/projects?status=active"));
    const urls = urlsCalled(spy);
    expect(urls.some((u) => u.startsWith("/api/partners"))).toBe(false);
    expect(urls.some((u) => u.startsWith("/api/products"))).toBe(false);
    expect(urls).toContain("/api/departments?status=active");
  });

  it("権限の読み込み中は何も取りに行かない", async () => {
    const spy = stubFetch();

    const { result } = renderHook(() => usePurchaseRecognitions({ canRead: true, permsLoading: true }), { wrapper: SwrTestWrapper });
    await act(async () => {
      await result.current.syncRecognitions({ keyword: "A" });
    });

    expect(spy).not.toHaveBeenCalled();
  });
});

describe("usePurchaseRecognitions: 一覧の検索・ページング", () => {
  it("空欄と all の条件は外し、ページとページ件数を付けて /api/purchase-recognitions を呼ぶ", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => usePurchaseRecognitions({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.syncRecognitions({ supplierId: "SUP-1", status: "all", keyword: "" });
    });

    const params = lastListParams(spy);
    expect(params.get("supplierId")).toBe("SUP-1");
    expect(params.has("status")).toBe(false);
    expect(params.has("keyword")).toBe(false);
    expect(params.get("page")).toBe("1");
    expect(params.get("limit")).toBe("50");
  });

  // PERF-12: ページ送りは常時ON(会社設定による切り替えは廃止)。検索の URL に page=1 と limit を付ける
  it("検索の URL に page=1 と limit を付ける(ページ送りは常時ON)", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => usePurchaseRecognitions({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.syncRecognitions({ keyword: "A" });
    });

    expect(urlsCalled(spy)).toContain("/api/purchase-recognitions?keyword=A&page=1&limit=50");
  });

  it("ページ形式の応答は件数とページ数を反映し、setPage は直前の検索条件を引き継ぐ", async () => {
    const spy = stubFetch((url) =>
      url.startsWith("/api/purchase-recognitions?")
        ? jsonResponse({ data: [{ id: "REC-1" }], pagination: { total: 60, totalPages: 2 } })
        : undefined,
    );
    const { result } = renderHook(() => usePurchaseRecognitions({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.syncRecognitions({ keyword: "A" });
    });
    expect(result.current.recognitions).toHaveLength(1);
    expect(result.current.total).toBe(60);
    expect(result.current.totalPages).toBe(2);

    await act(async () => {
      result.current.setPage(2);
    });
    await waitFor(() => expect(result.current.page).toBe(2));
    expect(lastListParams(spy).get("keyword")).toBe("A");
    expect(lastListParams(spy).get("page")).toBe("2");
  });

  it("並び順を指定すると sortBy / sortOrder を付ける", async () => {
    const spy = stubFetch();
    const { result } = renderHook(() => usePurchaseRecognitions({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    act(() => result.current.setSort("recognitionDate"));
    await act(async () => {
      await result.current.syncRecognitions({});
    });

    expect(lastListParams(spy).get("sortBy")).toBe("recognitionDate");
    expect(lastListParams(spy).get("sortOrder")).toBe("asc");
  });
});

describe("usePurchaseRecognitions: CSVのダウンロード", () => {
  it("/api/purchase-recognitions/csv-download を取得し、今日の日付入りのファイル名で保存する", async () => {
    const spy = stubFetch((url) =>
      url === "/api/purchase-recognitions/csv-download" ? new Response(new Blob(["a,b"]), { status: 200 }) : undefined,
    );
    const createSpy = vi.fn(() => "blob:recognition-dummy");
    const revokeSpy = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createSpy, revokeObjectURL: revokeSpy }));
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(`${this.getAttribute("download")}|${this.href}`);
    });
    const { result } = renderHook(() => usePurchaseRecognitions({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.handleExportCSV();
    });

    expect(spy.mock.calls.some((c) => String(c[0]) === "/api/purchase-recognitions/csv-download")).toBe(true);
    expect(downloads).toEqual([`purchase_recognitions_export_${todayJst()}.csv|blob:recognition-dummy`]);
    expect(revokeSpy).toHaveBeenCalledWith("blob:recognition-dummy");
    expect(result.current.message).toBe("📊 CSVファイルのダウンロードが完了しました");
  });

  it("CSV生成が失敗したらエラーを出し、ダウンロードはしない", async () => {
    stubFetch((url) => (url === "/api/purchase-recognitions/csv-download" ? new Response("", { status: 500 }) : undefined));
    const createSpy = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createSpy, revokeObjectURL: vi.fn() }));
    const { result } = renderHook(() => usePurchaseRecognitions({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.handleExportCSV();
    });

    expect(result.current.error).toBe("サーバー側でのCSV生成に失敗しました");
    expect(createSpy).not.toHaveBeenCalled();
  });
});

describe("usePurchaseRecognitions: CSVの取込・削除依頼・承認申請", () => {
  it("CSVを /api/purchase-recognitions/bulk-register へ FormData で送り、成功メッセージを出す", async () => {
    const spy = stubFetch((url) =>
      url === "/api/purchase-recognitions/bulk-register" ? jsonResponse({ message: "4件取り込みました" }) : undefined,
    );
    const { result } = renderHook(() => usePurchaseRecognitions({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    let ok = false;
    await act(async () => {
      ok = await result.current.handleImportCSV(new File(["a,b"], "recognitions.csv"));
    });

    expect(ok).toBe(true);
    const call = spy.mock.calls.find((c) => String(c[0]) === "/api/purchase-recognitions/bulk-register");
    expect(call?.[1]?.body).toBeInstanceOf(FormData);
    expect(result.current.message).toBe("4件取り込みました");
  });

  it("削除依頼は request-deletion に POST し、失敗時はエラーを出して false を返す", async () => {
    stubFetch((url) =>
      url === "/api/purchase-recognitions/REC-1/request-deletion" ? jsonResponse({ message: "削除を依頼しました" }) : undefined,
    );
    const { result } = renderHook(() => usePurchaseRecognitions({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    let ok = false;
    await act(async () => {
      ok = await result.current.handleDeleteRecognition("REC-1");
    });
    expect(ok).toBe(true);
    expect(result.current.message).toBe("削除を依頼しました");

    stubFetch((url) =>
      url === "/api/purchase-recognitions/REC-2/request-deletion" ? jsonResponse({ message: "権限がありません" }, 403) : undefined,
    );
    await act(async () => {
      ok = await result.current.handleDeleteRecognition("REC-2");
    });
    expect(ok).toBe(false);
    expect(result.current.error).toBe("権限がありません");
  });

  it("承認申請は部署IDを指定すると、その値を JSON で送る", async () => {
    const spy = stubFetch((url) =>
      url === "/api/purchase-recognitions/REC-1/submit-for-approval" ? jsonResponse({ message: "承認を申請しました" }) : undefined,
    );
    const { result } = renderHook(() => usePurchaseRecognitions({ canRead: true, permsLoading: false }), { wrapper: SwrTestWrapper });

    await act(async () => {
      await result.current.handleSubmitForApproval("REC-1", "dept-1");
    });

    const call = spy.mock.calls.find((c) => String(c[0]) === "/api/purchase-recognitions/REC-1/submit-for-approval");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ applicantDepartmentSurrogateId: "dept-1" });
    expect(result.current.message).toBe("承認を申請しました");
    expect(result.current.isSubmitting).toBe(false);
  });
});
