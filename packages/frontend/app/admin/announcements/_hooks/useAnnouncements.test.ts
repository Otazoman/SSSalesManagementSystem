// TSK-019: useAnnouncements のテスト(お知らせ一覧の取得、編集開始、登録/更新、削除の確認と結果メッセージを確かめる)
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useAnnouncements, Announcement } from "./useAnnouncements";

const mockConfirm = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../../../_shared/hooks/use-confirm", () => ({
  useConfirm: () => mockConfirm,
}));

const announcement: Announcement = {
  id: "ann-1",
  title: "定期メンテナンス",
  body: "本文",
  publishDate: "2026-11-01",
  endDate: "2026-11-30",
  isImportant: true,
  isPublished: true,
  updatedAt: "2026-10-30T00:00:00.000Z",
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

function stubFetch(list: Announcement[] = [announcement]) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      calls.push({ url, method, body });
      if (method === "GET") return jsonResponse(list);
      return jsonResponse({});
    }),
  );
  return calls;
}

beforeEach(() => {
  mockConfirm.mockReset();
  mockConfirm.mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderHookWithSwr<R>(callback: () => R) {
  return renderHook(callback, { wrapper: SwrTestWrapper });
}

describe("useAnnouncements", () => {
  it("enabledがfalseの間は一覧を取得しない", () => {
    const calls = stubFetch();
    const { result } = renderHookWithSwr(() => useAnnouncements(false));
    expect(calls).toHaveLength(0);
    expect(result.current.loading).toBe(true);
  });

  it("enabledになると一覧を取得して表示用のitemsに入れる", async () => {
    const calls = stubFetch();
    const { result } = renderHookWithSwr(() => useAnnouncements(true));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(calls[0]).toMatchObject({ url: "/api/announcements", method: "GET" });
    expect(result.current.items).toEqual([announcement]);
  });

  it("一覧の取得に失敗した場合はerrorにメッセージを入れる", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ message: "取得不可" }, 500)),
    );
    const { result } = renderHookWithSwr(() => useAnnouncements(true));

    await waitFor(() => expect(result.current.error).toBe("取得不可"));
    expect(result.current.loading).toBe(false);
  });

  it("startEditで対象の内容をフォームに読み込み、終了日なしは空文字にする", async () => {
    stubFetch([{ ...announcement, endDate: null }]);
    const { result } = renderHookWithSwr(() => useAnnouncements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.startEdit({ ...announcement, endDate: null }));

    expect(result.current.editingId).toBe("ann-1");
    expect(result.current.form).toMatchObject({
      title: "定期メンテナンス",
      endDate: "",
      isImportant: true,
    });
  });

  it("新規登録は register へPOSTし、終了日が空ならnullで送って完了メッセージを出す", async () => {
    const calls = stubFetch();
    const { result } = renderHookWithSwr(() => useAnnouncements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.changeForm("title", "新着"));
    await act(async () => {
      await result.current.save();
    });

    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toBe("/api/announcements/register");
    expect(post?.body).toMatchObject({ title: "新着", endDate: null, isPublished: true });
    expect(result.current.message).toBe("お知らせを登録しました");
    expect(result.current.form.title).toBe("");
    expect(result.current.saving).toBe(false);
  });

  it("編集中の保存はPUTで更新し、更新メッセージを出して編集を終了する", async () => {
    const calls = stubFetch();
    const { result } = renderHookWithSwr(() => useAnnouncements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.startEdit(announcement));
    await act(async () => {
      await result.current.save();
    });

    const put = calls.find((c) => c.method === "PUT");
    expect(put?.url).toBe("/api/announcements/ann-1");
    expect(put?.body).toMatchObject({ title: "定期メンテナンス", endDate: "2026-11-30" });
    expect(result.current.message).toBe("お知らせを更新しました");
    expect(result.current.editingId).toBeNull();
  });

  it("保存に失敗した場合はerrorを設定しsavingを解除する", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) =>
        init?.method === "POST" ? jsonResponse({ message: "タイトル必須" }, 400) : jsonResponse([]),
      ),
    );
    const { result } = renderHookWithSwr(() => useAnnouncements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.save();
    });

    expect(result.current.error).toBe("タイトル必須");
    expect(result.current.saving).toBe(false);
  });

  it("確認でキャンセルした場合は削除しない", async () => {
    mockConfirm.mockResolvedValue(false);
    const calls = stubFetch();
    const { result } = renderHookWithSwr(() => useAnnouncements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.remove(announcement);
    });

    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("削除を確認すると DELETE を送り、編集中の対象なら編集を終了する", async () => {
    const calls = stubFetch();
    const { result } = renderHookWithSwr(() => useAnnouncements(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.startEdit(announcement));

    await act(async () => {
      await result.current.remove(announcement);
    });

    expect(mockConfirm).toHaveBeenCalledTimes(1);
    expect(calls.find((c) => c.method === "DELETE")?.url).toBe("/api/announcements/ann-1");
    expect(result.current.message).toBe("お知らせを削除しました");
    expect(result.current.editingId).toBeNull();
  });
});
