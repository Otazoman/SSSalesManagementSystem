import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useListSelection } from "./use-list-selection";
import { useSelectAllMatching } from "./use-select-all-matching";
import { BULK_SELECT_MAX, bulkSelectTooManyMessage } from "shared/validation/bulk-select";

interface Row {
  id: string;
  status: string;
}

const LIST_URL = "/api/sales-orders?id=SO&status=APPROVED&page=2&limit=50&sortBy=id&sortOrder=asc";
const SELECT_ALL = "/api/sales-orders/select-all";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function setup(listUrl: string | null, rowsFromServer: Response) {
  const fetchSpy = vi.fn<(url: string) => Promise<Response>>(async () => rowsFromServer);
  vi.stubGlobal("fetch", fetchSpy);
  const hook = renderHook(() => {
    const selection = useListSelection<Row>({
      getId: (r) => r.id,
      resetKey: "k",
      isSelectable: (r) => r.status === "APPROVED",
    });
    const all = useSelectAllMatching<Row>({ selectAllPath: SELECT_ALL, listUrl, addRows: selection.addRows });
    return { selection, all };
  });
  return { ...hook, fetchSpy };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useSelectAllMatching", () => {
  it("適用中の条件の URL で全件を取得し、page・limit・並び順は付けない", async () => {
    const { result, fetchSpy } = setup(
      LIST_URL,
      jsonResponse({ items: [{ id: "A", status: "APPROVED" }] }),
    );

    await act(async () => {
      await result.current.all.selectAllMatching();
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe("/api/sales-orders/select-all?id=SO&status=APPROVED");
  });

  it("取得した行を選択に加え、件数を案内する", async () => {
    const { result } = setup(
      LIST_URL,
      jsonResponse({
        items: [
          { id: "A", status: "APPROVED" },
          { id: "B", status: "APPROVED" },
          { id: "C", status: "APPROVED" },
        ],
      }),
    );

    await act(async () => {
      await result.current.all.selectAllMatching();
    });

    expect(result.current.selection.count).toBe(3);
    expect(result.current.all.notice).toEqual({ tone: "info", text: "条件に合う 3 件を選びました" });
    expect(result.current.all.loading).toBe(false);
  });

  it("選択できない行は加えず、選べた件数と全件数を案内する", async () => {
    const { result } = setup(
      LIST_URL,
      jsonResponse({
        items: [
          { id: "A", status: "APPROVED" },
          { id: "B", status: "DRAFT" },
          { id: "C", status: "APPROVED" },
        ],
      }),
    );

    await act(async () => {
      await result.current.all.selectAllMatching();
    });

    expect(result.current.selection.selectedIds.sort()).toEqual(["A", "C"]);
    expect(result.current.all.notice?.text).toBe("条件に合う 3 件のうち、選択できる 2 件を選びました");
  });

  it("上限超過の 400 は、サーバーの案内文をそのまま error として出し、選択しない", async () => {
    const message = bulkSelectTooManyMessage(BULK_SELECT_MAX);
    const { result } = setup(LIST_URL, jsonResponse({ success: false, message }, 400));

    await act(async () => {
      await result.current.all.selectAllMatching();
    });

    expect(result.current.all.notice).toEqual({ tone: "error", text: message });
    expect(result.current.selection.count).toBe(0);
  });

  it("一覧の URL が無い時は取得しない(押せない状態)", async () => {
    const { result, fetchSpy } = setup(null, jsonResponse({ items: [] }));

    expect(result.current.all.available).toBe(false);
    await act(async () => {
      await result.current.all.selectAllMatching();
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
