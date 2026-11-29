import { describe, it, expect, vi, afterEach } from "vitest";
import { registerPurchaseRefund, deletePurchaseRefund, listPurchaseRefunds } from "./purchase-refund-api";

// TSK-019: purchase-refund-api のテスト(仕入先からの返金の API 関数(登録・削除・一覧)の URL・送る内容・返す文言を確かめる(REQ-030 手順4b))

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("registerPurchaseRefund", () => {
  it("返金の登録を POST で送り、サーバーの文言があれば添えた完了文言を返す", async () => {
    const fetchMock = vi.fn(async () => json({ id: "RF-1", message: "仕訳を作成しました" }));
    vi.stubGlobal("fetch", fetchMock);

    const payload = { sourceType: "PAYMENT" as const, sourceId: "PM-1", refundDate: "2026-11-01", amount: 500, method: "BANK_TRANSFER" };
    const text = await registerPurchaseRefund(payload);

    expect(text).toBe("返金[RF-1]: 仕訳を作成しました");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/purchase-refunds/register");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual(payload);
  });

  it("サーバーの文言が無ければ、登録しましたの文言を返す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ id: "RF-2" })));
    const text = await registerPurchaseRefund({ sourceType: "CASH_DISBURSEMENT", sourceId: "CR-1", refundDate: "2026-11-01", amount: 1, method: "CASH" });
    expect(text).toBe("返金[RF-2]を登録しました");
  });

  it("失敗の応答に message があれば、その文言で例外にする", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ success: false, message: "返金額が残額を超えています" }, 400)));
    await expect(
      registerPurchaseRefund({ sourceType: "PAYMENT", sourceId: "PM-1", refundDate: "2026-11-01", amount: 1, method: "CASH" }),
    ).rejects.toThrow("返金額が残額を超えています");
  });

  it("失敗の応答に message が無ければ、既定の失敗文言で例外にする", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({}, 500)));
    await expect(
      registerPurchaseRefund({ sourceType: "PAYMENT", sourceId: "PM-1", refundDate: "2026-11-01", amount: 1, method: "CASH" }),
    ).rejects.toThrow("返金の登録に失敗しました");
  });
});

describe("deletePurchaseRefund", () => {
  it("返金の ID を URL に encode して DELETE し、サーバーの文言を返す", async () => {
    const fetchMock = vi.fn(async () => json({ message: "返金を取り消しました" }));
    vi.stubGlobal("fetch", fetchMock);

    const text = await deletePurchaseRefund("RF 1/2");

    expect(text).toBe("返金を取り消しました");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/purchase-refunds/RF%201%2F2");
    expect(init.method).toBe("DELETE");
  });

  it("サーバーの文言が無ければ、返金を削除しましたの文言を返す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({})));
    expect(await deletePurchaseRefund("RF-1")).toBe("返金を削除しました");
  });
});

describe("listPurchaseRefunds", () => {
  it("返金の一覧を GET で取得する", async () => {
    const rows = [{ id: "RF-1", direction: "FROM_SUPPLIER", partnerId: "P-1", refundDate: "2026-11-01", amount: 500, method: "CASH", sourceType: "PAYMENT", sourceId: "PM-1" }];
    const fetchMock = vi.fn(async () => json(rows));
    vi.stubGlobal("fetch", fetchMock);

    expect(await listPurchaseRefunds()).toEqual(rows);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit | undefined];
    expect(url).toBe("/api/purchase-refunds");
    expect(init?.method ?? "GET").toBe("GET");
  });
});
