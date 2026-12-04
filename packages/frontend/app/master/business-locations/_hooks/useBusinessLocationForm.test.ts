// TSK-019: useBusinessLocationForm のテスト(権限・承認ON/OFFによる登録/更新/無効化の分岐と、承認待ちロックを確かめる)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useBusinessLocationForm } from "./useBusinessLocationForm";
import { BusinessLocationRecord } from "../_types";

const mockConfirm = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../../../_shared/hooks/use-confirm", () => ({
  useConfirm: () => mockConfirm,
}));

const location: BusinessLocationRecord = {
  id: "LOC-001",
  name: "本社",
  postalCode: "100-0001",
  address: "東京都千代田区1-1",
  phoneNumber: "03-0000-0000",
  faxNumber: null,
  status: "active",
  memo: null,
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// URLごとに応答を切り替えつつ、呼び出し履歴を記録する fetch モック
function stubFetch(
  respond: (url: string, method: string) => Response = () => jsonResponse({}),
) {
  const calls: Call[] = [];
  const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    return respond(url, method);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return { fetchSpy, calls };
}

function baseProps(overrides: Partial<Parameters<typeof useBusinessLocationForm>[0]> = {}) {
  return {
    canCreate: true,
    canUpdate: true,
    canDelete: true,
    isBusinessLocationWfEnabled: false,
    onSuccess: vi.fn(),
    onError: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

const submitEvent = { preventDefault: () => {} } as React.SyntheticEvent;

beforeEach(() => {
  mockConfirm.mockReset();
  mockConfirm.mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useBusinessLocationForm", () => {
  it("登録権限が無い新規登録ではfetchせず失敗扱いになる", async () => {
    const { fetchSpy } = stubFetch();
    const props = baseProps({ canCreate: false });
    const { result } = renderHook(() => useBusinessLocationForm(props));
    act(() => result.current.setFormData({ ...result.current.formData, name: "新拠点" }));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.handleSubmit(submitEvent);
    });

    expect(ret).toBeFalsy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("承認OFFの新規登録は register へPOSTし、成功メッセージを出してtrueを返す", async () => {
    const { calls } = stubFetch();
    const props = baseProps();
    const { result } = renderHook(() => useBusinessLocationForm(props));
    act(() => result.current.setFormData({ ...result.current.formData, id: "LOC-NEW", name: "新拠点" }));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.handleSubmit(submitEvent);
    });

    expect(ret).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/business-locations/register");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toMatchObject({ id: "LOC-NEW", name: "新拠点", postalCode: null, status: "temporary" });
    expect(props.onSuccess).toHaveBeenCalledWith("営業拠点情報を新規登録しました");
  });

  it("承認OFFの編集は PUT /api/business-locations/:id へ送る", async () => {
    const { calls } = stubFetch();
    const props = baseProps();
    const { result } = renderHook(() => useBusinessLocationForm(props));
    act(() => result.current.selectBusinessLocationForEdit(location));

    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(calls[0]).toMatchObject({ url: "/api/business-locations/LOC-001", method: "PUT" });
    expect(props.onSuccess).toHaveBeenCalledWith("営業拠点情報を更新しました");
  });

  it("承認ONの新規登録は仮登録後にREGISTER申請を行い、採番されたIDを使う", async () => {
    const { calls } = stubFetch((url) =>
      url === "/api/business-locations/register" ? jsonResponse({ id: "LOC-AUTO" }) : jsonResponse({}),
    );
    const props = baseProps({ isBusinessLocationWfEnabled: true });
    const { result } = renderHook(() => useBusinessLocationForm(props));
    act(() => result.current.setFormData({ ...result.current.formData, name: "自動採番拠点" }));

    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(calls.map((c) => c.url)).toEqual([
      "/api/business-locations/register",
      "/api/approvals/request-update",
    ]);
    const request = calls[1].body as Record<string, unknown>;
    expect(request).toMatchObject({
      targetType: "master_business_locations",
      targetId: "LOC-AUTO",
      requestType: "REGISTER",
    });
    expect((request.payload as Record<string, unknown>).status).toBe("active");
    expect(props.onSuccess).toHaveBeenCalledWith("営業拠点を仮登録し、承認を申請しました(承認待ち)");
  });

  it("承認ONの編集は本体を仮登録(temporary)にしてUPDATE申請する", async () => {
    const { calls } = stubFetch((url) => {
      if (url.startsWith("/api/workflow-tasks/request-status/")) return jsonResponse({ status: "NONE" });
      return jsonResponse({});
    });
    const props = baseProps({ isBusinessLocationWfEnabled: true });
    const { result } = renderHook(() => useBusinessLocationForm(props));
    act(() => result.current.selectBusinessLocationForEdit(location));

    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    const put = calls.find((c) => c.method === "PUT");
    expect(put?.url).toBe("/api/business-locations/LOC-001");
    expect(put?.body).toMatchObject({ name: "本社", status: "temporary" });
    const request = calls.find((c) => c.url === "/api/approvals/request-update");
    expect(request?.body).toMatchObject({ requestType: "UPDATE", targetId: "LOC-001" });
    expect(props.onSuccess).toHaveBeenCalledWith(
      "営業拠点の変更承認をワークフローへ申請しました(承認待ちロック)",
    );
  });

  it("APIがエラーを返した場合はonErrorにメッセージを渡しfalseを返す", async () => {
    stubFetch(() => jsonResponse({ message: "重複しています" }, 409));
    const props = baseProps();
    const { result } = renderHook(() => useBusinessLocationForm(props));
    act(() => result.current.setFormData({ ...result.current.formData, name: "重複" }));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.handleSubmit(submitEvent);
    });

    expect(ret).toBe(false);
    expect(props.onError).toHaveBeenCalledWith("重複しています");
    expect(props.onSuccess).not.toHaveBeenCalledWith("営業拠点情報を新規登録しました");
  });

  it("selectBusinessLocationForEditで対象の値をフォームに読み込み、handleCloseFormで初期化してonCloseを呼ぶ", () => {
    stubFetch();
    const props = baseProps();
    const { result } = renderHook(() => useBusinessLocationForm(props));

    act(() => result.current.selectBusinessLocationForEdit(location));
    expect(result.current.editingId).toBe("LOC-001");
    expect(result.current.formData).toMatchObject({ id: "LOC-001", name: "本社", faxNumber: "", memo: "" });

    act(() => result.current.handleCloseForm());
    expect(result.current.editingId).toBeNull();
    expect(result.current.formData.id).toBe("");
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("承認待ち(PENDING)の編集中はisBusinessLocationCurrentlyLockedがtrueになる", async () => {
    stubFetch((url) =>
      url.startsWith("/api/workflow-tasks/request-status/")
        ? jsonResponse({ status: "PENDING" })
        : jsonResponse({}),
    );
    const props = baseProps({ isBusinessLocationWfEnabled: true });
    const { result } = renderHook(() => useBusinessLocationForm(props));
    act(() =>
      result.current.selectBusinessLocationForEdit({ ...location, status: "temporary" }),
    );

    await waitFor(() => expect(result.current.isBusinessLocationCurrentlyLocked).toBe(true));
  });

  it("承認OFFでは承認待ちロックは発生しない", () => {
    stubFetch();
    const { result } = renderHook(() => useBusinessLocationForm(baseProps()));
    act(() => result.current.selectBusinessLocationForEdit({ ...location, status: "temporary" }));
    expect(result.current.isBusinessLocationCurrentlyLocked).toBe(false);
  });

  it("departmentsが渡されると先頭の所属部門を申請部門の初期値にする", async () => {
    stubFetch();
    const departments = [
      { surrogateId: "DEP-A" },
      { surrogateId: "DEP-B" },
    ] as unknown as Parameters<typeof useBusinessLocationForm>[0]["departments"];
    const { result } = renderHook(() =>
      useBusinessLocationForm(baseProps({ departments })),
    );
    await waitFor(() => expect(result.current.applicantDepartmentSurrogateId).toBe("DEP-A"));
  });

  it("承認OFFの無効化は確認後にsuspendへPOSTする", async () => {
    const { calls } = stubFetch();
    const props = baseProps();
    const { result } = renderHook(() => useBusinessLocationForm(props));

    await act(async () => {
      await result.current.handleSuspend(location);
    });

    expect(mockConfirm).toHaveBeenCalledTimes(1);
    expect(calls[0]).toMatchObject({ url: "/api/business-locations/LOC-001/suspend", method: "POST" });
    expect(props.onSuccess).toHaveBeenCalledWith("営業拠点を無効化しました");
  });

  it("確認でキャンセルされた場合は無効化しない", async () => {
    mockConfirm.mockResolvedValue(false);
    const { fetchSpy } = stubFetch();
    const { result } = renderHook(() => useBusinessLocationForm(baseProps()));

    await act(async () => {
      await result.current.handleSuspend(location);
    });

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("canDeleteが無い場合は確認も無効化も行わない", async () => {
    const { fetchSpy } = stubFetch();
    const { result } = renderHook(() => useBusinessLocationForm(baseProps({ canDelete: false })));

    await act(async () => {
      await result.current.handleSuspend(location);
    });

    expect(mockConfirm).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("承認ONの無効化は本体を仮登録にしてsuspendedの申請を行う", async () => {
    const { calls } = stubFetch();
    const props = baseProps({ isBusinessLocationWfEnabled: true });
    const { result } = renderHook(() => useBusinessLocationForm(props));

    await act(async () => {
      await result.current.handleSuspend(location);
    });

    expect(calls[0]).toMatchObject({ url: "/api/business-locations/LOC-001", method: "PUT" });
    expect(calls[1]).toMatchObject({ url: "/api/approvals/request-update", method: "POST" });
    expect((calls[1].body as Record<string, unknown>).payload).toMatchObject({ status: "suspended" });
    expect(props.onSuccess).toHaveBeenCalledWith(
      "営業拠点の無効化をワークフローへ申請しました(承認待ちロック)",
    );
  });

  it("承認ONの編集: 申請の payload に previousStatus(読込時の状態)を含める", async () => {
    const { calls } = stubFetch((url) => {
      if (url.startsWith("/api/workflow-tasks/request-status/")) return jsonResponse({ status: "NONE" });
      return jsonResponse({});
    });
    const props = baseProps({ isBusinessLocationWfEnabled: true });
    const { result } = renderHook(() => useBusinessLocationForm(props));
    act(() => result.current.selectBusinessLocationForEdit(location));

    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    const request = calls.find((c) => c.url === "/api/approvals/request-update");
    expect(request?.body).toMatchObject({ payload: { previousStatus: location.status } });
  });

  it("承認ON: 仮登録のまま未承認の既存行は REGISTER で申請し、編集値を仮登録で本体へ書き込む", async () => {
    const { calls } = stubFetch((url) => {
      if (url.startsWith("/api/workflow-tasks/request-status/")) return jsonResponse({ hasRequest: false });
      return jsonResponse({});
    });
    const props = baseProps({ isBusinessLocationWfEnabled: true });
    const { result } = renderHook(() => useBusinessLocationForm(props));
    act(() => result.current.selectBusinessLocationForEdit({ ...location, status: "temporary" }));
    act(() => result.current.handleInputChange("memo", "編集メモ"));

    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    const put = calls.find((c) => c.method === "PUT");
    expect(put?.url).toBe("/api/business-locations/LOC-001");
    expect(put?.body).toMatchObject({ name: "本社", memo: "編集メモ", status: "temporary" });
    const request = calls.find((c) => c.url === "/api/approvals/request-update");
    expect(request?.body).toMatchObject({
      requestType: "REGISTER",
      targetId: "LOC-001",
      payload: { status: "active", previousStatus: "temporary" },
    });
  });
});
