import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SalesInvoiceCompanyAndTermsFields } from "./SalesInvoiceCompanyAndTermsFields";

// TSK-019: SalesInvoiceCompanyAndTermsFields のテスト(営業拠点の選択で自社情報を置き換える・各項目の入力の通知)
// 営業拠点の選択欄は別の部品(BusinessLocationSelect)で確認するため、ここでは選ばれた時の値の受け渡しだけを見る

vi.mock("../../../_shared/ui/BusinessLocationSelect", () => ({
  BusinessLocationSelect: ({ onApply }: { onApply: (v: Record<string, string>) => void }) => (
    <button
      type="button"
      onClick={() =>
        onApply({
          companyName: "自社 大阪営業所",
          companyAddress: "大阪府大阪市1-1",
          companyTel: "06-0000-0000",
          companyFax: "06-0000-0001",
        })
      }
    >
      拠点を選ぶ(テスト)
    </button>
  ),
}));

function renderFields() {
  const setters = {
    setCompanyName: vi.fn(),
    setCompanyAddress: vi.fn(),
    setCompanyTel: vi.fn(),
    setCompanyFax: vi.fn(),
    setPaymentTerms: vi.fn(),
  };
  render(
    <SalesInvoiceCompanyAndTermsFields
      companyName="自社"
      companyAddress=""
      companyTel=""
      companyFax=""
      paymentTerms=""
      {...setters}
    />,
  );
  // 項目名のラベルは入力と結び付いていないため、ラベルの隣の入力を取る
  const inputOf = (label: string) => screen.getByText(label).parentElement!.querySelector("input")!;
  return { ...setters, inputOf };
}

describe("SalesInvoiceCompanyAndTermsFields: 自社情報の入力", () => {
  it("会社名・住所・電話・FAX・支払条件の入力を、それぞれの項目へ通知する", () => {
    const { setCompanyName, setCompanyAddress, setCompanyTel, setCompanyFax, setPaymentTerms, inputOf } = renderFields();

    fireEvent.change(inputOf("会社名"), { target: { value: "新社名" } });
    expect(setCompanyName).toHaveBeenCalledWith("新社名");
    fireEvent.change(inputOf("社屋住所"), { target: { value: "東京都" } });
    expect(setCompanyAddress).toHaveBeenCalledWith("東京都");
    fireEvent.change(inputOf("TEL"), { target: { value: "03-1111-1111" } });
    expect(setCompanyTel).toHaveBeenCalledWith("03-1111-1111");
    fireEvent.change(inputOf("FAX"), { target: { value: "03-1111-2222" } });
    expect(setCompanyFax).toHaveBeenCalledWith("03-1111-2222");
    fireEvent.change(inputOf("支払条件"), { target: { value: "月末締め翌月末払い" } });
    expect(setPaymentTerms).toHaveBeenCalledWith("月末締め翌月末払い");
  });

  it("営業拠点を選ぶと、会社名・住所・電話・FAX を拠点の値に置き換える", () => {
    const { setCompanyName, setCompanyAddress, setCompanyTel, setCompanyFax } = renderFields();

    fireEvent.click(screen.getByRole("button", { name: "拠点を選ぶ(テスト)" }));
    expect(setCompanyName).toHaveBeenCalledWith("自社 大阪営業所");
    expect(setCompanyAddress).toHaveBeenCalledWith("大阪府大阪市1-1");
    expect(setCompanyTel).toHaveBeenCalledWith("06-0000-0000");
    expect(setCompanyFax).toHaveBeenCalledWith("06-0000-0001");
  });
});
