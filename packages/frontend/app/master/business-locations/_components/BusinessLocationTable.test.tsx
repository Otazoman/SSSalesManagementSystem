// TSK-019: BusinessLocationTable のテスト(状態別の操作ボタン・権限による活性制御・地図リンクを確かめる)
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BusinessLocationTable } from "./BusinessLocationTable";
import { BusinessLocationRecord } from "../_types";

const locations: BusinessLocationRecord[] = [
  {
    id: "LOC-001",
    name: "本社",
    postalCode: "100-0001",
    address: "東京都千代田区1-1",
    phoneNumber: "03-0000-0000",
    faxNumber: null,
    status: "active",
    memo: "メモA",
    createdBy: "EMP001",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedBy: "EMP001",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "LOC-002",
    name: "旧拠点",
    postalCode: null,
    address: null,
    phoneNumber: null,
    faxNumber: null,
    status: "suspended",
    memo: null,
    createdBy: "EMP001",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedBy: "EMP001",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

function setup(overrides: Partial<Parameters<typeof BusinessLocationTable>[0]> = {}) {
  const onSelect = vi.fn();
  const onDelete = vi.fn();
  const onSuspend = vi.fn();
  render(
    <BusinessLocationTable
      businessLocations={locations}
      editingId={null}
      onSelect={onSelect}
      onDelete={onDelete}
      onSuspend={onSuspend}
      canUpdate
      canDelete
      {...overrides}
    />,
  );
  return { onSelect, onDelete, onSuspend };
}

describe("BusinessLocationTable", () => {
  it("拠点コード・拠点名・TEL・住所を表示する", () => {
    setup();
    expect(screen.getByText("LOC-001")).toBeInTheDocument();
    expect(screen.getByText("本社")).toBeInTheDocument();
    expect(screen.getByText(/TEL: 03-0000-0000/)).toBeInTheDocument();
    expect(screen.getByText(/東京都千代田区1-1/)).toBeInTheDocument();
  });

  it("住所がある場合は地図で見るリンクを表示する", () => {
    setup();
    const link = screen.getByText("地図で見る").closest("a") as HTMLAnchorElement;
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("href")).toContain(encodeURIComponent("東京都千代田区1-1"));
  });

  it("住所がない拠点では地図リンクを表示しない", () => {
    setup();
    expect(screen.getAllByText("地図で見る")).toHaveLength(1);
  });

  it("編集中の行は「調整中」と表示する", () => {
    setup({ editingId: "LOC-001" });
    expect(screen.getByRole("button", { name: "調整中" })).toBeInTheDocument();
  });

  it("suspended以外は無効化ボタン、suspendedは完全削除ボタンを表示する", () => {
    setup();
    expect(screen.getByRole("button", { name: "無効化" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "完全に削除 🗑️" })).toBeInTheDocument();
  });

  it("行クリックでonSelectを呼ぶ", async () => {
    const { onSelect } = setup();
    await userEvent.click(screen.getByText("本社"));
    expect(onSelect).toHaveBeenCalledWith(locations[0]);
  });

  it("無効化ボタンはonSuspendを呼び、行クリックへ伝播しない", async () => {
    const { onSelect, onSuspend } = setup();
    await userEvent.click(screen.getByRole("button", { name: "無効化" }));
    expect(onSuspend).toHaveBeenCalledWith(locations[0]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("完全に削除ボタンはonDeleteにid・nameを渡す", async () => {
    const { onDelete } = setup();
    await userEvent.click(screen.getByRole("button", { name: "完全に削除 🗑️" }));
    expect(onDelete).toHaveBeenCalledWith("LOC-002", "旧拠点");
  });

  it("canSuspend:falseの場合は無効化ボタンが無効になる", () => {
    setup({ canSuspend: false });
    expect(screen.getByRole("button", { name: "無効化" })).toBeDisabled();
  });

  it("canDelete:falseの場合は完全に削除ボタンが無効になる", () => {
    setup({ canDelete: false });
    expect(screen.getByRole("button", { name: "完全に削除 🗑️" })).toBeDisabled();
  });

  it("onSuspendが渡されない場合は無効化ボタンを表示しない", () => {
    setup({ onSuspend: undefined });
    expect(screen.queryByRole("button", { name: "無効化" })).not.toBeInTheDocument();
  });

  it("canUpdate:falseの場合は変更ボタンが無効になる", () => {
    setup({ canUpdate: false });
    screen.getAllByRole("button", { name: "変更" }).forEach((btn) => expect(btn).toBeDisabled());
  });
});
