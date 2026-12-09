// TSK-019: useR2Explorer のテスト(バケット/一覧の取得・フォルダ移動・削除/リネーム/ダウンロード/アップロードの送信と失敗)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { useR2Explorer } from "./useR2Explorer";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const buckets = [
  { key: "system", label: "システム" },
  { key: "quotes", label: "見積" },
];

const rootListing = {
  currentPrefix: "",
  parentPrefix: null,
  items: [
    { name: "docs", path: "docs/", type: "folder" as const },
    { name: "logo.png", path: "logo.png", type: "file" as const, size: 10 },
  ],
};

const docsListing = {
  currentPrefix: "docs/",
  parentPrefix: "",
  items: [{ name: "a.txt", path: "docs/a.txt", type: "file" as const, size: 3 }],
};

// バケット一覧・一覧の応答を返す標準の fetch。それ以外は handler で上書きする
function stubFetch(extra?: (url: string, init?: RequestInit) => Response | undefined) {
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const res = extra?.(url, init);
    if (res) return res;
    if (url === "/api/r2-explorer/buckets") return jsonResponse(buckets);
    if (url.startsWith("/api/r2-explorer/objects?")) {
      const prefix = new URL(url, "http://localhost").searchParams.get("prefix");
      return jsonResponse(prefix === "docs/" ? docsListing : rootListing);
    }
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

async function mountReady() {
  const hook = renderHook(() => useR2Explorer(), { wrapper: SwrTestWrapper });
  await waitFor(() => expect(hook.result.current.result).not.toBeNull());
  return hook;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useR2Explorer: バケットと一覧の取得", () => {
  it("最初のバケットを選び、その直下の一覧を取得する", async () => {
    const spy = stubFetch();

    const { result } = await mountReady();

    expect(result.current.buckets).toEqual(buckets);
    expect(result.current.bucket).toBe("system");
    expect(result.current.prefix).toBe("");
    expect(result.current.result?.items).toHaveLength(2);
    expect(result.current.loading).toBe(false);
    const listUrl = spy.mock.calls.map((c) => String(c[0])).find((u) => u.startsWith("/api/r2-explorer/objects?"));
    expect(listUrl).toBe("/api/r2-explorer/objects?bucket=system&prefix=");
  });

  it("バケット一覧の取得に失敗したらエラーを出す", async () => {
    stubFetch((url) => (url === "/api/r2-explorer/buckets" ? jsonResponse({ message: "権限がありません" }, 403) : undefined));

    const { result } = renderHook(() => useR2Explorer(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.error).toBe("権限がありません"));
    expect(result.current.bucket).toBe("");
  });

  it("一覧の取得に失敗したらエラーを出し、結果を空にする", async () => {
    stubFetch((url) =>
      url.startsWith("/api/r2-explorer/objects?") ? jsonResponse({ message: "バケットが見つかりません" }, 404) : undefined,
    );

    const { result } = renderHook(() => useR2Explorer(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.error).toBe("バケットが見つかりません"));
    expect(result.current.result).toBeNull();
    expect(result.current.loading).toBe(false);
  });
});

describe("useR2Explorer: 移動", () => {
  it("フォルダを開くと prefix を変えて一覧を取り直し、上へ戻ると親の prefix に戻る", async () => {
    const spy = stubFetch();
    const { result } = await mountReady();

    act(() => {
      result.current.handleOpenFolder({ name: "docs", path: "docs/", type: "folder" });
    });
    await waitFor(() => expect(result.current.prefix).toBe("docs/"));
    await waitFor(() => expect(result.current.result?.currentPrefix).toBe("docs/"));
    expect(spy.mock.calls.map((c) => String(c[0]))).toContain("/api/r2-explorer/objects?bucket=system&prefix=docs%2F");

    act(() => {
      result.current.handleNavigateUp();
    });
    await waitFor(() => expect(result.current.prefix).toBe(""));
  });

  it("ファイルは開けない(prefix が変わらない)", async () => {
    stubFetch();
    const { result } = await mountReady();

    act(() => {
      result.current.handleOpenFolder({ name: "logo.png", path: "logo.png", type: "file" });
    });

    expect(result.current.prefix).toBe("");
  });

  it("バケットを選ぶと prefix を空に戻して、そのバケットの一覧を取る", async () => {
    const spy = stubFetch();
    const { result } = await mountReady();

    act(() => {
      result.current.handleSelectBucket("quotes");
    });

    await waitFor(() => expect(result.current.bucket).toBe("quotes"));
    expect(result.current.prefix).toBe("");
    await waitFor(() =>
      expect(spy.mock.calls.map((c) => String(c[0]))).toContain("/api/r2-explorer/objects?bucket=quotes&prefix="),
    );
  });
});

describe("useR2Explorer: 削除", () => {
  it("確認でキャンセルしたら削除の通信はしない", async () => {
    const spy = stubFetch();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { result } = await mountReady();

    let ok = true;
    await act(async () => {
      ok = await result.current.handleDelete({ name: "logo.png", path: "logo.png", type: "file" });
    });

    expect(ok).toBe(false);
    expect(spy.mock.calls.some((c) => String(c[0]).includes("/delete"))).toBe(false);
  });

  it("確認したら bucket と key を POST し、成功メッセージを出して一覧を取り直す", async () => {
    const spy = stubFetch((url) =>
      url === "/api/r2-explorer/objects/delete" ? jsonResponse({ message: "削除しました" }) : undefined,
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { result } = await mountReady();

    let ok = false;
    await act(async () => {
      ok = await result.current.handleDelete({ name: "logo.png", path: "logo.png", type: "file" });
    });

    expect(ok).toBe(true);
    const call = spy.mock.calls.find((c) => String(c[0]) === "/api/r2-explorer/objects/delete");
    expect(call?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ bucket: "system", key: "logo.png" });
    expect(result.current.message).toBe("削除しました");
  });

  it("フォルダは削除対象にしない", async () => {
    stubFetch();
    const { result } = await mountReady();

    let ok = true;
    await act(async () => {
      ok = await result.current.handleDelete({ name: "docs", path: "docs/", type: "folder" });
    });

    expect(ok).toBe(false);
  });
});

describe("useR2Explorer: リネーム", () => {
  it("同じフォルダ内で名前だけ変えた新しいキーを送る", async () => {
    const spy = stubFetch((url) =>
      url === "/api/r2-explorer/objects/rename" ? jsonResponse({ message: "変更しました" }) : undefined,
    );
    const { result } = await mountReady();

    let ok = false;
    await act(async () => {
      ok = await result.current.handleRename({ name: "a.txt", path: "docs/a.txt", type: "file" }, "  b.txt ");
    });

    expect(ok).toBe(true);
    const call = spy.mock.calls.find((c) => String(c[0]) === "/api/r2-explorer/objects/rename");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      bucket: "system",
      oldKey: "docs/a.txt",
      newKey: "docs/b.txt",
    });
    expect(result.current.message).toBe("変更しました");
  });

  it("名前が空、または同じ名前のときは通信しない", async () => {
    const spy = stubFetch();
    const { result } = await mountReady();
    const item = { name: "logo.png", path: "logo.png", type: "file" as const };

    let emptyOk = true;
    let sameOk = true;
    await act(async () => {
      emptyOk = await result.current.handleRename(item, "   ");
      sameOk = await result.current.handleRename(item, "logo.png");
    });

    expect(emptyOk).toBe(false);
    expect(sameOk).toBe(false);
    expect(spy.mock.calls.some((c) => String(c[0]).includes("/rename"))).toBe(false);
  });

  it("サーバーがエラーを返したらエラーを出して false を返す", async () => {
    stubFetch((url) =>
      url === "/api/r2-explorer/objects/rename" ? jsonResponse({ message: "同名のファイルが既に存在します" }, 409) : undefined,
    );
    const { result } = await mountReady();

    let ok = true;
    await act(async () => {
      ok = await result.current.handleRename({ name: "logo.png", path: "logo.png", type: "file" }, "x.png");
    });

    expect(ok).toBe(false);
    expect(result.current.error).toBe("同名のファイルが既に存在します");
  });
});

describe("useR2Explorer: ダウンロード", () => {
  it("bucket と key を付けて download を取得し、元のファイル名で保存する", async () => {
    const spy = stubFetch((url) =>
      url.startsWith("/api/r2-explorer/objects/download?") ? new Response(new Blob(["a,b"]), { status: 200 }) : undefined,
    );
    const createSpy = vi.fn(() => "blob:r2-dummy");
    const revokeSpy = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createSpy, revokeObjectURL: revokeSpy }));
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(`${this.getAttribute("download")}|${this.href}`);
    });
    const { result } = await mountReady();

    await act(async () => {
      await result.current.handleDownload({ name: "logo.png", path: "logo.png", type: "file" });
    });

    const call = spy.mock.calls.find((c) => String(c[0]).startsWith("/api/r2-explorer/objects/download?"));
    expect(String(call?.[0])).toBe("/api/r2-explorer/objects/download?bucket=system&key=logo.png");
    expect(call?.[1]).toMatchObject({ credentials: "include" });
    expect(downloads).toEqual(["logo.png|blob:r2-dummy"]);
    expect(revokeSpy).toHaveBeenCalledWith("blob:r2-dummy");
  });

  it("保存用のリンクはページに付けてから押し、押したあとに外す(他の保存処理と同じ手順)", async () => {
    stubFetch((url) =>
      url.startsWith("/api/r2-explorer/objects/download?") ? new Response(new Blob(["a,b"]), { status: 200 }) : undefined,
    );
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:r2-attached"), revokeObjectURL: vi.fn() }));
    const attachedOnClick: boolean[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      attachedOnClick.push(this.isConnected);
    });
    const { result } = await mountReady();

    await act(async () => {
      await result.current.handleDownload({ name: "logo.png", path: "logo.png", type: "file" });
    });

    expect(attachedOnClick).toEqual([true]);
    expect(document.querySelectorAll("a[download]").length).toBe(0);
  });

  it("日本語のファイル名も URL の key にそのまま載せ、保存名は item.name を使う", async () => {
    const spy = stubFetch((url) =>
      url.startsWith("/api/r2-explorer/objects/download?") ? new Response(new Blob(["x"]), { status: 200 }) : undefined,
    );
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:jp"), revokeObjectURL: vi.fn() }));
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(String(this.getAttribute("download")));
    });
    const { result } = await mountReady();

    await act(async () => {
      await result.current.handleDownload({ name: "見積書.pdf", path: "見積書.pdf", type: "file" });
    });

    const call = spy.mock.calls.find((c) => String(c[0]).startsWith("/api/r2-explorer/objects/download?"));
    expect(new URL(String(call?.[0]), "http://localhost").searchParams.get("key")).toBe("見積書.pdf");
    expect(downloads).toEqual(["見積書.pdf"]);
  });

  it("取得に失敗したらサーバーのメッセージをエラーに出し、保存はしない", async () => {
    stubFetch((url) =>
      url.startsWith("/api/r2-explorer/objects/download?") ? jsonResponse({ message: "ファイルが見つかりません" }, 404) : undefined,
    );
    const createSpy = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createSpy, revokeObjectURL: vi.fn() }));
    const { result } = await mountReady();

    await act(async () => {
      await result.current.handleDownload({ name: "logo.png", path: "logo.png", type: "file" });
    });

    expect(result.current.error).toBe("ファイルが見つかりません");
    expect(createSpy).not.toHaveBeenCalled();
  });

  it("フォルダはダウンロードしない", async () => {
    const spy = stubFetch();
    const { result } = await mountReady();

    await act(async () => {
      await result.current.handleDownload({ name: "docs", path: "docs/", type: "folder" });
    });

    expect(spy.mock.calls.some((c) => String(c[0]).includes("/download"))).toBe(false);
  });
});

describe("useR2Explorer: アップロード", () => {
  it("現在のバケット・フォルダへ FormData で送り、成功メッセージを出す", async () => {
    const spy = stubFetch((url) =>
      url === "/api/r2-explorer/objects/upload" ? jsonResponse({ message: "アップロードしました" }) : undefined,
    );
    const { result } = await mountReady();

    let ok = false;
    await act(async () => {
      ok = await result.current.handleUpload(new File(["a"], "new.txt"));
    });

    expect(ok).toBe(true);
    const call = spy.mock.calls.find((c) => String(c[0]) === "/api/r2-explorer/objects/upload");
    const form = call?.[1]?.body as FormData;
    expect(form.get("bucket")).toBe("system");
    expect(form.get("prefix")).toBe("");
    expect(form.get("file")).toBeInstanceOf(File);
    expect(form.has("overwrite")).toBe(false);
    expect(result.current.message).toBe("アップロードしました");
  });

  it("同名ファイルがあり、確認で承認したら overwrite を付けて送り直す", async () => {
    let uploadCount = 0;
    const spy = stubFetch((url) => {
      if (url !== "/api/r2-explorer/objects/upload") return undefined;
      uploadCount += 1;
      return uploadCount === 1
        ? jsonResponse({ message: "同名のファイルが既に存在します" }, 409)
        : jsonResponse({ message: "上書きしました" });
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { result } = await mountReady();

    let ok = false;
    await act(async () => {
      ok = await result.current.handleUpload(new File(["a"], "logo.png"));
    });

    expect(ok).toBe(true);
    const uploads = spy.mock.calls.filter((c) => String(c[0]) === "/api/r2-explorer/objects/upload");
    expect(uploads).toHaveLength(2);
    expect((uploads[1][1]?.body as FormData).get("overwrite")).toBe("true");
    expect(result.current.message).toBe("上書きしました");
  });

  it("同名ファイルがあり、確認でキャンセルしたら送り直さず false を返す", async () => {
    const spy = stubFetch((url) =>
      url === "/api/r2-explorer/objects/upload" ? jsonResponse({ message: "同名のファイルが既に存在します" }, 409) : undefined,
    );
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { result } = await mountReady();

    let ok = true;
    await act(async () => {
      ok = await result.current.handleUpload(new File(["a"], "logo.png"));
    });

    expect(ok).toBe(false);
    const uploads = spy.mock.calls.filter((c) => String(c[0]) === "/api/r2-explorer/objects/upload");
    expect(uploads).toHaveLength(1);
  });

  it("同名以外のエラーはエラーを出して false を返す", async () => {
    stubFetch((url) =>
      url === "/api/r2-explorer/objects/upload" ? jsonResponse({ message: "容量の上限を超えています" }, 413) : undefined,
    );
    const { result } = await mountReady();

    let ok = true;
    await act(async () => {
      ok = await result.current.handleUpload(new File(["a"], "big.bin"));
    });

    expect(ok).toBe(false);
    expect(result.current.error).toBe("容量の上限を超えています");
  });
});
