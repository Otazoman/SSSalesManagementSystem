import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, render, screen, fireEvent } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { useChartVisibility, CHART_VISIBILITY_STORAGE_KEY, resetChartVisibilityForTest } from "./use-chart-visibility";
import { ChartVisibilityToggle } from "./ChartVisibilityToggle";

beforeEach(() => {
  window.localStorage.clear();
  resetChartVisibilityForTest();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  resetChartVisibilityForTest();
});

describe("useChartVisibility", () => {
  it("保存が無ければ表示する(既定は true)", () => {
    const { result } = renderHook(() => useChartVisibility());
    expect(result.current.showChart).toBe(true);
  });

  it("切り替えると即時に localStorage へ保存され、値が変わる", () => {
    const { result } = renderHook(() => useChartVisibility());
    act(() => result.current.setShowChart(false));
    expect(result.current.showChart).toBe(false);
    expect(window.localStorage.getItem(CHART_VISIBILITY_STORAGE_KEY)).toBe("false");

    act(() => result.current.setShowChart(true));
    expect(result.current.showChart).toBe(true);
    expect(window.localStorage.getItem(CHART_VISIBILITY_STORAGE_KEY)).toBe("true");
  });

  it("保存された false を読むと、表示しない状態で始まる", () => {
    window.localStorage.setItem(CHART_VISIBILITY_STORAGE_KEY, "false");
    const { result } = renderHook(() => useChartVisibility());
    expect(result.current.showChart).toBe(false);
  });

  it("想定外の値が保存されていれば既定(表示する)に戻す", () => {
    window.localStorage.setItem(CHART_VISIBILITY_STORAGE_KEY, "no");
    const { result } = renderHook(() => useChartVisibility());
    expect(result.current.showChart).toBe(true);
  });

  it("localStorage が読めなくても例外にならず、表示する(既定)で始まる", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    const { result } = renderHook(() => useChartVisibility());
    expect(result.current.showChart).toBe(true);
  });

  it("localStorage に書けなくても例外にならず、画面を開いている間はメモリの値で切り替わる", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    const { result } = renderHook(() => useChartVisibility());
    act(() => result.current.setShowChart(false));
    expect(result.current.showChart).toBe(false);
    act(() => result.current.setShowChart(true));
    expect(result.current.showChart).toBe(true);
  });

  it("サーバーの描画では localStorage を読まず、既定(表示する)で描く", () => {
    window.localStorage.setItem(CHART_VISIBILITY_STORAGE_KEY, "false");
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    function Probe() {
      const { showChart } = useChartVisibility();
      return <p>{showChart ? "show" : "hide"}</p>;
    }
    const html = renderToString(<Probe />);
    expect(html).toBe("<p>show</p>");
    expect(getItem).not.toHaveBeenCalled();
  });
});

describe("ChartVisibilityToggle", () => {
  it("チェックを外すと保存されてグラフの表示が切り替わる、再描画しても保たれる", () => {
    const { unmount } = render(<ChartVisibilityToggle />);
    const box = screen.getByRole("checkbox", { name: "グラフを表示する" }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(box.checked).toBe(false);
    expect(window.localStorage.getItem(CHART_VISIBILITY_STORAGE_KEY)).toBe("false");
    unmount();

    render(<ChartVisibilityToggle />);
    expect((screen.getByRole("checkbox", { name: "グラフを表示する" }) as HTMLInputElement).checked).toBe(false);
  });
});
