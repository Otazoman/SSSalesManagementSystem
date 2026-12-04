import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { SwrProvider } from "./swr-provider";
import { usePaginatedList } from "../hooks/use-paginated-list";

// 利用者が変わった時に、前の利用者の SWR のキャッシュ(一覧)を見せないことを確認する
let currentUser = "A";

function ItemList() {
  const { items } = usePaginatedList<{ name: string }>("/api/items", {
    paginationEnabled: false,
  });
  return (
    <ul>
      {items.map((item) => (
        <li key={item.name}>{item.name}</li>
      ))}
    </ul>
  );
}

function App({ scope }: { scope: string }) {
  return (
    <SwrProvider scope={scope}>
      <ItemList />
    </SwrProvider>
  );
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function itemCalls(fetchSpy: ReturnType<typeof vi.fn>) {
  return fetchSpy.mock.calls.filter((c) => String(c[0]).startsWith("/api/items")).length;
}

afterEach(() => {
  vi.unstubAllGlobals();
  currentUser = "A";
});

describe("SwrProvider(scope): 利用者ごとのキャッシュ", () => {
  it("利用者が変わると前の利用者の一覧を表示せず、新しく読み直す", async () => {
    const fetchSpy = vi.fn(async () =>
      jsonResponse([{ name: currentUser === "A" ? "A-list" : "B-list" }]),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { rerender } = render(<App scope="A" />);
    await waitFor(() => expect(screen.getByText("A-list")).toBeInTheDocument());
    expect(itemCalls(fetchSpy)).toBe(1);

    // 利用者Bに切り替える: 描画の最初から A の一覧は出ない
    currentUser = "B";
    rerender(<App scope="B" />);
    expect(screen.queryByText("A-list")).toBeNull();
    await waitFor(() => expect(screen.getByText("B-list")).toBeInTheDocument());
    expect(itemCalls(fetchSpy)).toBe(2);
  });

  it("ログアウト(scope が auth)に変わると、前の利用者の一覧を表示しない", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse([{ name: "A-list" }]));
    vi.stubGlobal("fetch", fetchSpy);

    const { rerender } = render(<App scope="A" />);
    await waitFor(() => expect(screen.getByText("A-list")).toBeInTheDocument());

    rerender(<App scope="auth" />);
    expect(screen.queryByText("A-list")).toBeNull();
    await waitFor(() => expect(itemCalls(fetchSpy)).toBe(2));
  });

  it("同じ利用者の scope のままなら、キャッシュを使い回して再読み込みしない", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse([{ name: "A-list" }]));
    vi.stubGlobal("fetch", fetchSpy);

    const { rerender } = render(<App scope="A" />);
    await waitFor(() => expect(screen.getByText("A-list")).toBeInTheDocument());

    rerender(<App scope="A" />);
    expect(screen.getByText("A-list")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(itemCalls(fetchSpy)).toBe(1);
  });
});
