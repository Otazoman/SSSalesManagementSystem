import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseRecognitionCompanyAndTermsFields } from "./PurchaseRecognitionCompanyAndTermsFields";

// TSK-019: PurchaseRecognitionCompanyAndTermsFields のテスト(仕入の「発行元・自社情報」と「支払条件」の入力欄が、それぞれの変更関数へ値を渡すことを確かめる)

describe("PurchaseRecognitionCompanyAndTermsFields", () => {
  it("5つの入力欄に現在の値を表示し、入力のたびに対応する変更関数を呼ぶ", () => {
    const setters = {
      setCompanyName: vi.fn(),
      setCompanyAddress: vi.fn(),
      setCompanyTel: vi.fn(),
      setCompanyFax: vi.fn(),
      setPaymentTerms: vi.fn(),
    };
    render(
      <PurchaseRecognitionCompanyAndTermsFields
        companyName="自社"
        companyAddress="東京都"
        companyTel="03-0000-0000"
        companyFax="03-0000-0001"
        paymentTerms="月末締め"
        setCompanyName={setters.setCompanyName}
        setCompanyAddress={setters.setCompanyAddress}
        setCompanyTel={setters.setCompanyTel}
        setCompanyFax={setters.setCompanyFax}
        setPaymentTerms={setters.setPaymentTerms}
      />,
    );

    // 入力欄の並び: 会社名・社屋住所・TEL・FAX・支払条件
    const inputs = screen.getAllByRole("textbox");
    expect(inputs.map((i) => (i as HTMLInputElement).value)).toEqual([
      "自社",
      "東京都",
      "03-0000-0000",
      "03-0000-0001",
      "月末締め",
    ]);

    fireEvent.change(inputs[0], { target: { value: "新会社" } });
    fireEvent.change(inputs[1], { target: { value: "大阪府" } });
    fireEvent.change(inputs[2], { target: { value: "06-0000" } });
    fireEvent.change(inputs[3], { target: { value: "06-0001" } });
    fireEvent.change(inputs[4], { target: { value: "翌月末" } });

    expect(setters.setCompanyName).toHaveBeenCalledWith("新会社");
    expect(setters.setCompanyAddress).toHaveBeenCalledWith("大阪府");
    expect(setters.setCompanyTel).toHaveBeenCalledWith("06-0000");
    expect(setters.setCompanyFax).toHaveBeenCalledWith("06-0001");
    expect(setters.setPaymentTerms).toHaveBeenCalledWith("翌月末");
  });
});
