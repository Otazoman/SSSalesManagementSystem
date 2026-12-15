import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SalesInvoiceBasicFields } from "./SalesInvoiceBasicFields";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

const EMPTY_PAGE = new Response(JSON.stringify({ data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } }), {
  headers: { "Content-Type": "application/json" },
});

afterEach(() => {
  resetMasterByIdsForTests();
});

// 取引先は全件を読まず、候補検索と by-ids で読む(PERF-13)
const PARTNERS = [
  { id: "P-1", name: "取引先1", status: "active", type: "CUSTOMER" },
  { id: "P-2", name: "休止先", status: "suspended", type: "CUSTOMER" },
];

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
  const spy = stubMasterByIds({ partners: PARTNERS });
  render(
    <SalesInvoiceBasicFields
      invoiceId="SI-1"
      invoiceTitle="売上A"
      partnerId="P-1"
      invoiceDate="2026-09-01"
      documentType="SALE"
      originalInvoiceId=""
      originalRow={null}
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
    { wrapper: SwrTestWrapper },
  );
  // 項目名のラベルは入力と結び付いていないため、ラベルの隣の要素を取る
  const fieldOf = (label: string) => screen.getByText(label).parentElement!;
  return { ...handlers, fieldOf, spy };
}

describe("SalesInvoiceBasicFields: 伝票種別と元の売上", () => {
  it("通常売上の時は、元の売上の欄を出さない", () => {
    renderFields({ documentType: "SALE" });
    expect(screen.queryByText(/対象の元の売上/)).not.toBeInTheDocument();
  });

  it("返品の時は、元の売上を必須の欄として出す", () => {
    renderFields({ documentType: "RETURN" });
    expect(screen.getByText(/対象の元の売上/)).toHaveTextContent("対象の元の売上 *");
    expect(screen.getByText("指定しない")).toBeInTheDocument();
  });

  it("赤伝(訂正)の時は、元の売上を任意にする", () => {
    renderFields({ documentType: "CORRECTION" });
    expect(screen.getByText(/対象の元の売上\s*\(任意/)).toBeInTheDocument();
    expect(screen.getByText("指定しない")).toBeInTheDocument();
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
  it("選ばれている取引先の名前を by-ids で読んで出す", async () => {
    renderFields({ partnerId: "P-1" });
    expect(await screen.findByDisplayValue("P-1 取引先1")).toBeInTheDocument();
  });

  it("取引が停止中の取引先も、選ばれていれば名前を出す", async () => {
    renderFields({ partnerId: "P-2" });
    expect(await screen.findByDisplayValue("P-2 休止先")).toBeInTheDocument();
  });

  it("候補は得意先(CUSTOMER・BOTH)の有効・仮登録の取引先から検索し、停止中は候補に出さない", async () => {
    const { spy } = renderFields({ partnerId: "" });
    fireEvent.change(screen.getByLabelText("取引先 *"), { target: { value: "取" } });
    await waitFor(() => expect(screen.getByRole("option", { name: "P-1 取引先1" })).toBeInTheDocument());
    const search = spy.mock.calls.map((c) => decodeURIComponent(String(c[0]))).find((u) => u.includes("keyword="));
    expect(search).toContain("types=CUSTOMER,BOTH");
    expect(search).toContain("statuses=active,temporary");
    expect(screen.queryByRole("option", { name: "P-2 休止先" })).not.toBeInTheDocument();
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

  // BUG-162: 元の売上は一覧から選ぶ。選んでいる伝票は番号・件名を出し、解除で外す
  it("選ぶを押すと、元の売上の一覧を開く", () => {
    vi.stubGlobal("fetch", vi.fn(async () => EMPTY_PAGE.clone()));
    renderFields({ documentType: "RETURN" });
    fireEvent.click(screen.getByRole("button", { name: "選ぶ" }));
    expect(screen.getByText("対象の元の売上を選ぶ")).toBeInTheDocument();
  });

  it("選んでいる元の売上の番号・件名を出し、解除すると空にして通知する", () => {
    const { setOriginalInvoiceId } = renderFields({
      documentType: "RETURN",
      originalRow: { id: "SI-1", title: "元の売上A" },
    });
    expect(screen.getByText("SI-1")).toBeInTheDocument();
    expect(screen.getByText("元の売上A")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "解除" }));
    expect(setOriginalInvoiceId).toHaveBeenCalledWith("");
  });
});

describe("SalesInvoiceBasicFields: 新規の取引先", () => {
  it("取引先が空の時は必須の欄として出し、既定では取引先を入れない", () => {
    renderFields({ partnerId: "" });
    expect(screen.getByLabelText("取引先 *")).toBeRequired();
    expect(screen.getByLabelText("取引先 *")).toHaveValue("");
  });
});
