// TSK-019: TemplateEditor のテスト(帳票テンプレートの状態表示・削除/アップロード、項目変更の通知、テスト送信の活性と保存ボタンの文言を確かめる)
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TemplateEditor } from "./TemplateEditor";
import type { MailTemplateSetting } from "../_types";

const template = {
  id: "QUOTE",
  name: "見積書",
  smtpFrom: "from@example.com",
  ccAddress: "cc@example.com",
  bccAddress: "",
  fileNamePrefix: "見積書",
  subjectTemplate: "見積のご案内",
  bodyTemplate: "本文です",
  reportTemplatePath: null,
  reportLayoutStatus: null,
  reportLayoutError: null,
} as unknown as MailTemplateSetting;

function makeProps(overrides: Partial<Parameters<typeof TemplateEditor>[0]> = {}) {
  return {
    currentTemplate: template,
    canWrite: true,
    submitting: false,
    onFieldChange: vi.fn(),
    onSaveSettings: vi.fn(async (e: React.SyntheticEvent) => e.preventDefault()),
    testToEmail: "",
    setTestToEmail: vi.fn(),
    testingEmail: false,
    selectedR2Path: "",
    setSelectedR2Path: vi.fn(),
    onTestSend: vi.fn(async () => {}),
    onOpenR2Modal: vi.fn(),
    reportTemplateUploading: false,
    reportTemplateStatus: null,
    onReportTemplateUpload: vi.fn(async () => {}),
    onReportTemplateDelete: vi.fn(async () => {}),
    onOpenReportTemplateExplorer: vi.fn(),
    ...overrides,
  };
}

function setup(overrides: Partial<Parameters<typeof TemplateEditor>[0]> = {}) {
  const props = makeProps(overrides);
  const utils = render(<TemplateEditor {...props} />);
  return { ...props, ...utils };
}

// ラベル直後の入力欄を取得する(htmlFor の無いラベル用)
function fieldAfter(label: string) {
  return screen.getByText(label).parentElement?.querySelector("input, textarea") as HTMLElement;
}

describe("TemplateEditor", () => {
  it("テンプレートが無い場合はリロードを促す案内を表示する", () => {
    setup({ currentTemplate: undefined });
    expect(screen.getByText(/帳票設定データが検出されませんでした/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /設定を保存する/ })).not.toBeInTheDocument();
  });

  it("テンプレート名を見出しに表示し、保存ボタンにも名前を入れる", () => {
    setup();
    expect(screen.getByText(/【見積書】 配信固有パラメータ設定/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "見積書設定を保存する 💾" })).toBeEnabled();
  });

  it("テンプレート未登録時は既定レイアウトの案内を表示し、削除ボタンを出さない", () => {
    setup();
    expect(screen.getByText(/まだテンプレートが保存されていません/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "削除" })).not.toBeInTheDocument();
  });

  it("テンプレートのコンパイル状態に応じたバッジを表示する", () => {
    const { unmount } = setup({
      currentTemplate: { ...template, reportTemplatePath: "report_templates/QUOTE.xlsx", reportLayoutStatus: "READY" } as MailTemplateSetting,
    });
    expect(screen.getByText("✅ 適用中")).toBeInTheDocument();
    unmount();

    const second = setup({
      currentTemplate: { ...template, reportTemplatePath: "report_templates/QUOTE.xlsx", reportLayoutStatus: "PENDING" } as MailTemplateSetting,
    });
    expect(screen.getByText("🕐 コンパイル待ち")).toBeInTheDocument();
    second.unmount();
  });

  it("コンパイル失敗時は失敗バッジとエラー内容を表示する", () => {
    setup({
      currentTemplate: {
        ...template,
        reportTemplatePath: "report_templates/QUOTE.xlsx",
        reportLayoutStatus: "FAILED",
        reportLayoutError: "シートが見つかりません",
      } as MailTemplateSetting,
    });
    expect(screen.getByText("❌ コンパイル失敗")).toBeInTheDocument();
    expect(screen.getByText(/シートが見つかりません/)).toBeInTheDocument();
  });

  it("テンプレートがある場合の削除ボタンはonReportTemplateDeleteを呼ぶ", async () => {
    const onReportTemplateDelete = vi.fn(async () => {});
    setup({
      currentTemplate: { ...template, reportTemplatePath: "report_templates/QUOTE.xlsx", reportLayoutStatus: "READY" } as MailTemplateSetting,
      onReportTemplateDelete,
    });
    await userEvent.click(screen.getByRole("button", { name: "削除" }));
    expect(onReportTemplateDelete).toHaveBeenCalledTimes(1);
  });

  it("Excelテンプレートは.xlsxのみ受け付け、選択時にonReportTemplateUploadを呼ぶ", () => {
    const onReportTemplateUpload = vi.fn(async () => {});
    const { container } = setup({ onReportTemplateUpload });
    const input = container.querySelector("input[type=file]") as HTMLInputElement;
    expect(input).toHaveAttribute("accept", ".xlsx");
    fireEvent.change(input, { target: { files: [new File(["x"], "a.xlsx")] } });
    expect(onReportTemplateUpload).toHaveBeenCalledTimes(1);
  });

  it("テンプレートのアップロード中は送信中表示にし、入力を無効化する", () => {
    const { container } = setup({ reportTemplateUploading: true });
    expect(screen.getByText("⌛ 送信中...")).toBeInTheDocument();
    expect((container.querySelector("input[type=file]") as HTMLInputElement)).toBeDisabled();
  });

  it("アップロード結果のメッセージを表示する", () => {
    setup({ reportTemplateStatus: { message: "アップロードしました", isError: false } as never });
    expect(screen.getByText("アップロードしました")).toBeInTheDocument();
  });

  it("送信元・CC・BCC・件名・本文の変更をonFieldChangeに渡す", () => {
    const { onFieldChange } = setup();
    fireEvent.change(fieldAfter("送信元メールアドレス (FROM)"), { target: { value: "x@example.com" } });
    expect(onFieldChange).toHaveBeenLastCalledWith("smtpFrom", "x@example.com");

    fireEvent.change(fieldAfter("常時Bccメールアドレス"), { target: { value: "b@example.com" } });
    expect(onFieldChange).toHaveBeenLastCalledWith("bccAddress", "b@example.com");

    fireEvent.change(fieldAfter("メール送信件名テンプレート *"), { target: { value: "新件名" } });
    expect(onFieldChange).toHaveBeenLastCalledWith("subjectTemplate", "新件名");

    fireEvent.change(fieldAfter("メール本文テンプレート *"), { target: { value: "新本文" } });
    expect(onFieldChange).toHaveBeenLastCalledWith("bodyTemplate", "新本文");
  });

  it("ファイル名プレフィックスが未設定なら名称を初期値に表示する", () => {
    setup({ currentTemplate: { ...template, fileNamePrefix: undefined } as unknown as MailTemplateSetting });
    expect(fieldAfter("帳票PDFのファイル名プレフィックス(ダウンロード・メール添付時のファイル名)")).toHaveValue("見積書");
  });

  it("テスト宛先が空の間はテストメール送信ボタンを無効化する", () => {
    setup({ testToEmail: "" });
    expect(screen.getByRole("button", { name: "テストメール送信 🚀" })).toBeDisabled();
  });

  it("テスト宛先を入力するとsetTestToEmailに渡し、送信ボタンでonTestSendを呼ぶ", async () => {
    const { setTestToEmail, onTestSend } = setup({ testToEmail: "me@example.com" });
    await userEvent.click(screen.getByRole("button", { name: "テストメール送信 🚀" }));
    expect(onTestSend).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByPlaceholderText(/テスト受信するあなたのメールアドレス/), {
      target: { value: "new@example.com" },
    });
    expect(setTestToEmail).toHaveBeenCalledWith("new@example.com");
  });

  it("テスト配信中は配信中の表示にする", () => {
    setup({ testToEmail: "me@example.com", testingEmail: true });
    expect(screen.getByRole("button", { name: "SMTPリレー配信中..." })).toBeDisabled();
  });

  it("R2の添付ファイルが選ばれている場合は解除ボタンで空にする", async () => {
    const { setSelectedR2Path } = setup({ selectedR2Path: "system/a.pdf" });
    expect(screen.getByText("system/a.pdf")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "解除" }));
    expect(setSelectedR2Path).toHaveBeenCalledWith("");
  });

  it("ストレージ内を探すボタンはそれぞれ対応するハンドラを呼ぶ", async () => {
    const { onOpenR2Modal, onOpenReportTemplateExplorer } = setup();
    const buttons = screen.getAllByRole("button", { name: "ストレージ内を探す 🗂️" });
    await userEvent.click(buttons[0]);
    await userEvent.click(buttons[1]);
    expect(onOpenReportTemplateExplorer).toHaveBeenCalledTimes(1);
    expect(onOpenR2Modal).toHaveBeenCalledTimes(1);
  });

  it("保存中は保存ボタンの文言を同期中表示にする", () => {
    setup({ submitting: true });
    expect(screen.getByRole("button", { name: "設定をD1へ同期中..." })).toBeDisabled();
  });

  it("canWrite:falseの場合は保存ボタンが無効になる", () => {
    setup({ canWrite: false });
    expect(screen.getByRole("button", { name: "見積書設定を保存する 💾" })).toBeDisabled();
  });

  it("保存ボタンでフォームのsubmitとしてonSaveSettingsを呼ぶ", async () => {
    const { onSaveSettings } = setup();
    await userEvent.click(screen.getByRole("button", { name: "見積書設定を保存する 💾" }));
    expect(onSaveSettings).toHaveBeenCalledTimes(1);
  });
});
