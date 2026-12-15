import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { OrderBasicFields } from "./OrderBasicFields";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

// TSK-019: OrderBasicFields のテスト(対象見積の表示の出し分け・取引先の候補検索・担当者とプロジェクトの選択・入力の通知)

afterEach(() => resetMasterByIdsForTests());

// 取引先は全件を読まず、候補検索と by-ids で読む(PERF-13)
const PARTNERS = [
  { id: "P-1", name: "取引先1", status: "active", type: "CUSTOMER" },
  { id: "P-2", name: "休止先", status: "suspended", type: "CUSTOMER" },
];

function renderFields(overrides: Record<string, unknown> = {}) {
  // 担当者は全件を読まず、候補検索と by-ids で従業員番号から読む(PERF-15)
  const spy = stubMasterByIds({
    partners: PARTNERS,
    users: [{ id: "E-1", employeeNumber: "E-1", name: "営業太郎", isActive: true }],
  });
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
      sourceQuoteId={null}
      orderDate="2026-09-02"
      salesPersonEmployeeNumber=""
      salesPersonDepartment=""
      departments={[{ id: "D-1", name: "営業部" }]}
      inputPersonEmployeeNumber=""
      projectId=""
      projects={[{ id: "PJ-1", name: "案件X" }]}
      {...handlers}
      {...overrides}
    />,
    { wrapper: SwrTestWrapper },
  );
  const fieldOf = (label: string | RegExp) => screen.getByText(label).parentElement!;
  return { ...handlers, fieldOf, spy };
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
  it("選ばれている取引先の名前を by-ids で読んで出す", async () => {
    renderFields({ partnerId: "P-1" });
    expect(await screen.findByDisplayValue("P-1 取引先1")).toBeInTheDocument();
  });

  it("取引が停止中の取引先も、選ばれていれば名前を出す", async () => {
    renderFields({ partnerId: "P-2" });
    expect(await screen.findByDisplayValue("P-2 休止先")).toBeInTheDocument();
  });

  it("候補は得意先(CUSTOMER・BOTH)で、有効・仮登録の取引先だけを検索する", async () => {
    const { spy } = renderFields();
    fireEvent.change(screen.getByLabelText("得意先 *"), { target: { value: "取" } });
    await screen.findByRole("option", { name: "P-1 取引先1" });
    const searchCall = spy.mock.calls.map((c) => decodeURIComponent(String(c[0]))).find((u) => u.includes("keyword="));
    const url = searchCall ?? "";
    expect(url).toContain("/api/partners?");
    expect(url).toContain("keyword=取");
    expect(url).toContain("types=CUSTOMER,BOTH");
    expect(url).toContain("statuses=active,temporary");
    expect(screen.queryByRole("option", { name: "P-2 休止先" })).not.toBeInTheDocument();
  });

  it("候補から取引先を選ぶと、その取引先の行を通知する", async () => {
    const { onPartnerChange } = renderFields();
    fireEvent.change(screen.getByLabelText("得意先 *"), { target: { value: "取" } });
    fireEvent.click(await screen.findByRole("option", { name: "P-1 取引先1" }));
    expect(onPartnerChange).toHaveBeenCalledWith("P-1", expect.objectContaining({ id: "P-1", name: "取引先1" }));
  });
});

describe("OrderBasicFields: 担当者・プロジェクト・入力", () => {
  it("自社担当者は候補から選ぶと、行を添えて社員番号を通知する", async () => {
    const { onSalesPersonChange } = renderFields();
    fireEvent.change(screen.getByLabelText("自社担当者"), { target: { value: "営業" } });
    fireEvent.click(await screen.findByRole("option", { name: "営業太郎(E-1)" }));
    expect(onSalesPersonChange).toHaveBeenCalledWith("E-1", expect.objectContaining({ employeeNumber: "E-1" }));
  });

  it("入力担当者は候補から選ぶと社員番号を通知し、プロジェクトは選ぶと通知する", async () => {
    const { setInputPersonEmployeeNumber, setProjectId } = renderFields();
    fireEvent.change(screen.getByRole("option", { name: "[PJ-1] 案件X" }).closest("select")!, {
      target: { value: "PJ-1" },
    });
    expect(setProjectId).toHaveBeenCalledWith("PJ-1");
    fireEvent.change(screen.getByLabelText("入力担当者"), { target: { value: "営業" } });
    fireEvent.click(await screen.findByRole("option", { name: "営業太郎(E-1)" }));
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

describe("OrderBasicFields: 新規の取引先", () => {
  it("取引先が空の時は必須の欄として出し、既定では取引先を入れない", () => {
    renderFields({ partnerId: "" });
    expect(screen.getByLabelText("得意先 *")).toBeRequired();
    expect(screen.getByLabelText("得意先 *")).toHaveValue("");
  });
});
