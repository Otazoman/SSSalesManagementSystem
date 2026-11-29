// TSK-019: WarehouseForm のテスト(権限・承認待ち・承認ONの文言、曜日受付・添付/URL追加の活性、送信成功時の通知を確かめる)
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WarehouseForm } from "./WarehouseForm";
import type { useWarehouseForm } from "../_hooks/useWarehouseForm";

type FormState = ReturnType<typeof useWarehouseForm>;

function makeForm(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    editingId: null,
    formData: {
      id: "",
      name: "",
      warehouseType: "INTERNAL",
      postalCode: "",
      phoneNumber: "",
      faxNumber: "",
      email: "",
      address: "",
      businessStartTime: "",
      businessEndTime: "",
      storageRestrictions: "",
      status: "temporary",
      availableDays: {},
      memo: "",
      attachments: [] as { fileName: string }[],
    },
    isWarehouseCurrentlyLocked: false,
    isSubmitting: false,
    uploading: false,
    handleInputChange: vi.fn(),
    handleDayCheckChange: vi.fn(),
    handleDayMemoChange: vi.fn(),
    handleFileUpload: vi.fn(),
    extNameInput: "",
    setExtNameInput: vi.fn(),
    extUrlInput: "",
    setExtUrlInput: vi.fn(),
    handleAddExternalLink: vi.fn(),
    handleRemoveAttachment: vi.fn(),
    handleSubmit: vi.fn(async () => true),
    applicantDepartmentSurrogateId: null,
    setApplicantDepartmentSurrogateId: vi.fn(),
    ...overrides,
  };
}

function setup(
  formOverrides: Partial<Record<string, unknown>> = {},
  props: Partial<Parameters<typeof WarehouseForm>[0]> = {},
) {
  const form = makeForm(formOverrides);
  const onSubmitSuccess = vi.fn();
  const utils = render(
    <WarehouseForm
      form={form as unknown as FormState}
      canCreate
      canUpdate
      onSubmitSuccess={onSubmitSuccess}
      {...props}
    />,
  );
  return { form, onSubmitSuccess, ...utils };
}

// ラベル直後の入力欄を取得する(htmlFor の無いラベル用)
function fieldAfter(label: string) {
  return screen.getByText(label).parentElement?.querySelector("input, select, textarea") as HTMLElement;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("WarehouseForm", () => {
  it("新規登録時は見出しと登録ボタンを表示し、倉庫コードは入力可能になる", () => {
    setup();
    expect(screen.getByText("🏢 新規個別倉庫登録")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "登録" })).toBeEnabled();
    expect(screen.getByPlaceholderText("空欄で自動採番")).toBeEnabled();
  });

  it("編集時は見出しを切り替え、倉庫コードを変更不可にする", () => {
    setup({ editingId: "WH-01" });
    expect(screen.getByText("📝 倉庫情報の修正変更")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("空欄で自動採番")).toBeDisabled();
    expect(screen.getByRole("button", { name: "変更をマスタへ保存" })).toBeEnabled();
  });

  it("canCreate:falseの新規登録では入力と登録ボタンが無効になる", () => {
    setup({}, { canCreate: false });
    expect(screen.getByRole("button", { name: "登録" })).toBeDisabled();
    expect(fieldAfter("倉庫名称 *")).toBeDisabled();
  });

  it("倉庫区分のDIRECTは編集対象がDIRECTの時だけ選択肢に出す", () => {
    const { unmount } = setup();
    expect(screen.queryByRole("option", { name: /直送/ })).not.toBeInTheDocument();
    unmount();

    setup({ formData: { ...makeForm().formData, warehouseType: "DIRECT" } });
    expect(screen.getByRole("option", { name: /直送/ })).toBeInTheDocument();
  });

  it("承認待ち(ロック中)の間は入力と保存を無効化し注意を表示する", () => {
    setup({ editingId: "WH-01", isWarehouseCurrentlyLocked: true });
    expect(screen.getByText(/承認ワークフローの審査中/)).toBeInTheDocument();
    expect(fieldAfter("倉庫名称 *")).toBeDisabled();
    expect(screen.getByRole("button", { name: "変更をマスタへ保存" })).toBeDisabled();
  });

  it("承認機能が有効な間はステータスを無効化し、申請ボタン文言にする", () => {
    setup({}, { isWarehouseWfEnabled: true });
    expect(fieldAfter("統制ステータス *")).toBeDisabled();
    expect(screen.getByText(/ステータスは一覧の「無効化」操作から申請してください/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "✨ 承認を申請する" })).toBeEnabled();
  });

  it("承認機能が有効な編集時は変更申請ボタン文言になる", () => {
    setup({ editingId: "WH-01" }, { isWarehouseWfEnabled: true });
    expect(screen.getByRole("button", { name: "🔀 変更を申請する" })).toBeInTheDocument();
  });

  it("送信中の表示は承認ONかどうかで切り替わる", () => {
    const { unmount } = setup({ isSubmitting: true });
    expect(screen.getByRole("button", { name: "処理中..." })).toBeDisabled();
    unmount();
    setup({ isSubmitting: true }, { isWarehouseWfEnabled: true });
    expect(screen.getByRole("button", { name: "⏳ 承認申請を送信中..." })).toBeDisabled();
  });

  it("住所が入力されている場合のみ地図で見るリンクを表示する", () => {
    const { unmount } = setup({ formData: { ...makeForm().formData, address: "大阪府大阪市1-1" } });
    const link = screen.getByText("地図で見る").closest("a") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toContain(encodeURIComponent("大阪府大阪市1-1"));
    unmount();

    setup();
    expect(screen.queryByText("地図で見る")).not.toBeInTheDocument();
  });

  it("倉庫名称の入力をhandleInputChangeに渡す", () => {
    const { form } = setup();
    fireEvent.change(fieldAfter("倉庫名称 *"), { target: { value: "東倉庫" } });
    expect(form.handleInputChange).toHaveBeenCalledWith("name", "東倉庫");
  });

  it("曜日のチェックをhandleDayCheckChangeに渡し、未チェックの曜日は時間枠を入力できない", async () => {
    const { form } = setup({
      formData: { ...makeForm().formData, availableDays: { MON: { checked: true, memo: "9-12時" } } },
    });
    const mon = screen.getByLabelText("月曜日") as HTMLInputElement;
    const tue = screen.getByLabelText("火曜日") as HTMLInputElement;
    expect(mon).toBeChecked();
    expect(tue).not.toBeChecked();

    await userEvent.click(tue);
    expect(form.handleDayCheckChange).toHaveBeenCalledWith("TUE", true);

    const memoInputs = screen.getAllByPlaceholderText("時間枠や特記事項");
    expect(memoInputs[0]).toBeEnabled();
    expect(memoInputs[1]).toBeDisabled();
  });

  it("曜日の時間枠メモの入力をhandleDayMemoChangeに渡す", () => {
    const { form } = setup({
      formData: { ...makeForm().formData, availableDays: { MON: { checked: true, memo: "" } } },
    });
    fireEvent.change(screen.getAllByPlaceholderText("時間枠や特記事項")[0], { target: { value: "午前" } });
    expect(form.handleDayMemoChange).toHaveBeenCalledWith("MON", "午前");
  });

  it("URLのタイトルとURLの両方が入るまで URLリンクを追加 ボタンは無効", async () => {
    const { unmount } = setup({ extNameInput: "図面", extUrlInput: "" });
    expect(screen.getByRole("button", { name: "URLリンクを追加" })).toBeDisabled();
    unmount();

    const filled = setup({ extNameInput: "図面", extUrlInput: "https://example.com" });
    const addButton = screen.getByRole("button", { name: "URLリンクを追加" });
    expect(addButton).toBeEnabled();
    await userEvent.click(addButton);
    expect(filled.form.handleAddExternalLink).toHaveBeenCalledTimes(1);
  });

  it("添付ファイルを一覧表示し、削除ボタンでhandleRemoveAttachmentを呼ぶ", async () => {
    const { form } = setup({
      formData: { ...makeForm().formData, attachments: [{ fileName: "図面.pdf" }] },
    });
    expect(screen.getByText("図面.pdf")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "削除" }));
    expect(form.handleRemoveAttachment).toHaveBeenCalledWith(0);
  });

  it("canUpdate:false・編集不可の場合は添付の削除ボタンを表示しない", () => {
    setup(
      { editingId: "WH-01", formData: { ...makeForm().formData, attachments: [{ fileName: "図面.pdf" }] } },
      { canUpdate: false },
    );
    expect(screen.getByText("図面.pdf")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "削除" })).not.toBeInTheDocument();
  });

  it("アップロード中はファイル選択を無効化する", () => {
    const { container } = setup({ uploading: true });
    expect(container.querySelector("input[type=file]")).toBeDisabled();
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
