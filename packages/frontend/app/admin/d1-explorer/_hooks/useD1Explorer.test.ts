// TSK-019: useD1Explorer のテスト(DB→テーブル→行の読み込み、主キーによる編集・削除の対象判定、変更なしの保存拒否を確かめる)
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useD1Explorer } from "./useD1Explorer";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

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

const rowsResponse = {
  columns: ["id", "name", "secret"],
  rows: [{ id: 1, name: "旧名", secret: "***" }],
  page: 1,
  pageSize: 20,
  hasMore: false,
  primaryKeys: ["id"],
  writable: true,
};

// 応答をURLの先頭一致で切り替える fetch モック。呼び出し履歴も記録する
function stubFetch(extra: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const routes: Record<string, unknown> = {
    "/api/d1-explorer/databases": [{ key: "main", label: "メインDB", writable: true }],
    "/api/d1-explorer/tables": [{ name: "users", type: "table" }],
    "/api/d1-explorer/schema": [
      { name: "id", type: "INTEGER", notNull: true, primaryKey: true, masked: false },
      { name: "name", type: "TEXT", notNull: false, primaryKey: false, masked: false },
      { name: "secret", type: "TEXT", notNull: false, primaryKey: false, masked: true },
    ],
    "/api/d1-explorer/rows/update": {},
    "/api/d1-explorer/rows/delete": {},
    "/api/d1-explorer/count": { total: 42 },
    "/api/d1-explorer/row": {
      row: { id: 1, name: "旧名", secret: "***" },
      columns: [
        { name: "id", type: "INTEGER", notNull: true, primaryKey: true, masked: false },
        { name: "name", type: "TEXT", notNull: false, primaryKey: false, masked: false },
        { name: "secret", type: "TEXT", notNull: false, primaryKey: false, masked: true },
      ],
    },
    "/api/d1-explorer/rows": rowsResponse,
    ...extra,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      calls.push({ url, method, body });
      // クエリを除いたパスで完全一致させる(前方一致だと /rows が /row に誤マッチするため)
      const path = url.split("?")[0];
      return jsonResponse(path in routes ? routes[path] : {});
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useD1Explorer", () => {
  it("enabledがfalseの間はDB一覧を取得しない", () => {
    const calls = stubFetch();
    renderHook(() => useD1Explorer(false), { wrapper: SwrTestWrapper });
    expect(calls).toHaveLength(0);
  });

  it("DB一覧を取得し先頭のDBを選択して、そのテーブル一覧を取得する", async () => {
    const calls = stubFetch();
    const { result } = renderHook(() => useD1Explorer(true), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.tables).toEqual([{ name: "users", type: "table" }]));
    expect(result.current.dbKey).toBe("main");
    expect(result.current.databases).toHaveLength(1);
    expect(calls.some((c) => c.url === "/api/d1-explorer/tables?db=main")).toBe(true);
  });

  it("テーブル選択で列定義と1ページ目の行を取得する", async () => {
    stubFetch();
    const { result } = renderHook(() => useD1Explorer(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.tables).toHaveLength(1));

    await act(async () => {
      await result.current.selectTable("users");
    });

    expect(result.current.table).toBe("users");
    expect(result.current.columns).toHaveLength(3);
    expect(result.current.rows?.rows).toHaveLength(1);
    expect(result.current.page).toBe(1);
    expect(result.current.pageSize).toBe(20);
  });

  it("件数取得はcountの結果をtotalに入れる", async () => {
    stubFetch();
    const { result } = renderHook(() => useD1Explorer(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.dbKey).toBe("main"));

    await act(async () => {
      await result.current.fetchCount();
    });

    expect(result.current.total).toBe(42);
  });

  it("startEditは主キーと保護列を除いた項目を編集対象にする", async () => {
    stubFetch();
    const { result } = renderHook(() => useD1Explorer(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.dbKey).toBe("main"));
    await act(async () => {
      await result.current.selectTable("users");
    });

    await act(async () => {
      await result.current.startEdit({ id: 1, name: "旧名", secret: "***" });
    });

    expect(result.current.editKey).toEqual({ id: 1 });
    expect(result.current.editFields.map((f) => f.column.name)).toEqual(["name"]);
    expect(result.current.editFields[0]).toMatchObject({ value: "旧名", isNull: false });
  });

  it("変更された項目だけをupdateに送り、完了後に編集を終了する", async () => {
    const calls = stubFetch();
    const { result } = renderHook(() => useD1Explorer(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.dbKey).toBe("main"));
    await act(async () => {
      await result.current.selectTable("users");
    });
    await act(async () => {
      await result.current.startEdit({ id: 1, name: "旧名", secret: "***" });
    });

    act(() => result.current.changeEditField("name", { value: "新名" }));
    await act(async () => {
      await result.current.saveEdit();
    });

    const update = calls.find((c) => c.url === "/api/d1-explorer/rows/update");
    expect(update?.body).toEqual({ db: "main", table: "users", key: { id: 1 }, values: { name: "新名" } });
    expect(result.current.message).toBe("1行を更新しました");
    expect(result.current.editKey).toBeNull();
  });

  it("変更がない場合はupdateを送らずエラーを出す", async () => {
    const calls = stubFetch();
    const { result } = renderHook(() => useD1Explorer(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.dbKey).toBe("main"));
    await act(async () => {
      await result.current.selectTable("users");
    });
    await act(async () => {
      await result.current.startEdit({ id: 1, name: "旧名", secret: "***" });
    });

    await act(async () => {
      await result.current.saveEdit();
    });

    expect(result.current.error).toBe("変更された項目がありません");
    expect(calls.some((c) => c.url === "/api/d1-explorer/rows/update")).toBe(false);
  });

  it("NULLへの変更は値nullとして送る", async () => {
    const calls = stubFetch();
    const { result } = renderHook(() => useD1Explorer(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.dbKey).toBe("main"));
    await act(async () => {
      await result.current.selectTable("users");
    });
    await act(async () => {
      await result.current.startEdit({ id: 1, name: "旧名", secret: "***" });
    });

    act(() => result.current.changeEditField("name", { isNull: true }));
    await act(async () => {
      await result.current.saveEdit();
    });

    const update = calls.find((c) => c.url === "/api/d1-explorer/rows/update");
    expect(update?.body?.values).toEqual({ name: null });
  });

  it("削除は確認文字列を添えてdeleteに送り、完了メッセージを出す", async () => {
    const calls = stubFetch();
    const { result } = renderHook(() => useD1Explorer(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.dbKey).toBe("main"));
    await act(async () => {
      await result.current.selectTable("users");
    });

    act(() => result.current.startDelete({ id: 1 }));
    expect(result.current.deleteKey).toEqual({ id: 1 });

    act(() => result.current.setDeleteConfirm("users"));
    await act(async () => {
      await result.current.confirmDelete();
    });

    const del = calls.find((c) => c.url === "/api/d1-explorer/rows/delete");
    expect(del?.body).toEqual({ db: "main", table: "users", key: { id: 1 }, confirmTable: "users" });
    expect(result.current.message).toBe("1行を削除しました");
    expect(result.current.deleteKey).toBeNull();
  });

  it("削除をキャンセルすると削除対象をクリアし、deleteを送らない", async () => {
    const calls = stubFetch();
    const { result } = renderHook(() => useD1Explorer(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.dbKey).toBe("main"));

    act(() => result.current.startDelete({ id: 1 }));
    act(() => result.current.cancelDelete());

    expect(result.current.deleteKey).toBeNull();
    expect(calls.some((c) => c.url === "/api/d1-explorer/rows/delete")).toBe(false);
  });

  it("行の取得に失敗した場合はerrorを設定する", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/d1-explorer/rows?")) return jsonResponse({ message: "読み取り不可" }, 500);
        if (url.startsWith("/api/d1-explorer/databases")) return jsonResponse([{ key: "main", label: "x", writable: false }]);
        return jsonResponse([]);
      }),
    );
    const { result } = renderHook(() => useD1Explorer(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.dbKey).toBe("main"));

    await act(async () => {
      await result.current.goToPage(2);
    });

    expect(result.current.error).toBe("読み取り不可");
    expect(result.current.loading).toBe(false);
  });
});
