import { describe, it, expect, vi, afterEach } from "vitest";
import { registerRefund, deleteRefund, listRefunds } from "./refund-api";
import type { RefundPayload } from "../_types";

// TSK-019: 返金 API の関数のテスト(登録の完了文言・削除の URL・一覧の絞り込みパラメータ)

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("refund-api: 返金の登録", () => {
  it("サーバーの文言がある時は、返金の番号と文言を合わせて返す", async () => {
    const fetchMock = vi.fn<(url?: unknown, init?: unknown) => Promise<Response>>(async () => json({ id: "RF-1", message: "仕訳を作成しました" }));
    vi.stubGlobal("fetch", fetchMock);

    const text = await registerRefund({} as RefundPayload);
    expect(text).toBe("返金[RF-1]: 仕訳を作成しました");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/sales-refunds/register");
  });

  it("サーバーの文言が無い時は、登録したことだけを返す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ id: "RF-2" })));
    expect(await registerRefund({} as RefundPayload)).toBe("返金[RF-2]を登録しました");
  });

  it("失敗した時は、サーバーのメッセージを例外として投げる", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ success: false, message: "返金額が残額を超えています" }, 400)));
    await expect(registerRefund({} as RefundPayload)).rejects.toThrow("返金額が残額を超えています");
  });
});

describe("refund-api: 返金の削除", () => {
  it("IDを URL にエンコードして削除し、文言が無ければ既定の文言を返す", async () => {
    const fetchMock = vi.fn<(url?: unknown, init?: unknown) => Promise<Response>>(async () => json({}));
    vi.stubGlobal("fetch", fetchMock);

    expect(await deleteRefund("RF/1")).toBe("返金を削除しました");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/sales-refunds/RF%2F1");
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("DELETE");
  });
});

describe("refund-api: 返金の一覧", () => {
  it("取引先を指定した時だけ partnerId を付けて取得する", async () => {
    const fetchMock = vi.fn<(url?: unknown, init?: unknown) => Promise<Response>>(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);

    await listRefunds();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/sales-refunds");

    await listRefunds({ partnerId: "P-1" });
    expect(fetchMock.mock.calls[1][0]).toBe("/api/sales-refunds?partnerId=P-1");
  });
});
