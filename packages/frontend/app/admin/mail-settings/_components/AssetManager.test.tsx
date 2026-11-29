// TSK-019: AssetManager のテスト(3種のアセット欄の入力制御・送信中表示・完了/エラー表示・アップロード通知を確かめる)
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AssetManager } from "./AssetManager";
import type { AssetFileType, UploadStatus } from "../_types";

const idleStatuses: { [key in AssetFileType]: UploadStatus | null } = {
  font: null,
  logo: null,
  seal: null,
};

function setup(overrides: Partial<Parameters<typeof AssetManager>[0]> = {}) {
  const onFileUpload = vi.fn<(e: React.ChangeEvent<HTMLInputElement>, type: AssetFileType) => Promise<void>>(async () => {});
  const utils = render(
    <AssetManager
      canWrite
      uploadingType={null}
      uploadStatuses={idleStatuses}
      onFileUpload={onFileUpload}
      {...overrides}
    />,
  );
  // 3つのアセット欄の入力順: 0=フォント, 1=ロゴ, 2=社印
  const inputs = utils.container.querySelectorAll("input[type=file]") as NodeListOf<HTMLInputElement>;
  return { onFileUpload, inputs, ...utils };
}

describe("AssetManager", () => {
  it("3種類のアセット欄と保存先パスを表示する", () => {
    setup();
    expect(screen.getByText("system/fonts/company_fonts.ttf")).toBeInTheDocument();
    expect(screen.getByText("system/company/company_logo.png")).toBeInTheDocument();
    expect(screen.getByText("system/company/company_seal.png")).toBeInTheDocument();
  });

  it("各入力欄の受け付け拡張子は フォント=.ttf、ロゴ・社印=PNG", () => {
    const { inputs } = setup();
    expect(inputs[0]).toHaveAttribute("accept", ".ttf");
    expect(inputs[1]).toHaveAttribute("accept", "image/png");
    expect(inputs[2]).toHaveAttribute("accept", "image/png");
  });

  it("ファイルを選ぶとonFileUploadに種別を添えて渡す", () => {
    const { onFileUpload, inputs } = setup();
    const file = new File(["x"], "logo.png", { type: "image/png" });
    fireEvent.change(inputs[1], { target: { files: [file] } });
    expect(onFileUpload).toHaveBeenCalledTimes(1);
    expect(onFileUpload.mock.calls[0][1]).toBe("logo");
  });

  it("canWrite:falseの場合は全ての入力を無効化する", () => {
    const { inputs } = setup({ canWrite: false });
    inputs.forEach((input) => expect(input).toBeDisabled());
  });

  it("どれかアップロード中は全ての入力を無効化し、該当欄のみ送信中と表示する", () => {
    const { inputs } = setup({ uploadingType: "seal" });
    inputs.forEach((input) => expect(input).toBeDisabled());
    expect(screen.getByText("⌛ 送信中...")).toBeInTheDocument();
    expect(screen.getByText("TTF選択 📤")).toBeInTheDocument();
    expect(screen.getByText("ロゴ選択 📤")).toBeInTheDocument();
  });

  it("アップロード結果が成功なら完了、失敗ならエラーを表示する", () => {
    setup({
      uploadStatuses: {
        font: { isError: false } as UploadStatus,
        logo: { isError: true } as UploadStatus,
        seal: null,
      },
    });
    expect(screen.getByText("✅ 完了")).toBeInTheDocument();
    expect(screen.getByText("❌ エラー")).toBeInTheDocument();
  });

  it("結果が無い欄には完了・エラーを表示しない", () => {
    setup();
    expect(screen.queryByText("✅ 完了")).not.toBeInTheDocument();
    expect(screen.queryByText("❌ エラー")).not.toBeInTheDocument();
  });
});
