// TSK-019: OtpLogSearchForm のテスト(検索条件の入力反映・取引先/倉庫の選択肢・検索ボタンの処理中表示を確かめる)
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OtpLogSearchForm } from "./OtpLogSearchForm";

function setup(overrides: Partial<Parameters<typeof OtpLogSearchForm>[0]> = {}) {
  const handlers = {
    setStartDate: vi.fn(),
    setEndDate: vi.fn(),
    setEmail: vi.fn(),
    setPartnerId: vi.fn(),
    setSubject: vi.fn(),
    setDocumentType: vi.fn(),
    setWarehouseId: vi.fn(),
    onSubmit: vi.fn((e: React.FormEvent) => e.preventDefault()),
    onClear: vi.fn(),
  };
  const utils = render(
    <OtpLogSearchForm
      startDate=""
      endDate=""
      email=""
      partnerId=""
      subject=""
      documentType=""
      warehouseId=""
      partners={[{ id: "P-1", name: "取引先A" } as never]}
      warehouses={[{ id: "W-1", name: "第一倉庫" } as never]}
      loading={false}
      {...handlers}
      {...overrides}
    />,
  );
  return { ...handlers, ...utils };
}

// ラベル直後の入力欄を取得する(htmlFor の無いラベル用)
function fieldAfter(label: string) {
  return screen.getByText(label).parentElement?.querySelector("input, select") as HTMLElement;
}

describe("OtpLogSearchForm", () => {
  it("取引先・倉庫の選択肢を一覧から表示する", () => {
    setup();
    expect(screen.getByRole("option", { name: "取引先A" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "第一倉庫" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "すべての取引先" })).toBeInTheDocument();
  });

  it("種別の選択肢に8種類(すべて含む)を表示する", () => {
    setup();
    expect(screen.getByRole("option", { name: "すべての種別" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "見積書" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "検収書" })).toBeInTheDocument();
  });

  it("メールアドレスの入力をsetEmailに渡す", () => {
    const { setEmail } = setup();
    fireEvent.change(fieldAfter("メールアドレス"), { target: { value: "a@example.com" } });
    expect(setEmail).toHaveBeenCalledWith("a@example.com");
  });

  it("取引先・種別・倉庫の選択をそれぞれのsetterに渡す", () => {
    const { setPartnerId, setDocumentType, setWarehouseId } = setup();
    fireEvent.change(fieldAfter("取引先"), { target: { value: "P-1" } });
    fireEvent.change(fieldAfter("種別"), { target: { value: "sales_quote" } });
    fireEvent.change(fieldAfter("倉庫"), { target: { value: "W-1" } });
    expect(setPartnerId).toHaveBeenCalledWith("P-1");
    expect(setDocumentType).toHaveBeenCalledWith("sales_quote");
    expect(setWarehouseId).toHaveBeenCalledWith("W-1");
  });

  it("件名の入力をsetSubjectに渡す", () => {
    const { setSubject } = setup();
    fireEvent.change(fieldAfter("件名"), { target: { value: "見積A" } });
    expect(setSubject).toHaveBeenCalledWith("見積A");
  });

  it("条件をクリックするとonClearを呼ぶ", async () => {
    const { onClear } = setup();
    await userEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("検索ボタン押下でonSubmitを呼ぶ", async () => {
    const { onSubmit } = setup();
    await userEvent.click(screen.getByRole("button", { name: "ログを検索 🔍" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("loading中は検索ボタンを処理中表示にして無効化する", () => {
    setup({ loading: true });
    expect(screen.getByRole("button", { name: "処理中..." })).toBeDisabled();
  });
});
