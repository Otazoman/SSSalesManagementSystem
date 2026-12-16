import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useBillingBulkMail } from "./useBillingBulkMail";
import type { BillingRecord } from "../_types";

const { mockPermission } = vi.hoisted(() => ({
  mockPermission: { user: { id: "LOGIN-USER-1" } as { id: string } | null },
}));
vi.mock("../../../_shared/app/permission-context", () => ({
  usePermissionContext: () => ({ user: mockPermission.user }),
}));
vi.mock("../../../_shared/report-pdf/issue-report-pdf", () => ({
  bulkSendWithIssuedPdf: async (_api: string, ids: string[], send: (ids: string[]) => Promise<unknown>) => send(ids),
}));

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function setup() {
  const confirm = vi.fn(async () => true);
  const { result } = renderHook(() =>
    useBillingBulkMail({
      confirm,
      setMessage: vi.fn(),
      setError: vi.fn(),
      setIsMailSending: vi.fn(),
    }),
  );
  act(() => {
    result.current.handleToggleSelectBilling({ id: "BILL-1" } as BillingRecord);
  });
  return result;
}

afterEach(() => {
  vi.unstubAllGlobals();
  mockPermission.user = { id: "LOGIN-USER-1" };
});

describe("useBillingBulkMail: 一括メール送信の操作者", () => {
  it("操作者にはログイン中のユーザーIDを送る(固定文字列 CURRENT_USER は送らない)", async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => jsonResponse({ message: "ok" }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const result = setup();

    await act(async () => {
      await result.current.handleBulkMailSendAction();
    });

    const call = fetchSpy.mock.calls.find((c) => String(c[0]) === "/api/sales-billing/bulk-send-email");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      billingHeaderIds: ["BILL-1"],
      fallbackOperatorId: "LOGIN-USER-1",
    });
  });

  it("ログイン情報がまだ読み込めていないときは fallbackOperatorId を送らない", async () => {
    mockPermission.user = null;
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => jsonResponse({ message: "ok" }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const result = setup();

    await act(async () => {
      await result.current.handleBulkMailSendAction();
    });

    const call = fetchSpy.mock.calls.find((c) => String(c[0]) === "/api/sales-billing/bulk-send-email");
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body).toEqual({ billingHeaderIds: ["BILL-1"] });
    expect(body).not.toHaveProperty("fallbackOperatorId");
  });
});
