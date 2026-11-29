import { describe, it, expect, vi, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { SalesInvoiceForm } from "./SalesInvoiceForm";

// TSK-019: SalesInvoiceForm のテスト(権限が無い時・承認待ちの時は入力欄をまとめて止める)
// 入力の状態は useSalesInvoiceForm が持つため、フックと子の部品は差し替え、この画面の判断だけを見る

const hook = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));

vi.mock("../_hooks/useSalesInvoiceForm", () => ({
  // 画面が使う値・操作のうち、ここで指定していないものは何もしない関数として返す
  useSalesInvoiceForm: () =>
    new Proxy(hook.values, {
      get: (target, key: string) => (key in target ? target[key] : () => {}),
    }),
}));
vi.mock("../../../_shared/ui/DocumentCompletionControl", () => ({ DocumentCompletionControl: () => null }));
vi.mock("./SalesInvoiceFormHeader", () => ({ SalesInvoiceFormHeader: () => null }));
vi.mock("./SalesInvoiceCompanyAndTermsFields", () => ({ SalesInvoiceCompanyAndTermsFields: () => null }));
vi.mock("./SalesInvoiceBasicFields", () => ({ SalesInvoiceBasicFields: () => null }));
vi.mock("./SalesInvoiceItemsTable", () => ({ SalesInvoiceItemsTable: () => null }));
vi.mock("./SalesInvoiceAttachmentsSection", () => ({ SalesInvoiceAttachmentsSection: () => null }));
vi.mock("./SalesInvoiceStatusAndActions", () => ({ SalesInvoiceStatusAndActions: () => null }));
vi.mock("./SalesOrderPickerModal", () => ({ SalesOrderPickerModal: () => null }));
vi.mock("./SalesInvoiceMailModal", () => ({ SalesInvoiceMailModal: () => null }));

function renderForm(props: Record<string, unknown> = {}, values: Record<string, unknown> = {}) {
  hook.values = { status: "DRAFT", items: [], attachments: [], partnerContacts: [], ...values };
  return render(
    <SalesInvoiceForm
      editingId={null}
      invoiceId=""
      partners={[]}
      products={[]}
      userMaster={[]}
      onSubmit={vi.fn()}
      onSubmitForApproval={vi.fn()}
      onSubmitApprovedEdit={vi.fn()}
      isSubmitting={false}
      isSalesInvoiceWfEnabled={false}
      onBackToList={vi.fn()}
      onGeneratePDF={vi.fn()}
      fetchSpecialPrice={vi.fn()}
      {...props}
    />,
  );
}

afterEach(() => {
  hook.values = {};
});

describe("SalesInvoiceForm: 権限による参照だけの表示", () => {
  it("編集中で更新の権限が無い時は、入力欄をまとめて止める", () => {
    const { container } = renderForm({ editingId: "SI-1", canUpdate: false });
    expect(container.querySelector("fieldset")).toBeDisabled();
  });

  it("新規で登録の権限が無い時は、入力欄をまとめて止める", () => {
    const { container } = renderForm({ canCreate: false });
    expect(container.querySelector("fieldset")).toBeDisabled();
  });

  it("権限があれば、入力欄は押せる", () => {
    const { container } = renderForm({ editingId: "SI-1", canUpdate: true });
    expect(container.querySelector("fieldset")).not.toBeDisabled();
  });

  it("承認の機能が有効で承認待ちの売上は、権限があっても入力欄を止める", () => {
    const { container } = renderForm(
      { editingId: "SI-1", canUpdate: true, isSalesInvoiceWfEnabled: true },
      { status: "PENDING_DELETION" },
    );
    expect(container.querySelector("fieldset")).toBeDisabled();
  });
});
