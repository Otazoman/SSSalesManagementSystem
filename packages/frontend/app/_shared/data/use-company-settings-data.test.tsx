import { describe, it, expect, vi, afterEach } from "vitest";
import type { ReactNode } from "react";
import { SWRConfig, type Cache } from "swr";
import { render, renderHook, screen, waitFor, act } from "@testing-library/react";
import type { CompanySettingsClientResponse } from "shared/admin/company-settings";
import { useCompanySettingsData, useLoadCompanySettings } from "./use-company-settings-data";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function stubSettings(companyName: () => string) {
  const fetchSpy = vi.fn<(url: string) => Promise<Response>>(async () =>
    jsonResponse({ company_name: companyName() }),
  );
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

// 同じ cache を使う(1つのテストの中で、画面を開き直した時の挙動を確かめるため)
function makeWrapper(cache: Cache) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <SWRConfig value={{ provider: () => cache }}>{children}</SWRConfig>;
  };
}

// 表示だけを切り替えるための部品(SWR の設定は Host の中で残したまま、hook を使う側だけ付け外しする)
function Probe({ fresh, onLoad }: { fresh: boolean; onLoad: (s: CompanySettingsClientResponse) => void }) {
  const { settings } = useCompanySettingsData({ fresh, onLoad });
  return <p>{settings?.company_name ?? "読み込み中"}</p>;
}

function Host({
  cache,
  mounted,
  fresh,
  onLoad,
}: {
  cache: Cache;
  mounted: boolean;
  fresh: boolean;
  onLoad: (s: CompanySettingsClientResponse) => void;
}) {
  return (
    <SWRConfig value={{ provider: () => cache }}>{mounted && <Probe fresh={fresh} onLoad={onLoad} />}</SWRConfig>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useCompanySettingsData", () => {
  it("会社設定を読み、/api/company-settings を1回だけ呼ぶ", async () => {
    const fetchSpy = stubSettings(() => "テスト会社");
    const { result } = renderHook(() => useCompanySettingsData(), {
      wrapper: makeWrapper(new Map()),
    });

    await waitFor(() => expect(result.current.settings?.company_name).toBe("テスト会社"));
    expect(result.current.error).toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe("/api/company-settings");
  });

  it("通常の画面は、30秒以内に開き直しても読み直さない(キャッシュを使う)", async () => {
    const fetchSpy = stubSettings(() => "テスト会社");
    const cache = new Map();
    const { rerender } = render(<Host cache={cache} mounted={true} fresh={false} onLoad={() => {}} />);
    await waitFor(() => expect(screen.getByText("テスト会社")).toBeInTheDocument());

    // 表示だけを外して開き直す(同じ SWR の設定の中で、キャッシュが残っているか確かめる)
    rerender(<Host cache={cache} mounted={false} fresh={false} onLoad={() => {}} />);
    rerender(<Host cache={cache} mounted={true} fresh={false} onLoad={() => {}} />);

    expect(screen.getByText("テスト会社")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("編集画面(fresh)は開き直すたびに読み直し、onLoad で受け取る", async () => {
    let name = "保存前";
    const fetchSpy = stubSettings(() => name);
    const cache = new Map();
    const onLoad = vi.fn<(s: CompanySettingsClientResponse) => void>();
    const { rerender } = render(<Host cache={cache} mounted={true} fresh={true} onLoad={onLoad} />);
    await waitFor(() => expect(onLoad).toHaveBeenCalledTimes(1));

    rerender(<Host cache={cache} mounted={false} fresh={true} onLoad={onLoad} />);
    name = "保存後";
    rerender(<Host cache={cache} mounted={true} fresh={true} onLoad={onLoad} />);
    await waitFor(() => expect(onLoad).toHaveBeenCalledTimes(2));
    expect(onLoad.mock.calls[1][0].company_name).toBe("保存後");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("useLoadCompanySettings で読んだ結果は、表示中の会社設定の hook にも反映される", async () => {
    let name = "変更前";
    const fetchSpy = stubSettings(() => name);
    const { result } = renderHook(
      () => ({ data: useCompanySettingsData(), load: useLoadCompanySettings() }),
      { wrapper: makeWrapper(new Map()) },
    );
    await waitFor(() => expect(result.current.data.settings?.company_name).toBe("変更前"));

    name = "変更後";
    await act(async () => {
      await result.current.load();
    });

    expect(result.current.data.settings?.company_name).toBe("変更後");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
