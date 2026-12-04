import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseRecognitionBasicFields } from "./PurchaseRecognitionBasicFields";

// TSK-019: PurchaseRecognitionBasicFields のテスト(仕入の基本項目。伝票種別が「通常仕入」以外の時だけ元仕入伝票の欄を出し、赤伝(訂正)は任意にする)

const partners = [
  { id: "P-1", name: "仕入先A", status: "active" },
  { id: "P-2", name: "仕入先B", status: "suspended" },
];

function renderFields(overrides: Partial<React.ComponentProps<typeof PurchaseRecognitionBasicFields>> = {}) {
  const handlers = {
    setRecognitionTitle: vi.fn(),
    onPartnerChange: vi.fn(),
    setRecognitionDate: vi.fn(),
    setDocumentType: vi.fn(),
    setOriginalRecognitionId: vi.fn(),
    setOrderId: vi.fn(),
    onOpenOrderPicker: vi.fn(),
    onPurchasePersonChange: vi.fn(),
    setPurchasePersonDepartment: vi.fn(),
    setInputPersonEmployeeNumber: vi.fn(),
    setProjectId: vi.fn(),
  };
  render(
    <PurchaseRecognitionBasicFields
      recognitionId="SR-1"
      recognitionTitle="定期仕入"
      partnerId="P-1"
      partners={partners as never}
      recognitionDate="2026-11-01"
      documentType="PURCHASE"
      originalRecognitionId=""
      orderId="PO-1"
      purchasePersonEmployeeNumber="E-1"
      userMaster={[{ id: "u1", name: "山田", employeeNumber: "E-1" }] as never}
      purchasePersonDepartment=""
      departments={[{ id: "D-1", name: "営業部" }]}
      inputPersonEmployeeNumber=""
      projectId=""
      projects={[{ id: "PJ-1", name: "案件A" }] as never}
      {...handlers}
      {...overrides}
    />,
  );
  return handlers;
}

describe("PurchaseRecognitionBasicFields: 元仕入伝票の欄", () => {
  it("通常仕入の時は、元仕入伝票の欄を出さない", () => {
    renderFields({ documentType: "PURCHASE" });
    expect(screen.queryByText(/対象の元仕入伝票/)).not.toBeInTheDocument();
  });

  it("返品・値引の時は、元仕入伝票の欄を必須で出す", () => {
    renderFields({ documentType: "RETURN" });
    expect(screen.getByText(/対象の元仕入伝票/)).toHaveTextContent("対象の元仕入伝票 *");
    const input = screen.getByPlaceholderText("伝票番号を入力または候補から選択");
    expect(input).toBeRequired();
  });

  it("赤伝(訂正)の時は、元仕入伝票の欄を任意にする", () => {
    renderFields({ documentType: "CORRECTION" });
    expect(screen.getByText(/対象の元仕入伝票/)).toHaveTextContent("(任意。元伝票が無い自由入力の赤伝は空欄)");
    expect(screen.getByPlaceholderText("伝票番号を入力または候補から選択")).not.toBeRequired();
  });

  it("元仕入伝票の欄に入力すると、変更関数へ渡す", () => {
    const handlers = renderFields({ documentType: "DISCOUNT" });
    fireEvent.change(screen.getByPlaceholderText("伝票番号を入力または候補から選択"), { target: { value: "SR-9" } });
    expect(handlers.setOriginalRecognitionId).toHaveBeenCalledWith("SR-9");
  });
});

describe("PurchaseRecognitionBasicFields: その他の項目", () => {
  it("管理コードは編集できず、対象発注は表示だけで、発注から選択のボタンで開く", () => {
    const handlers = renderFields();
    const code = screen.getByDisplayValue("SR-1");
    expect(code).toBeDisabled();
    expect(screen.getByDisplayValue("PO-1")).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "📦 発注から選択" }));
    expect(handlers.onOpenOrderPicker).toHaveBeenCalledTimes(1);
  });

  it("取引停止(suspended)の仕入先は選択肢に出さず、変更で取引先の変更関数を呼ぶ", () => {
    const handlers = renderFields({ partnerId: "P-1" });
    const select = screen.getByDisplayValue("[P-1] 仕入先A");
    const options = Array.from((select as HTMLSelectElement).options).map((o) => o.textContent);
    expect(options).toContain("[P-1] 仕入先A");
    expect(options).not.toContain("[P-2] 仕入先B");

    fireEvent.change(select, { target: { value: "P-1" } });
    expect(handlers.onPartnerChange).toHaveBeenCalledWith("P-1");
  });

  it("仕入計上日・件名・伝票種別・プロジェクトの変更を、それぞれの変更関数へ渡す", () => {
    const handlers = renderFields();
    fireEvent.change(screen.getByPlaceholderText("例: 定期仕入分 計上"), { target: { value: "新件名" } });
    expect(handlers.setRecognitionTitle).toHaveBeenCalledWith("新件名");

    fireEvent.change(screen.getByDisplayValue("2026-11-01"), { target: { value: "2026-11-05" } });
    expect(handlers.setRecognitionDate).toHaveBeenCalledWith("2026-11-05");

    fireEvent.change(screen.getByDisplayValue("通常仕入"), { target: { value: "RETURN" } });
    expect(handlers.setDocumentType).toHaveBeenCalledWith("RETURN");

    fireEvent.change(screen.getByDisplayValue("-- プロジェクトを選択 --"), { target: { value: "PJ-1" } });
    expect(handlers.setProjectId).toHaveBeenCalledWith("PJ-1");
  });
});
