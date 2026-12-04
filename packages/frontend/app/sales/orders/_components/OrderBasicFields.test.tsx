import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OrderBasicFields } from "./OrderBasicFields";

// TSK-019: OrderBasicFields のテスト(対象見積の表示の出し分け・休止中の取引先・担当者とプロジェクトの選択・入力の通知)

function renderFields(overrides: Record<string, unknown> = {}) {
  const handlers = {
    setOrderTitle: vi.fn(),
    onPartnerChange: vi.fn(),
    setOrderDate: vi.fn(),
    onSalesPersonChange: vi.fn(),
    setSalesPersonDepartment: vi.fn(),
    setInputPersonEmployeeNumber: vi.fn(),
    setProjectId: vi.fn(),
  };
  render(
    <OrderBasicFields
      orderId="SO-1"
      orderTitle="受注A"
      partnerId="P-1"
      partners={[
        { id: "P-1", name: "取引先1", status: "active" },
        { id: "P-2", name: "休止先", status: "suspended" },
      ] as never}
      sourceQuoteId={null}
      orderDate="2026-09-02"
      salesPersonEmployeeNumber=""
      userMaster={[{ id: "U-1", name: "営業太郎", employeeNumber: "E-1" }] as never}
      salesPersonDepartment=""
      departments={[{ id: "D-1", name: "営業部" }]}
      inputPersonEmployeeNumber=""
      projectId=""
      projects={[{ id: "PJ-1", name: "案件X" }]}
      {...handlers}
      {...overrides}
    />,
  );
  const fieldOf = (label: string | RegExp) => screen.getByText(label).parentElement!;
  return { ...handlers, fieldOf };
}

describe("OrderBasicFields: 対象見積", () => {
  it("見積から作った受注は、対象見積の番号とプレビューの口を出す", () => {
    renderFields({ sourceQuoteId: "QT-1-1" });
    expect(screen.getByDisplayValue("QT-1-1")).toBeDisabled();
    expect(screen.getByRole("button", { name: /対象見積\[QT-1-1\]/ })).toBeInTheDocument();
  });

  it("見積が無い受注では、対象見積の欄を出さない", () => {
    renderFields();
    expect(screen.queryByText("対象見積")).not.toBeInTheDocument();
  });

  it("受注管理コードは読み取り専用で表示する", () => {
    renderFields();
    expect(screen.getByDisplayValue("SO-1")).toBeDisabled();
  });
});

describe("OrderBasicFields: 取引先", () => {
  it("取引が停止中の取引先は選択肢に出さないが、選ばれている取引先は残す", () => {
    renderFields({ partnerId: "P-2" });
    expect(screen.getByRole("option", { name: "[P-2] 休止先" })).toBeInTheDocument();
  });

  it("取引が停止中で、選ばれていない取引先は選択肢に出さない", () => {
    renderFields({ partnerId: "P-1" });
    expect(screen.queryByRole("option", { name: "[P-2] 休止先" })).not.toBeInTheDocument();
  });

  it("取引先を変えると、その取引先を通知する", () => {
    const { onPartnerChange } = renderFields();
    fireEvent.change(screen.getByRole("option", { name: "[P-1] 取引先1" }).closest("select")!, {
      target: { value: "P-1" },
    });
    expect(onPartnerChange).toHaveBeenCalledWith("P-1");
  });
});

describe("OrderBasicFields: 担当者・プロジェクト・入力", () => {
  it("自社担当者は、名前と社員番号を出し、選ぶと社員番号を通知する", () => {
    const { onSalesPersonChange, fieldOf } = renderFields();
    expect(screen.getAllByRole("option", { name: "営業太郎 (E-1)" })).toHaveLength(2);
    fireEvent.change(fieldOf("自社担当者 *").querySelector("select")!, {
      target: { value: "E-1" },
    });
    expect(onSalesPersonChange).toHaveBeenCalledWith("E-1");
  });

  it("入力担当者とプロジェクトを選ぶと、それぞれ通知する", () => {
    const { setInputPersonEmployeeNumber, setProjectId, fieldOf } = renderFields();
    fireEvent.change(screen.getByRole("option", { name: "[PJ-1] 案件X" }).closest("select")!, {
      target: { value: "PJ-1" },
    });
    expect(setProjectId).toHaveBeenCalledWith("PJ-1");
    fireEvent.change(fieldOf(/^入力担当者/).querySelector("select")!, {
      target: { value: "E-1" },
    });
    expect(setInputPersonEmployeeNumber).toHaveBeenCalledWith("E-1");
  });

  it("受注件名と受注日の入力を、それぞれ通知する", () => {
    const { setOrderTitle, setOrderDate, fieldOf } = renderFields();
    fireEvent.change(screen.getByDisplayValue("受注A"), { target: { value: "新しい件名" } });
    expect(setOrderTitle).toHaveBeenCalledWith("新しい件名");
    fireEvent.change(fieldOf("受注日 *").querySelector("input")!, { target: { value: "2026-10-05" } });
    expect(setOrderDate).toHaveBeenCalledWith("2026-10-05");
  });
});
