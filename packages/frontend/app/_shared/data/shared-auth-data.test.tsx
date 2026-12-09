import { describe, it, expect, vi, afterEach } from "vitest";
import { Fragment, type ReactNode } from "react";
import useSWR, { SWRConfig, useSWRConfig, type Cache } from "swr";
import { render, renderHook, screen, waitFor, act, fireEvent } from "@testing-library/react";
import { SWR_BASE_CONFIG, revalidateSharedIfStale, swrAuthFetcher } from "./swr-provider";
import {
  AUTH_PROFILE_KEY,
  useAuthProfileData,
  reloadSharedAuthAndSettings,
  clearSharedAuthAndSettings,
  useResetSharedCacheOnUserChange,
} from "./use-auth-profile-data";
import { useScreenPermissionsData } from "./use-screen-permissions-data";
import { ApiFetchError } from "../hooks/use-api-fetch";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// 利用者の SWR のキャッシュ(SwrProvider と同じ共通設定・同じ cache)
function makeWrapper(cache: Cache) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <SWRConfig value={{ ...SWR_BASE_CONFIG, provider: () => cache }}>{children}</SWRConfig>;
  };
}

// 表示だけを切り替える部品(SWR の設定は ProfileHost の中で残したまま)
function ProfileHost({ cache, mounted }: { cache: Cache; mounted: boolean }) {
  return (
    <SWRConfig value={{ ...SWR_BASE_CONFIG, provider: () => cache }}>
      {mounted && <ProfileProbe />}
    </SWRConfig>
  );
}
function ProfileProbe() {
  const { profile } = useAuthProfileData();
  return <p>{profile?.id ?? "読み込み中"}</p>;
}

function stubFetch(handler: (url: string) => Response) {
  const fetchSpy = vi.fn(async (input: RequestInfo | URL) => handler(String(input)));
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("認証・権限の読み込み(SWR)の通信の回数", () => {
  it("同じ key を複数の hook が同時に読んでも、通信は1回にまとめる", async () => {
    const fetchSpy = stubFetch(() => jsonResponse({ id: "U-1" }));
    const { result } = renderHook(
      () => ({ a: useAuthProfileData(), b: useAuthProfileData() }),
      { wrapper: makeWrapper(new Map()) },
    );

    await waitFor(() => expect(result.current.a.profile?.id).toBe("U-1"));
    expect(result.current.b.profile?.id).toBe("U-1");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe("/api/auth/profile");
  });

  it("30秒以内に開き直しても読まない(キャッシュの値をすぐ使う)", async () => {
    const cache = new Map();
    const fetchSpy = stubFetch(() => jsonResponse({ id: "U-1" }));
    const { rerender } = render(<ProfileHost cache={cache} mounted={true} />);
    await waitFor(() => expect(screen.getByText("U-1")).toBeInTheDocument());

    // 表示だけを外して開き直す(SWR の設定は残したまま)
    rerender(<ProfileHost cache={cache} mounted={false} />);
    rerender(<ProfileHost cache={cache} mounted={true} />);
    expect(screen.getByText("U-1")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("失敗した応答は覚えず、次に開いた時に読み直す(ステータスと code を持ったエラーにする)", async () => {
    const cache = new Map();
    let fail = true;
    const fetchSpy = stubFetch(() =>
      fail
        ? jsonResponse({ success: false, message: "障害です" }, 500)
        : jsonResponse({ id: "U-1" }),
    );
    const first = renderHook(() => useAuthProfileData(), { wrapper: makeWrapper(cache) });
    await waitFor(() => expect(first.result.current.error).toBeDefined());
    expect(first.result.current.error).toBeInstanceOf(ApiFetchError);
    expect(first.result.current.error).toMatchObject({ message: "障害です", status: 500 });
    first.unmount();

    fail = false;
    const second = renderHook(() => useAuthProfileData(), { wrapper: makeWrapper(cache) });
    await waitFor(() => expect(second.result.current.profile?.id).toBe("U-1"));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("画面一覧の403(初回のパスワードの変更)は code を持たせ、変更の画面へ移す", async () => {
    const location = { pathname: "/dashboard", origin: "http://localhost:8788", href: "http://localhost:8788/dashboard" };
    vi.stubGlobal("location", location);
    stubFetch(() =>
      jsonResponse({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "変更が必要です" }, 403),
    );

    const { result } = renderHook(() => useScreenPermissionsData(), { wrapper: makeWrapper(new Map()) });
    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(result.current.error).toMatchObject({ status: 403, code: "PASSWORD_CHANGE_REQUIRED" });
    expect(location.href).toBe("http://localhost:8788/force-password-change");
  });

  it("enabled が false の時は読まない", async () => {
    const fetchSpy = stubFetch(() => jsonResponse([]));
    renderHook(() => useScreenPermissionsData(false), { wrapper: makeWrapper(new Map()) });
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("保存の後の読み直し・破棄", () => {
  it("reloadSharedAuthAndSettings で、表示中のプロフィールを読み直し、新しい値を表示する", async () => {
    let name = "変更前";
    const fetchSpy = stubFetch(() => jsonResponse({ id: "U-1", name }));
    const { result } = renderHook(
      () => ({ profile: useAuthProfileData(), mutate: useSWRConfig().mutate }),
      { wrapper: makeWrapper(new Map()) },
    );
    await waitFor(() => expect(result.current.profile.profile?.name).toBe("変更前"));

    name = "変更後";
    act(() => {
      reloadSharedAuthAndSettings(result.current.mutate);
    });

    await waitFor(() => expect(result.current.profile.profile?.name).toBe("変更後"));
    expect(fetchSpy.mock.calls.filter((c) => String(c[0]) === "/api/auth/profile")).toHaveLength(2);
  });

  it("clearSharedAuthAndSettings で、前の値を捨てる(次に読む時は新しい利用者の値を読む)", async () => {
    let name = "前の利用者";
    stubFetch(() => jsonResponse({ id: "U-1", name }));
    const cache = new Map();
    const { result } = renderHook(
      () => ({ profile: useAuthProfileData(), mutate: useSWRConfig().mutate }),
      { wrapper: makeWrapper(cache) },
    );
    await waitFor(() => expect(result.current.profile.profile?.name).toBe("前の利用者"));

    act(() => {
      clearSharedAuthAndSettings(result.current.mutate);
    });
    expect(result.current.profile.profile).toBeUndefined();

    // 認証画面を経由すると SwrProvider の scope が変わり、空のキャッシュで読み直す
    name = "次の利用者";
    const next = renderHook(() => useAuthProfileData(), { wrapper: makeWrapper(new Map()) });
    await waitFor(() => expect(next.result.current.profile?.name).toBe("次の利用者"));
  });
});

describe("画面の移動で読み直す鮮度", () => {
  it("30秒以内の確認では読み直さず、30秒を過ぎていれば読み直す", async () => {
    const fetchSpy = stubFetch(() => jsonResponse({ id: "U-1" }));
    const { result } = renderHook(
      () => ({ profile: useAuthProfileData(), mutate: useSWRConfig().mutate }),
      { wrapper: makeWrapper(new Map()) },
    );
    await waitFor(() => expect(result.current.profile.profile?.id).toBe("U-1"));
    const readAt = Date.now();

    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(readAt + 10_000);
    act(() => revalidateSharedIfStale(result.current.mutate, ["/api/auth/profile"]));
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    nowSpy.mockReturnValue(readAt + 30_000);
    act(() => revalidateSharedIfStale(result.current.mutate, ["/api/auth/profile"]));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
  });

  it("失敗した後は、30秒以内でも次の確認で読み直す", async () => {
    let fail = true;
    const fetchSpy = stubFetch(() => (fail ? jsonResponse({ message: "障害" }, 500) : jsonResponse({ id: "U-1" })));
    const { result } = renderHook(
      () => ({ profile: useAuthProfileData(), mutate: useSWRConfig().mutate }),
      { wrapper: makeWrapper(new Map()) },
    );
    await waitFor(() => expect(result.current.profile.error).toBeDefined());

    fail = false;
    act(() => revalidateSharedIfStale(result.current.mutate, ["/api/auth/profile"]));
    await waitFor(() => expect(result.current.profile.profile?.id).toBe("U-1"));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe("swrAuthFetcher", () => {
  it("成功時は JSON を返し、認証情報つきで読む", async () => {
    const fetchSpy = stubFetch(() => jsonResponse({ id: "U-1" }));
    await expect(swrAuthFetcher("/api/auth/profile")).resolves.toEqual({ id: "U-1" });
    expect(fetchSpy).toHaveBeenCalledWith("/api/auth/profile", { method: "GET", credentials: "include" });
  });
});

describe("利用者が変わった時の読み込みの結果", () => {
  it("前の利用者が数秒以内に読んだ値を、新しい利用者の画面に出さない(画面は作り直される)", async () => {
    let session = "A";
    // 画面の値を読んだ時の利用者を記録する(読み直したかどうかを確かめる)
    const served: string[] = [];
    stubFetch((url) => {
      if (url === AUTH_PROFILE_KEY) return jsonResponse({ id: session });
      if (url === "/api/page-data") {
        served.push(session);
        return jsonResponse({ owner: session });
      }
      return jsonResponse({}, 404);
    });
    // 画面の本体(AppShell と同じく利用者の key で作り直される)
    const shown: string[] = [];
    function Page() {
      const { data } = useSWR<{ owner: string }>("/api/page-data", async (url: string) => {
        const res = await fetch(url);
        return res.json();
      });
      shown.push(data?.owner ?? "loading");
      return <p>{data ? `owner:${data.owner}` : "読み込み中"}</p>;
    }
    // AppShell と同じ組み立て: 認証・権限の読み込み → 利用者の key → 画面。
    // 「切替」は、別のタブで利用者が変わった後にプロフィールを読み直す操作を表す
    function ScopedApp() {
      const { profile } = useAuthProfileData();
      const { mutate } = useSWRConfig();
      const userKey = profile?.id ?? "unknown";
      useResetSharedCacheOnUserChange(userKey);
      return (
        <>
          <button onClick={() => void mutate(AUTH_PROFILE_KEY)}>切替</button>
          <Fragment key={userKey}>
            <Page />
          </Fragment>
        </>
      );
    }
    const cache = new Map();
    render(
      <SWRConfig value={{ ...SWR_BASE_CONFIG, provider: () => cache }}>
        <ScopedApp />
      </SWRConfig>,
    );
    await waitFor(() => expect(screen.getByText("owner:A")).toBeInTheDocument());

    // 別のタブで利用者が変わった想定: 次のプロフィールの読み込みは B を返す
    session = "B";
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切替" }));
    });

    await waitFor(() => expect(screen.getByText("owner:B")).toBeInTheDocument());
    // B の画面になった後は、A の値を一度も表示しない
    const firstB = shown.indexOf("B");
    expect(firstB).toBeGreaterThan(-1);
    expect(shown.slice(firstB)).not.toContain("A");
    // 画面の値は、B の利用者として新しく読み直した(最後に読んだのは B)
    expect(served.at(-1)).toBe("B");
  });
});
