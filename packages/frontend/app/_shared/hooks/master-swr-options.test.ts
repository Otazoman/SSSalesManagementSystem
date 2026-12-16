import { describe, it, expect, vi, afterEach } from "vitest";
import { masterSwrOptions } from "./master-swr-options";
import { useMasterLoadErrors } from "./use-master-load-errors";
import { MASTER_SWR_OPTIONS } from "../data/swr-presets";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("masterSwrOptions", () => {
  it("マスタの preset(5分の重複防止)を引き継ぐ", () => {
    expect(masterSwrOptions("取引先マスタ").dedupingInterval).toBe(MASTER_SWR_OPTIONS.dedupingInterval);
  });

  it("失敗時は『〇〇の取得に失敗しました』を console.error に出す(従来どおり)", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = new Error("boom");
    masterSwrOptions("品目マスタ").onError?.(error, "/api/products", {} as never);
    expect(spy).toHaveBeenCalledWith("品目マスタの取得に失敗しました", error);
  });
});

describe("useMasterLoadErrors", () => {
  it("失敗したマスタだけを、表示名と再読み込みの関数つきで返す", () => {
    const retryA = vi.fn();
    const retryB = vi.fn();
    const failures = useMasterLoadErrors([
      { label: "取引先マスタ", error: undefined, retry: vi.fn() },
      { label: "品目マスタ", error: new Error("x"), retry: retryA },
      { label: "単位マスタ", error: null, retry: vi.fn() },
      { label: "税区分マスタ", error: "failed", retry: retryB },
    ]);
    expect(failures.map((f) => f.label)).toEqual(["品目マスタ", "税区分マスタ"]);
    failures[0].retry();
    expect(retryA).toHaveBeenCalledTimes(1);
  });

  it("失敗が無ければ空配列", () => {
    expect(useMasterLoadErrors([{ label: "取引先マスタ", error: undefined, retry: vi.fn() }])).toEqual([]);
  });
});
