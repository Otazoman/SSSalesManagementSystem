import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { ReactNode } from "react";
import { useDealForm } from "./useDealForm";
import { PermissionProvider } from "../../../_shared/app/permission-context";

// BUG-096: 新規登録の商談担当(自社)の初期値はログイン中のユーザー
function wrapper({ children }: { children: ReactNode }) {
  const user = { employeeNumber: "E123", roleId: "staff", permissions: [] } as never;
  return <PermissionProvider value={{ user, flatScreens: [], loading: false }}>{children}</PermissionProvider>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDealForm(BUG-096)", () => {
  it("新規登録を開くと、商談担当(自社)にログイン中のユーザーの従業員番号が入る", () => {
    const { result } = renderHook(() => useDealForm(async () => {}), { wrapper });
    act(() => result.current.openNew());
    expect(result.current.form.ownerEmployeeNumber).toBe("E123");
  });

  it("ログイン情報が無ければ空欄のまま", () => {
    const { result } = renderHook(() => useDealForm(async () => {}));
    act(() => result.current.openNew());
    expect(result.current.form.ownerEmployeeNumber).toBe("");
  });
});

// REQ-034: 商談グループ。入力欄で作って選び、保存のたびに groupId を送る(なしは null)
describe("useDealForm(商談グループ)", () => {
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

  it("その場で作成すると、そのグループが選ばれる(groupId に入る)", async () => {
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/sales-deals/groups" && init?.method === "POST") return json({ success: true, id: "G-9", message: "" });
      return json([]);
    });
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useDealForm(async () => {}));
    act(() => result.current.openNew());
    let ok = false;
    await act(async () => {
      ok = await result.current.createGroup("新しい案件");
    });
    expect(ok).toBe(true);
    expect(result.current.form.groupId).toBe("G-9");
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/sales-deals/groups",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ name: "新しい案件" }) }),
    );
  });

  it("保存の時は groupId を送る(選んでいなければ null)", async () => {
    const bodies: unknown[] = [];
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/sales-deals/register" && init?.method === "POST") {
        bodies.push(JSON.parse(String(init.body)));
        return json({ success: true, id: "DL-1", message: "" });
      }
      if (url.startsWith("/api/sales-deals/DL-1")) {
        return json({ id: "DL-1", partnerId: "", title: "", dealDate: "2026-09-01", attendees: [], tasks: [], quotes: [], attachments: [], group: null, groupDeals: [] });
      }
      return json([]);
    });
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useDealForm(async () => {}));
    act(() => result.current.openNew());
    await act(async () => {
      await result.current.save();
    });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ groupId: null });
  });

  it("編集の時は今のグループを初期値にし、保存で同じ groupId を送る", async () => {
    const bodies: unknown[] = [];
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/sales-deals/DL-2" && init?.method === "PUT") {
        bodies.push(JSON.parse(String(init.body)));
        return json({ success: true, id: "DL-2", message: "" });
      }
      if (url.startsWith("/api/sales-deals/DL-2")) {
        return json({
          id: "DL-2", partnerId: "", title: "既存", dealDate: "2026-09-01", attendees: [], tasks: [], quotes: [], attachments: [],
          group: { id: "G-1", name: "新規案件A" }, groupDeals: [],
        });
      }
      return json([]);
    });
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useDealForm(async () => {}));
    await act(async () => {
      await result.current.openEdit("DL-2");
    });
    expect(result.current.form.groupId).toBe("G-1");
    await act(async () => {
      await result.current.save();
    });
    expect(bodies[0]).toMatchObject({ groupId: "G-1" });
  });
});
