import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseRecognitionBasicFields } from "./PurchaseRecognitionBasicFields";

const EMPTY_PAGE = new Response(JSON.stringify({ data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } }), {
  headers: { "Content-Type": "application/json" },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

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
      originalRow={null}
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
    expect(screen.getByText("指定しない")).toBeInTheDocument();
  });

  it("赤伝(訂正)の時は、元仕入伝票の欄を任意にする", () => {
    renderFields({ documentType: "CORRECTION" });
    expect(screen.getByText(/対象の元仕入伝票/)).toHaveTextContent("(任意。元伝票が無い自由入力の赤伝は指定しない)");
    expect(screen.getByText("指定しない")).toBeInTheDocument();
  });

  // BUG-162: 元仕入伝票は一覧から選ぶ。選んでいる伝票は番号・件名を出し、解除で外す
  it("選ぶを押すと、元仕入伝票の一覧を開く", () => {
    vi.stubGlobal("fetch", vi.fn(async () => EMPTY_PAGE.clone()));
    renderFields({ documentType: "DISCOUNT" });
    fireEvent.click(screen.getByRole("button", { name: "選ぶ" }));
    expect(screen.getByText("対象の元仕入伝票を選ぶ")).toBeInTheDocument();
  });

  it("選んでいる元仕入伝票の番号・件名を出し、解除すると空にして通知する", () => {
    const handlers = renderFields({
      documentType: "DISCOUNT",
      originalRow: { id: "SR-9", title: "元の仕入B" },
    });
    expect(screen.getByText("SR-9")).toBeInTheDocument();
    expect(screen.getByText("元の仕入B")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "解除" }));
    expect(handlers.setOriginalRecognitionId).toHaveBeenCalledWith("");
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
