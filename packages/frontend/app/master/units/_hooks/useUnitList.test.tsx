import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, render, screen, waitFor, act } from "@testing-library/react";
import type { ReactNode } from "react";
import { SWRConfig, type Cache } from "swr";
import { SWR_BASE_CONFIG } from "../../../_shared/data/swr-provider";
import { useUnitList } from "./useUnitList";

// このテストは本番と同じ MASTER の設定(5分の重複防止)で動かす。キャッシュは渡した Map に保存する
type ListOptions = { status: string; paginationEnabled: boolean; enabled: boolean };

function wrapperWith(cache: Cache) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <SWRConfig value={{ ...SWR_BASE_CONFIG, provider: () => cache }}>{children}</SWRConfig>
    );
  };
}

// 画面(hook)だけを開け閉めするための部品。SWRConfig は本番(layout)と同じく開いたままにする
function Probe({ options }: { options: ListOptions }) {
  const { items } = useUnitList(options);
  return <div data-testid="count">{items.length}</div>;
}
function Harness({ cache, options, show }: { cache: Cache; options: ListOptions; show: boolean }) {
  return (
    <SWRConfig value={{ ...SWR_BASE_CONFIG, provider: () => cache }}>
      {show ? <Probe options={options} /> : null}
    </SWRConfig>
  );
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function unitListCalls(fetchSpy: ReturnType<typeof vi.fn>) {
  return fetchSpy.mock.calls.filter((c) => String(c[0]).includes("/api/units?")).length;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useUnitList(SWR)", () => {
  it("マウント時に1回読み、5分以内に開き直しても読まない", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse([{ code: "PCS", name: "個", status: "active" }]));
    vi.stubGlobal("fetch", fetchSpy);
    const cache = new Map();
    const options = { status: "active", paginationEnabled: false, enabled: true };

    const { rerender } = render(<Harness cache={cache} options={options} show />);
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("1"));
    expect(unitListCalls(fetchSpy)).toBe(1);

    rerender(<Harness cache={cache} options={options} show={false} />);
    rerender(<Harness cache={cache} options={options} show />);
    expect(screen.getByTestId("count")).toHaveTextContent("1");
    await new Promise((r) => setTimeout(r, 20));
    expect(unitListCalls(fetchSpy)).toBe(1);
  });

  it("refetch(保存後)は今の条件を読み直す", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(
      () => useUnitList({ status: "active", paginationEnabled: false, enabled: true }),
      { wrapper: wrapperWith(new Map()) },
    );
    await waitFor(() => expect(unitListCalls(fetchSpy)).toBe(1));

    await act(async () => {
      await result.current.refetch();
    });
    expect(unitListCalls(fetchSpy)).toBe(2);
  });

  it("refetch は今の条件以外の単位一覧のキャッシュを捨て、次に開く時に取り直す", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchSpy);
    const { result, rerender } = renderHook(
      ({ status }: { status: string }) =>
        useUnitList({ status, paginationEnabled: false, enabled: true }),
      { wrapper: wrapperWith(new Map()), initialProps: { status: "active" } },
    );
    await waitFor(() => expect(unitListCalls(fetchSpy)).toBe(1));

    // 「すべて」へ切り替える(検索条件の読み込みは少し待つ)
    rerender({ status: "all" });
    await waitFor(() => expect(unitListCalls(fetchSpy)).toBe(2));

    // 「すべて」の画面で保存する → 「有効」のキャッシュは捨てられる
    await act(async () => {
      await result.current.refetch();
    });
    expect(unitListCalls(fetchSpy)).toBe(3);

    // 「有効」へ戻すと、捨てた分を取り直す
    rerender({ status: "active" });
    await waitFor(() => expect(unitListCalls(fetchSpy)).toBe(4));
  });

  it("enabled:false の間は読まない", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchSpy);
    renderHook(
      () => useUnitList({ status: "active", paginationEnabled: false, enabled: false }),
      { wrapper: wrapperWith(new Map()) },
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(unitListCalls(fetchSpy)).toBe(0);
  });
});
