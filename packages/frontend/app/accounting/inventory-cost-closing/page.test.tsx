import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";

const h = vi.hoisted(() => ({
  perms: { canRead: true, canUpdate: true, loading: false } as Record<string, unknown>,
  confirm: vi.fn(async () => true),
}));

vi.mock("../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => h.perms,
}));
vi.mock("../../_shared/hooks/use-confirm", () => ({
  useConfirm: () => h.confirm,
}));

async function importPage() {
  const mod = await import("./page");
  return mod.default;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const CLOSING_OCT = {
  month: "2025-10",
  closedAt: "2026-11-30T01:00:00.000Z",
  closedBy: "EMP001",
  memo: null,
  warning: true,
};
const CLOSING_NOV = {
  month: "2025-11",
  closedAt: "2026-12-01T01:00:00.000Z",
  closedBy: "EMP001",
  memo: null,
  warning: false,
};

const STATUS_CLOSED = {
  currentMonth: "2026-12",
  closableUntilMonth: "2026-11",
  hasClosing: true,
  latestClosedMonth: "2025-11",
  nextMonth: "2025-12",
  warningCount: 1,
  closings: [CLOSING_OCT, CLOSING_NOV],
  openingCosts: { csvCount: 1, autoCount: 2 },
};

const STATUS_EMPTY = {
  currentMonth: "2026-12",
  closableUntilMonth: "2026-11",
  hasClosing: false,
  latestClosedMonth: null,
  nextMonth: null,
  warningCount: 0,
  closings: [],
  openingCosts: { csvCount: 0, autoCount: 0 },
};

const OPENING_COSTS = [
  { itemId: "ITEM-A", itemName: "品目A", unitCost: 200, source: "AUTO", updatedAt: "2026-11-30T01:00:00.000Z" },
  { itemId: "ITEM-E", itemName: "品目E", unitCost: 400, source: "CSV", updatedAt: "2026-11-30T01:00:00.000Z" },
];

const DETAIL_OCT = {
  month: "2025-10",
  closedAt: "2026-11-30T01:00:00.000Z",
  closedBy: "EMP001",
  warning: true,
  data: [
    {
      itemId: "ITEM-A",
      itemName: "品目A",
      openingQuantity: 10,
      openingValue: 2000,
      purchaseQuantity: 8,
      purchaseValue: 2300,
      closingQuantity: 13,
      closingValue: 3106,
      unitCost: 238.89,
    },
  ],
  pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
};

const RECLOSE_STEP_1 = {
  success: true,
  message: "2025-10 を計算しました",
  processedMonths: ["2025-10"],
  nextMonth: "2025-11",
  done: false,
};
const RECLOSE_STEP_2 = {
  success: true,
  message: "2025-11 を計算しました",
  processedMonths: ["2025-11"],
  nextMonth: null,
  done: true,
};

/** URL と メソッドで応答を決める fetch の代わり。呼ばれた POST の本文も記録する */
function stubApi(options: { status: unknown; reclose?: unknown[]; closeResult?: unknown }) {
  const posted: { url: string; body: unknown }[] = [];
  const recloseQueue = [...(options.reclose ?? [])];
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "POST") {
      const body = init?.body && typeof init.body === "string" ? JSON.parse(init.body) : null;
      posted.push({ url, body });
      if (url.endsWith("/close")) return json(options.closeResult ?? { success: true, message: "締めました", processedMonths: [], nextMonth: null, done: true });
      if (url.endsWith("/reclose")) return json(recloseQueue.shift() ?? RECLOSE_STEP_2);
      return json({ success: true, message: "取り込みました" });
    }
    if (url.includes("/api/inventory-cost-closing/status")) return json(options.status);
    if (url.includes("/api/inventory-cost-closing/opening-costs")) return json(OPENING_COSTS);
    if (url.includes("/api/inventory-cost-closing/months/2025-10")) return json(DETAIL_OCT);
    return json({ message: "not found" }, 404);
  });
  return { fetchSpy, posted };
}

beforeEach(() => {
  h.perms = { canRead: true, canUpdate: true, loading: false };
  h.confirm.mockReset();
  h.confirm.mockImplementation(async () => true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("在庫の月次の締め(画面)", () => {
  it("閲覧の権限が無ければ、画面の中身を出さずに案内する", async () => {
    h.perms = { canRead: false, canUpdate: false, loading: false };
    stubApi({ status: STATUS_CLOSED });
    const Page = await importPage();
    render(<SwrTestWrapper><Page /></SwrTestWrapper>);
    expect(screen.getByText(/この画面を閲覧する権限がありません/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "締めた月" })).not.toBeInTheDocument();
  });

  it("閲覧のみの利用者: 締めた月と警告は見えるが、締め・締め直し・CSV の取込はできない", async () => {
    h.perms = { canRead: true, canUpdate: false, loading: false };
    stubApi({ status: STATUS_CLOSED });
    const Page = await importPage();
    render(<SwrTestWrapper><Page /></SwrTestWrapper>);

    expect(await screen.findByText("2025年10月")).toBeInTheDocument();
    expect(screen.getByText("締め直してください")).toBeInTheDocument();
    expect(screen.getByText("締めた後に仕入の変更があります。締め直してください")).toBeInTheDocument();
    // 締める・締め直すの操作は出ない(締めるボタンは無効)
    expect(screen.queryByRole("button", { name: "この月から締め直す" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2025年12月 を締める" })).toBeDisabled();
    expect(screen.getByText("CSV の取込には、この画面の更新の権限が必要です。")).toBeInTheDocument();
  });

  it("締めた月の「明細」を押すと、その月の品目ごとの行(期首・仕入・期末・単価)が出る", async () => {
    const { fetchSpy } = stubApi({ status: STATUS_CLOSED });
    const Page = await importPage();
    render(<SwrTestWrapper><Page /></SwrTestWrapper>);

    fireEvent.click((await screen.findAllByRole("button", { name: "明細" }))[0]);
    expect(await screen.findByText("品目A")).toBeInTheDocument();
    expect(screen.getByText("2025年10月 の明細")).toBeInTheDocument();
    expect(screen.getByText("238.89")).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes("/months/2025-10?page=1&limit=50"))).toBe(true);
  });

  it("最初の締め: 月を選んで締めると、確認のあと POST /close が呼ばれ、結果のメッセージが出る", async () => {
    const { posted } = stubApi({
      status: STATUS_EMPTY,
      closeResult: { success: true, message: "2026-11 を締めました", processedMonths: ["2026-11"], nextMonth: null, done: true },
    });
    const Page = await importPage();
    const { container } = render(<SwrTestWrapper><Page /></SwrTestWrapper>);

    await screen.findByText("まだ1か月も締めていません。最初に締める月を選んでください(以後は、締めた月の翌月だけを締められます。期首の単価は、その時点の単価の CSV か自動計算を使います)。");
    const monthInput = container.querySelector('input[type="month"]') as HTMLInputElement;
    expect(monthInput.value).toBe("2026-11");

    fireEvent.click(screen.getByRole("button", { name: "2026年11月 を締める" }));
    await waitFor(() => expect(h.confirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(posted).toEqual([{ url: "/api/inventory-cost-closing/close", body: { month: "2026-11" } }]));
    expect(await screen.findByText("2026-11 を締めました")).toBeInTheDocument();
  });

  it("確認で取り消したら締めない", async () => {
    h.confirm.mockImplementation(async () => false);
    const { posted } = stubApi({ status: STATUS_CLOSED });
    const Page = await importPage();
    render(<SwrTestWrapper><Page /></SwrTestWrapper>);
    fireEvent.click(await screen.findByRole("button", { name: "2025年12月 を締める" }));
    await waitFor(() => expect(h.confirm).toHaveBeenCalled());
    expect(posted).toHaveLength(0);
  });

  it("締め直し: 続きがある間は nextMonth で繰り返し、完了のメッセージを出す", async () => {
    const { posted } = stubApi({ status: STATUS_CLOSED, reclose: [RECLOSE_STEP_1, RECLOSE_STEP_2] });
    const Page = await importPage();
    render(<SwrTestWrapper><Page /></SwrTestWrapper>);

    fireEvent.click((await screen.findAllByRole("button", { name: "この月から締め直す" }))[0]);
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted.map((p) => p.body)).toEqual([{ fromMonth: "2025-10" }, { fromMonth: "2025-11" }]);
    expect(await screen.findByText("2025-10 から最後に締めた月まで、締め直しが完了しました(2 か月)")).toBeInTheDocument();
  });

  it("期首の単価: 出どころ(自動・CSV)が分かる表示になる", async () => {
    stubApi({ status: STATUS_CLOSED });
    const Page = await importPage();
    render(<SwrTestWrapper><Page /></SwrTestWrapper>);
    // 説明文の中の「自動(AUTO)」と、表の出どころの欄の両方に出る
    expect((await screen.findAllByText("自動(AUTO)")).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("CSV")).toBeInTheDocument();
    expect(screen.getByText("CSV 1 件 / 自動 2 件")).toBeInTheDocument();
  });
});
