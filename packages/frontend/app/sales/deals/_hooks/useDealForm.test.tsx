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

// 見積の紐づけ(選ぶ・外す・payload の quoteIds)と、登録の前に選んだ添付ファイルの送信
describe("useDealForm(見積の紐づけ)", () => {
  const quote1 = { id: "QT-1", title: "見積A", status: "APPROVED", quoteDate: "2026-09-02", totalAmount: 1000 };
  const quote2 = { id: "QT-2", title: null, status: "DRAFT", quoteDate: null, totalAmount: 500 };

  it("選ぶと入り、もう一度選ぶと外れる。保存の payload は quoteIds で送る", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/sales-deals/register") {
        bodies.push(JSON.parse(String(init?.body)));
        return jsonRes({ success: true, id: "DL-1", message: "" });
      }
      if (url === "/api/sales-deals/DL-1") return jsonRes(detailFor("DL-1"));
      return jsonRes([]);
    }));
    const { result } = renderHook(() => useDealForm(async () => {}));
    act(() => result.current.openNew());
    act(() => {
      result.current.change("partnerId", "P-1");
      result.current.change("title", "商談");
    });
    act(() => result.current.toggleQuote(quote1));
    act(() => result.current.toggleQuote(quote2));
    act(() => result.current.toggleQuote(quote1));
    expect(result.current.form.quotes).toEqual([quote2]);
    await act(async () => {
      await result.current.save();
    });
    expect(bodies[0]).toMatchObject({ quoteIds: ["QT-2"] });
  });

  it("編集を開くと、詳細の見積を入れる", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/sales-deals/DL-5") return jsonRes({ ...detailFor("DL-5"), quotes: [quote1] });
      return jsonRes([]);
    }));
    const { result } = renderHook(() => useDealForm(async () => {}));
    await act(async () => {
      await result.current.openEdit("DL-5");
    });
    expect(result.current.form.quotes).toEqual([quote1]);
  });

  it("取引先を変えると、見積の紐づけは空になる", () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes([])));
    const { result } = renderHook(() => useDealForm(async () => {}));
    act(() => result.current.openNew());
    act(() => result.current.toggleQuote(quote1));
    act(() => result.current.changePartner("P-2"));
    expect(result.current.form.quotes).toEqual([]);
  });
});

describe("useDealForm(登録の前に選んだ添付ファイル)", () => {
  type Opts = { attachFail?: (name: string) => boolean; registerFail?: boolean; detailFail?: boolean };

  // 登録・添付・詳細の応答を組み立てる。calls に送った順を残す
  function setupApi(opts: Opts = {}) {
    const calls: { url: string; method: string; fileName?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url === "/api/sales-deals/register" && method === "POST") {
        calls.push({ url, method });
        if (opts.registerFail) return jsonRes({ success: false, message: "登録できませんでした" }, 400);
        return jsonRes({ success: true, id: "DL-NEW", message: "" });
      }
      if (url.endsWith("/attachments") && method === "POST") {
        const fileName = (init?.body as FormData).get("file") instanceof File
          ? ((init?.body as FormData).get("file") as File).name
          : "";
        calls.push({ url, method, fileName });
        if (opts.attachFail?.(fileName)) return jsonRes({ success: false, message: "送れませんでした" }, 400);
        return jsonRes({ success: true, id: "A", fileName, message: "" });
      }
      if (url.startsWith("/api/sales-deals/DL-") && method === "PUT") {
        calls.push({ url, method });
        return jsonRes({ success: true, id: "DL-NEW", message: "" });
      }
      if (url.startsWith("/api/sales-deals/DL-NEW") && method === "GET") {
        calls.push({ url, method });
        if (opts.detailFail) return jsonRes({ success: false, message: "読み直せません" }, 500);
        return jsonRes(detailFor("DL-NEW"));
      }
      return jsonRes([]);
    }));
    return calls;
  }

  function filled() {
    const hook = renderHook(() => useDealForm(async () => {}));
    act(() => hook.result.current.openNew());
    act(() => {
      hook.result.current.change("partnerId", "P-1");
      hook.result.current.change("title", "商談");
    });
    return hook;
  }

  it("登録の後、預かった2件を順に新しい商談の添付へ送り、全部成功で預かりは空・savedVersion は増える", async () => {
    const calls = setupApi();
    const { result } = filled();
    const a = new File(["a"], "a.pdf");
    const b = new File(["b"], "b.pdf");
    act(() => result.current.addPendingFiles([a, b]));
    await act(async () => {
      await result.current.save();
    });
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts.map((c) => c.url)).toEqual([
      "/api/sales-deals/register",
      "/api/sales-deals/DL-NEW/attachments",
      "/api/sales-deals/DL-NEW/attachments",
    ]);
    expect(posts.slice(1).map((c) => c.fileName)).toEqual(["a.pdf", "b.pdf"]);
    expect(result.current.pendingFiles).toEqual([]);
    expect(result.current.form.id).toBe("DL-NEW");
    expect(result.current.message).toBe("商談を登録し、ファイルを2件添付しました");
    expect(result.current.error).toBe("");
    expect(result.current.savedVersion).toBe(1);
  });

  it("1件だけ失敗した時は失敗分だけが残り、保存は失敗を知らせて savedVersion を増やさない。もう一度送ると失敗分だけを送る", async () => {
    let failB = true;
    const calls = setupApi({ attachFail: (name) => name === "b.pdf" && failB });
    const { result } = filled();
    act(() => result.current.addPendingFiles([new File(["a"], "a.pdf"), new File(["b"], "b.pdf")]));
    await act(async () => {
      await result.current.save();
    });
    expect(result.current.pendingFiles.map((p) => p.file.name)).toEqual(["b.pdf"]);
    expect(result.current.pendingFiles[0].error).toBe("送れませんでした");
    expect(result.current.error).toContain("1件を送れませんでした");
    expect(result.current.savedVersion).toBe(0);

    failB = false;
    calls.length = 0;
    await act(async () => {
      await result.current.retryPendingFiles();
    });
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts.map((c) => c.url)).toEqual(["/api/sales-deals/DL-NEW/attachments"]);
    expect(posts[0].fileName).toBe("b.pdf");
    expect(calls.some((c) => c.url === "/api/sales-deals/register")).toBe(false);
    expect(result.current.pendingFiles).toEqual([]);
    expect(result.current.savedVersion).toBe(1);
  });

  it("登録の後の詳細の読み直しが失敗しても、番号は入っているので次の保存は PUT になり二重に登録しない", async () => {
    const calls = setupApi({ detailFail: true });
    const { result } = filled();
    await act(async () => {
      await result.current.save();
    });
    expect(result.current.form.id).toBe("DL-NEW");
    expect(result.current.error).toBe("読み直せません");
    await act(async () => {
      await result.current.save();
    });
    expect(calls.filter((c) => c.url === "/api/sales-deals/register")).toHaveLength(1);
    expect(calls.some((c) => c.method === "PUT" && c.url === "/api/sales-deals/DL-NEW")).toBe(true);
  });

  it("登録が失敗したら、預かったファイルはそのまま残り、何も送らない", async () => {
    const calls = setupApi({ registerFail: true });
    const { result } = filled();
    act(() => result.current.addPendingFiles([new File(["a"], "a.pdf")]));
    await act(async () => {
      await result.current.save();
    });
    expect(result.current.form.id).toBeNull();
    expect(result.current.pendingFiles).toHaveLength(1);
    expect(result.current.error).toBe("登録できませんでした");
    expect(calls.some((c) => c.url.endsWith("/attachments"))).toBe(false);
  });

  it("20MB を超えるファイルは預からず、ファイル名を入れたエラーを出す。20MB ちょうどは預かる", () => {
    setupApi();
    const { result } = renderHook(() => useDealForm(async () => {}));
    act(() => result.current.openNew());
    const big = new File(["x"], "big.pdf");
    Object.defineProperty(big, "size", { value: 20 * 1024 * 1024 + 1 });
    const exact = new File(["x"], "exact.pdf");
    Object.defineProperty(exact, "size", { value: 20 * 1024 * 1024 });
    act(() => result.current.addPendingFiles([big, exact]));
    expect(result.current.pendingFiles.map((p) => p.file.name)).toEqual(["exact.pdf"]);
    expect(result.current.error).toBe("big.pdf は20MBを超えるため添付できません");
  });

  it("取り消すと預かりから消え、新規を開くと預かりは空になる", () => {
    setupApi();
    const { result } = renderHook(() => useDealForm(async () => {}));
    act(() => result.current.openNew());
    act(() => result.current.addPendingFiles([new File(["a"], "a.pdf"), new File(["b"], "b.pdf")]));
    const key = result.current.pendingFiles[0].key;
    act(() => result.current.removePendingFile(key));
    expect(result.current.pendingFiles.map((p) => p.file.name)).toEqual(["b.pdf"]);
    act(() => result.current.openNew());
    expect(result.current.pendingFiles).toEqual([]);
  });
});

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function detailFor(id: string) {
  return {
    id,
    partnerId: "P-1",
    title: "商談",
    dealDate: "2026-09-01",
    attendees: [],
    tasks: [],
    attachments: [],
    quotes: [],
    group: null,
    groupDeals: [],
  };
}
