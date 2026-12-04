import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SalesInvoiceBasicFields } from "./SalesInvoiceBasicFields";

// TSK-019: SalesInvoiceBasicFields のテスト(伝票種別で元の売上の欄を出し分ける・休止中の取引先の選択肢・受注からの選択の口・入力の通知)

function renderFields(overrides: Record<string, unknown> = {}) {
  const handlers = {
    setInvoiceTitle: vi.fn(),
    onPartnerChange: vi.fn(),
    setInvoiceDate: vi.fn(),
    setDocumentType: vi.fn(),
    setOriginalInvoiceId: vi.fn(),
    setSalesOrderId: vi.fn(),
    onOpenOrderPicker: vi.fn(),
    onSalesPersonChange: vi.fn(),
    setSalesPersonDepartment: vi.fn(),
    setInputPersonEmployeeNumber: vi.fn(),
    setProjectId: vi.fn(),
  };
  render(
    <SalesInvoiceBasicFields
      invoiceId="SI-1"
      invoiceTitle="売上A"
      partnerId="P-1"
      partners={[
        { id: "P-1", name: "取引先1", status: "active" },
        { id: "P-2", name: "休止先", status: "suspended" },
      ] as never}
      invoiceDate="2026-09-01"
      documentType="SALE"
      originalInvoiceId=""
      salesOrderId=""
      salesPersonEmployeeNumber=""
      userMaster={[] as never}
      salesPersonDepartment=""
      departments={[]}
      inputPersonEmployeeNumber=""
      projectId=""
      projects={[]}
      {...handlers}
      {...overrides}
    />,
  );
  // 項目名のラベルは入力と結び付いていないため、ラベルの隣の要素を取る
  const fieldOf = (label: string) => screen.getByText(label).parentElement!;
  return { ...handlers, fieldOf };
}

describe("SalesInvoiceBasicFields: 伝票種別と元の売上", () => {
  it("通常売上の時は、元の売上の欄を出さない", () => {
    renderFields({ documentType: "SALE" });
    expect(screen.queryByText(/対象の元の売上/)).not.toBeInTheDocument();
  });

  it("返品の時は、元の売上を必須の欄として出す", () => {
    renderFields({ documentType: "RETURN" });
    const input = screen.getByPlaceholderText("伝票番号を入力または候補から選択");
    expect(input).toBeRequired();
  });

  it("赤伝(訂正)の時は、元の売上を任意にする", () => {
    renderFields({ documentType: "CORRECTION" });
    expect(screen.getByText(/対象の元の売上\s*\(任意/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText("伝票番号を入力または候補から選択")).not.toBeRequired();
  });

  it("伝票種別を変えると、その種別を通知する", () => {
    const { setDocumentType } = renderFields();
    fireEvent.change(screen.getByRole("option", { name: "赤伝(訂正)" }).closest("select")!, {
      target: { value: "CORRECTION" },
    });
    expect(setDocumentType).toHaveBeenCalledWith("CORRECTION");
  });
});

describe("SalesInvoiceBasicFields: 取引先と受注", () => {
  it("取引が停止中の取引先は選択肢に出さないが、選ばれている取引先は残す", () => {
    renderFields({ partnerId: "P-2" });
    expect(screen.getByRole("option", { name: "[P-2] 休止先" })).toBeInTheDocument();
  });

  it("取引が停止中で、選ばれていない取引先は選択肢に出さない", () => {
    renderFields({ partnerId: "P-1" });
    expect(screen.queryByRole("option", { name: "[P-2] 休止先" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "[P-1] 取引先1" })).toBeInTheDocument();
  });

  it("受注から選択を押すと、受注の選択を開く", () => {
    const { onOpenOrderPicker } = renderFields();
    fireEvent.click(screen.getByRole("button", { name: "📦 受注から選択" }));
    expect(onOpenOrderPicker).toHaveBeenCalledTimes(1);
  });
});

describe("SalesInvoiceBasicFields: 入力", () => {
  it("売上管理コードは読み取り専用で表示する", () => {
    renderFields();
    expect(screen.getByDisplayValue("SI-1")).toBeDisabled();
  });

  it("件名と計上日の入力を、それぞれ通知する", () => {
    const { setInvoiceTitle, setInvoiceDate, fieldOf } = renderFields();
    fireEvent.change(fieldOf("売上件名 / プロジェクト名").querySelector("input")!, {
      target: { value: "新しい件名" },
    });
    expect(setInvoiceTitle).toHaveBeenCalledWith("新しい件名");
    fireEvent.change(fieldOf("売上計上日 *").querySelector("input")!, { target: { value: "2026-10-01" } });
    expect(setInvoiceDate).toHaveBeenCalledWith("2026-10-01");
  });

  it("元の売上の番号を入力すると、通知する", () => {
    const { setOriginalInvoiceId } = renderFields({ documentType: "RETURN" });
    fireEvent.change(screen.getByPlaceholderText("伝票番号を入力または候補から選択"), {
      target: { value: "SI-1" },
    });
    expect(setOriginalInvoiceId).toHaveBeenCalledWith("SI-1");
  });
});
