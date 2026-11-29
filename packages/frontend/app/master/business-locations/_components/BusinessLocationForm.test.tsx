// TSK-019: BusinessLocationForm のテスト(権限・承認待ち・承認ONの文言と、住所の地図リンク、送信成功時の通知を確かめる)
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BusinessLocationForm } from "./BusinessLocationForm";
import type { useBusinessLocationForm } from "../_hooks/useBusinessLocationForm";

type FormState = ReturnType<typeof useBusinessLocationForm>;

function makeForm(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    editingId: null,
    formData: {
      id: "",
      name: "",
      postalCode: "",
      address: "",
      phoneNumber: "",
      faxNumber: "",
      status: "temporary",
      memo: "",
    },
    handleInputChange: vi.fn(),
    handleSubmit: vi.fn(async () => true),
    isSubmitting: false,
    isBusinessLocationCurrentlyLocked: false,
    applicantDepartmentSurrogateId: null,
    setApplicantDepartmentSurrogateId: vi.fn(),
    ...overrides,
  };
}

function setup(
  formOverrides: Partial<Record<string, unknown>> = {},
  props: Partial<Parameters<typeof BusinessLocationForm>[0]> = {},
) {
  const form = makeForm(formOverrides);
  const onSubmitSuccess = vi.fn();
  const utils = render(
    <BusinessLocationForm
      form={form as unknown as FormState}
      canCreate
      canUpdate
      onSubmitSuccess={onSubmitSuccess}
      {...props}
    />,
  );
  return { form, onSubmitSuccess, ...utils };
}

// 項目ラベルの直後にある入力欄を取得する
function fieldAfter(label: string) {
  return screen.getByText(label).parentElement?.querySelector("input, select, textarea") as HTMLElement;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("BusinessLocationForm", () => {
  it("新規登録時は見出しと登録ボタンを表示し、拠点コードは入力可能になる", () => {
    setup();
    expect(screen.getByText("📌 新規個別営業拠点登録")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "登録" })).toBeEnabled();
    expect(screen.getByPlaceholderText("空欄で自動採番")).toBeEnabled();
  });

  it("編集時は見出しを切り替え、拠点コードを変更不可にする", () => {
    setup({ editingId: "LOC-001" });
    expect(screen.getByText("📝 営業拠点情報の修正変更")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("空欄で自動採番")).toBeDisabled();
    expect(screen.getByRole("button", { name: "変更をマスタへ保存" })).toBeEnabled();
  });

  it("canCreate:falseの新規登録では入力と登録ボタンが無効になる", () => {
    setup({}, { canCreate: false });
    expect(screen.getByRole("button", { name: "登録" })).toBeDisabled();
    expect(fieldAfter("拠点名 *")).toBeDisabled();
  });

  it("canUpdate:falseの編集時は保存ボタンが無効になる", () => {
    setup({ editingId: "LOC-001" }, { canUpdate: false });
    expect(screen.getByRole("button", { name: "変更をマスタへ保存" })).toBeDisabled();
  });

  it("承認待ちロック中は注意を表示し、入力と保存を無効化する", () => {
    setup({ editingId: "LOC-001", isBusinessLocationCurrentlyLocked: true });
    expect(screen.getByText(/承認ワークフローの審査中/)).toBeInTheDocument();
    expect(fieldAfter("拠点名 *")).toBeDisabled();
    expect(screen.getByRole("button", { name: "変更をマスタへ保存" })).toBeDisabled();
  });

  it("承認機能が有効な間は申請ボタン文言になり、状態選択は無効になる", () => {
    setup({}, { isBusinessLocationWfEnabled: true });
    expect(screen.getByRole("button", { name: "✨ 承認を申請する" })).toBeEnabled();
    expect(fieldAfter("状態 *")).toBeDisabled();
    expect(screen.getByText(/状態は一覧の「無効化」操作から申請してください/)).toBeInTheDocument();
  });

  it("承認機能が有効な編集時は変更申請ボタン文言になる", () => {
    setup({ editingId: "LOC-001" }, { isBusinessLocationWfEnabled: true });
    expect(screen.getByRole("button", { name: "🔀 変更を申請する" })).toBeInTheDocument();
  });

  it("送信中の表示は承認ONかどうかで切り替わる", () => {
    const { unmount } = setup({ isSubmitting: true });
    expect(screen.getByRole("button", { name: "処理中..." })).toBeDisabled();
    unmount();
    setup({ isSubmitting: true }, { isBusinessLocationWfEnabled: true });
    expect(screen.getByRole("button", { name: "⏳ 承認申請を送信中..." })).toBeDisabled();
  });

  it("住所が入力されている場合のみ地図で見るリンクを表示する", () => {
    const { unmount } = setup({ formData: { ...makeForm().formData, address: "東京都千代田区1-1" } });
    const link = screen.getByText("地図で見る").closest("a") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toContain(encodeURIComponent("東京都千代田区1-1"));
    unmount();

    setup();
    expect(screen.queryByText("地図で見る")).not.toBeInTheDocument();
  });

  it("入力変更はhandleInputChangeにフィールド名と値を渡す", async () => {
    const { form } = setup();
    await userEvent.type(fieldAfter("拠点名 *"), "A");
    expect(form.handleInputChange).toHaveBeenLastCalledWith("name", "A");
  });

  it("送信成功時はonSubmitSuccessを呼ぶ", async () => {
    const { form, onSubmitSuccess, container } = setup();
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await waitFor(() => expect(form.handleSubmit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onSubmitSuccess).toHaveBeenCalledTimes(1));
  });

  it("送信失敗時はonSubmitSuccessを呼ばない", async () => {
    const handleSubmit = vi.fn(async () => false);
    const { onSubmitSuccess, container } = setup({ handleSubmit });
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmitSuccess).not.toHaveBeenCalled();
  });
});
