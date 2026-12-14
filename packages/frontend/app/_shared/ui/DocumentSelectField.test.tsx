import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SwrTestWrapper } from "../data/swr-test-wrapper";
import { DocumentSelectField } from "./DocumentSelectField";

// BUG-162: 伝票を「選ぶ」欄のテスト(選んでいる伝票の番号・件名・取引先名を出し、選ぶ・解除を押せる)

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderField(props: Partial<Parameters<typeof DocumentSelectField>[0]> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify([{ id: "P-1", name: "得意先A" }]), { headers: { "Content-Type": "application/json" } })),
  );
  const handlers = { onPick: vi.fn(), onClear: vi.fn() };
  render(<DocumentSelectField label="受注から選ぶ" selected={null} {...handlers} {...props} />, { wrapper: SwrTestWrapper });
  return handlers;
}

describe("DocumentSelectField", () => {
  it("選んでいない時は「指定しない」と出し、解除は出さない", () => {
    const handlers = renderField();
    expect(screen.getByText("受注から選ぶ")).toBeInTheDocument();
    expect(screen.getByText("指定しない")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "解除" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "選ぶ" }));
    expect(handlers.onPick).toHaveBeenCalledTimes(1);
  });

  it("選んでいる伝票の番号・件名・取引先名を出し、解除で onClear を呼ぶ", async () => {
    const handlers = renderField({ selected: { id: "SO-0001", title: "製品X 納入", partnerId: "P-1", note: "受注 SO-0001" } });
    expect(screen.getByText("SO-0001")).toBeInTheDocument();
    expect(screen.getByText("製品X 納入")).toBeInTheDocument();
    expect(await screen.findByText("得意先A")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "解除" }));
    expect(handlers.onClear).toHaveBeenCalledTimes(1);
  });

  it("件名・取引先名が無い時は番号だけを出す(取引先の ID が見つからない時は ID を出す)", () => {
    renderField({ selected: { id: "SO-9", title: null, partnerId: "P-9" } });
    expect(screen.getByText("SO-9")).toBeInTheDocument();
    expect(screen.getByText("P-9")).toBeInTheDocument();
  });

  it("disabled の時は選ぶ・解除を押せない", () => {
    renderField({ selected: { id: "SO-1" }, disabled: true });
    expect(screen.getByRole("button", { name: "選ぶ" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "解除" })).toBeDisabled();
  });
});
