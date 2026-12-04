// TSK-019: LocationForm のテスト(権限・承認待ち・承認ON時のボタン文言とCSV取込可否、送信成功時の通知を確かめる)
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocationForm } from "./LocationForm";
import type { useLocationForm } from "../_hooks/useLocationForm";

type FormState = ReturnType<typeof useLocationForm>;

const warehouses = [{ id: "WH-01", name: "第一倉庫" }];

function makeForm(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    editingId: null,
    locWarehouseId: "",
    setLocWarehouseId: vi.fn(),
    locId: "",
    setLocId: vi.fn(),
    locName: "",
    setLocName: vi.fn(),
    locMemo: "",
    setLocMemo: vi.fn(),
    locStatus: "active",
    setLocStatus: vi.fn(),
    isLocationCurrentlyLocked: false,
    applicantDepartmentSurrogateId: null,
    setApplicantDepartmentSurrogateId: vi.fn(),
    handleSubmit: vi.fn(async () => true),
    ...overrides,
  };
}

function setup(
  formOverrides: Partial<Record<string, unknown>> = {},
  props: Partial<Parameters<typeof LocationForm>[0]> = {},
) {
  const form = makeForm(formOverrides);
  const onSubmitSuccess = vi.fn();
  const onImportCsv = vi.fn();
  const utils = render(
    <LocationForm
      form={form as unknown as FormState}
      warehouses={warehouses}
      canCreate
      canUpdate
      onImportCsv={onImportCsv}
      onSubmitSuccess={onSubmitSuccess}
      {...props}
    />,
  );
  return { form, onSubmitSuccess, onImportCsv, ...utils };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("LocationForm", () => {
  it("新規登録時は見出しと登録ボタン、CSVインポート欄を表示する", () => {
    setup();
    expect(screen.getByText("新規個別ロケーション登録")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "マスタに登録を実行" })).toBeEnabled();
    expect(screen.getByText("ロケーションCSVファイルを選択")).toBeInTheDocument();
  });

  it("canCreate:falseの新規登録では権限不足を表示し登録ボタンが無効になる", () => {
    setup({}, { canCreate: false });
    expect(screen.getByText(/データを登録・編集する権限がありません/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "マスタに登録を実行" })).toBeDisabled();
  });

  it("編集時はロケーションコードを変更不可にし、保存ボタンを表示しCSV欄は隠す", () => {
    setup({ editingId: "LOC-A-01", locId: "LOC-A-01" });
    expect(screen.getByText("ロケーション情報の編集")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("例: LOC-A-01")).toBeDisabled();
    expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
    expect(screen.queryByText("ロケーションCSV一括インポート")).not.toBeInTheDocument();
  });

  it("canUpdate:falseの編集時は保存ボタンが無効になる", () => {
    setup({ editingId: "LOC-A-01" }, { canUpdate: false });
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
  });

  it("承認待ち(ロック中)の間は入力を無効化し注意を表示する", () => {
    setup({ editingId: "LOC-A-01", isLocationCurrentlyLocked: true }, { isLocationWfEnabled: true });
    expect(screen.getByText(/承認ワークフローの審査中/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText("例: A棚 1段目")).toBeDisabled();
    expect(screen.getByRole("button", { name: "🔀 変更を申請する" })).toBeDisabled();
  });

  it("承認機能が有効な新規登録では申請ボタンを表示しCSVは仮登録で取込可能な旨を表示する", () => {
    const { container } = setup({}, { isLocationWfEnabled: true });
    expect(screen.getByRole("button", { name: "✨ 承認を申請する" })).toBeEnabled();
    expect(screen.getByText("ロケーションCSVファイルを選択")).toBeInTheDocument();
    expect(
      screen.getByText(
        "承認機能が有効なため、CSV は仮登録で取り込みます。取り込んだ後に各行の編集から承認を申請してください",
      ),
    ).toBeInTheDocument();
    expect(container.querySelector("input[type=file]")).toBeEnabled();
    expect(screen.getByText(/承認機能有効化のため、ステータス変更はワークフロー審査で行います/)).toBeInTheDocument();
  });

  it("承認機能が有効な編集時は変更申請ボタンを表示する", () => {
    setup({ editingId: "LOC-A-01" }, { isLocationWfEnabled: true });
    expect(screen.getByRole("button", { name: "🔀 変更を申請する" })).toBeEnabled();
  });

  it("ステータス選択欄は承認機能が有効な間は無効化される", () => {
    setup({}, { isLocationWfEnabled: true });
    expect(screen.getByText("ステータス").nextElementSibling).toBeDisabled();
  });

  it("送信が成功した場合はonSubmitSuccessを呼ぶ", async () => {
    const { form, onSubmitSuccess, container } = setup();
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await waitFor(() => expect(form.handleSubmit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onSubmitSuccess).toHaveBeenCalledTimes(1));
  });

  it("送信が失敗した場合はonSubmitSuccessを呼ばない", async () => {
    const handleSubmit = vi.fn(async () => false);
    const { onSubmitSuccess, container } = setup({ handleSubmit });
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmitSuccess).not.toHaveBeenCalled();
  });
});
