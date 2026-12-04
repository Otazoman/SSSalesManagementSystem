// TSK-019: ItemReorderSettingForm のテスト(権限・承認待ち・閲覧専用による編集可否と送信ボタン文言を確かめる)
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ItemReorderSettingForm } from "./ItemReorderSettingForm";
import { ItemReorderSettingRecord } from "../_types";

const mockHook = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

vi.mock("../_hooks/useItemReorderSettingForm", () => ({
  useItemReorderSettingForm: () => mockHook.current,
}));

const items = [{ id: "ITM-001", name: "ネジA" }];
const warehouses = [{ id: "WH-01", name: "第一倉庫" }];

const existing: ItemReorderSettingRecord = {
  id: "rs-1",
  itemId: "ITM-001",
  itemName: "ネジA",
  warehouseId: "WH-01",
  warehouseName: "第一倉庫",
  reorderPoint: 10,
  safetyStock: 3,
  memo: null,
  status: "active",
};

function setHook(overrides: Record<string, unknown> = {}) {
  mockHook.current = {
    itemId: "",
    setItemId: vi.fn(),
    warehouseId: "",
    setWarehouseId: vi.fn(),
    reorderPoint: 0,
    setReorderPoint: vi.fn(),
    safetyStock: 0,
    setSafetyStock: vi.fn(),
    memo: "",
    setMemo: vi.fn(),
    handleSubmit: vi.fn((e: React.FormEvent) => e.preventDefault()),
    isLocked: false,
    ...overrides,
  };
}

function setup(props: Partial<Parameters<typeof ItemReorderSettingForm>[0]> = {}) {
  const onClear = vi.fn();
  render(
    <ItemReorderSettingForm
      initialData={null}
      items={items}
      warehouses={warehouses}
      canCreate
      canUpdate
      onSuccess={vi.fn()}
      onError={vi.fn()}
      onClear={onClear}
      {...props}
    />,
  );
  return { onClear };
}

beforeEach(() => {
  setHook();
});

describe("ItemReorderSettingForm", () => {
  it("新規登録時は見出しと保存ボタンを表示し、取消ボタンは表示しない", () => {
    setup();
    expect(screen.getByText("新規発注点/安全在庫の追加")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存する" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "取消" })).not.toBeInTheDocument();
  });

  it("編集時は品目・倉庫の選択を無効化し、取消ボタンでonClearを呼ぶ", async () => {
    const { onClear } = setup({ initialData: existing });
    expect(screen.getByText("発注点/安全在庫の編集")).toBeInTheDocument();
    const selects = screen.getAllByRole("combobox");
    selects.forEach((s) => expect(s).toBeDisabled());
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("canCreate:falseの新規登録では閲覧専用となり保存ボタンが無効になる", () => {
    setup({ canCreate: false });
    expect(screen.getByText("閲覧専用")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存する" })).toBeDisabled();
  });

  it("canUpdate:falseの編集時は閲覧専用となり変更ボタンが無効になる", () => {
    setup({ initialData: existing, canUpdate: false });
    expect(screen.getByText("閲覧専用")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存する" })).toBeDisabled();
  });

  it("承認待ち(isLocked)の間は編集できず、承認待ちの注意を表示する", () => {
    setHook({ isLocked: true });
    setup({ initialData: existing });
    expect(
      screen.getByText("🔒 承認待ちのため、承認されるか差し戻されるまで変更できません"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存する" })).toBeDisabled();
  });

  it("承認機能が有効な間は送信ボタンの文言が申請になる", () => {
    setup({ isWfEnabled: true });
    expect(screen.getByRole("button", { name: "仮登録して申請" })).toBeInTheDocument();
  });

  it("承認機能が有効な編集時は送信ボタンの文言が変更申請になる", () => {
    setup({ isWfEnabled: true, initialData: existing });
    expect(screen.getByRole("button", { name: "変更を申請" })).toBeInTheDocument();
  });

  it("送信時はhandleSubmitが呼ばれる", async () => {
    const handleSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    setHook({ handleSubmit });
    const { container } = render(
      <ItemReorderSettingForm
        initialData={null}
        items={items}
        warehouses={warehouses}
        canCreate
        canUpdate
        onSuccess={vi.fn()}
        onError={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    // 必須項目が未入力のためブラウザ検証で止まるので、submitイベントを直接発火させる
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    expect(handleSubmit).toHaveBeenCalledTimes(1);
  });
});
