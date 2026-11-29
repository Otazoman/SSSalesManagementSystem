import { describe, it, expect, vi, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { QuoteForm } from "./QuoteForm";

// TSK-019: QuoteForm のテスト(権限が無い時・承認待ち・失注の時は入力欄をまとめて止める)
// 入力の状態は useQuoteForm が持つため、フックと子の部品は差し替え、この画面の判断だけを見る

const hook = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));

vi.mock("../_hooks/useQuoteForm", () => ({
  // 画面が使う値・操作のうち、ここで指定していないものは何もしない関数として返す
  useQuoteForm: () =>
    new Proxy(hook.values, {
      get: (target, key: string) => (key in target ? target[key] : () => {}),
    }),
}));
vi.mock("../../../_shared/ui/DocumentCompletionControl", () => ({ DocumentCompletionControl: () => null }));
vi.mock("./QuoteFormHeader", () => ({ QuoteFormHeader: () => null }));
vi.mock("./QuoteCompanyAndTermsFields", () => ({ QuoteCompanyAndTermsFields: () => null }));
vi.mock("./QuoteBasicFields", () => ({ QuoteBasicFields: () => null }));
vi.mock("./QuoteItemsTable", () => ({ QuoteItemsTable: () => null }));
vi.mock("./QuoteAttachmentsSection", () => ({ QuoteAttachmentsSection: () => null }));
vi.mock("./QuoteStatusAndActions", () => ({ QuoteStatusAndActions: () => null }));
vi.mock("./QuoteMailModal", () => ({ QuoteMailModal: () => null }));
vi.mock("./QuoteLostControl", () => ({ QuoteLostControl: () => null }));

function renderForm(props: Record<string, unknown> = {}, values: Record<string, unknown> = {}) {
  hook.values = { status: "DRAFT", items: [], attachments: [], partnerContacts: [], ...values };
  return render(
    <QuoteForm
      editingId={null}
      quoteId=""
      partners={[]}
      products={[]}
      userMaster={[]}
      onSubmit={vi.fn()}
      onSubmitForApproval={vi.fn()}
      onSubmitApprovedEdit={vi.fn()}
      getSiblingVersions={() => []}
      onBackToList={vi.fn()}
      onGeneratePDF={vi.fn()}
      fetchSpecialPrice={vi.fn()}
      onOpenEditForm={vi.fn()}
      isSubmitting={false}
      isQuoteWfEnabled={false}
      {...props}
    />,
  );
}

afterEach(() => {
  hook.values = {};
});

describe("QuoteForm: 権限による参照だけの表示", () => {
  it("編集中で更新の権限が無い時は、入力欄をまとめて止める", () => {
    const { container } = renderForm({ editingId: "QT-1-1", canUpdate: false });
    expect(container.querySelector("fieldset")).toBeDisabled();
  });

  it("新規で登録の権限が無い時は、入力欄をまとめて止める", () => {
    const { container } = renderForm({ canCreate: false });
    expect(container.querySelector("fieldset")).toBeDisabled();
  });

  it("権限があれば、入力欄は押せる", () => {
    const { container } = renderForm({ editingId: "QT-1-1", canUpdate: true });
    expect(container.querySelector("fieldset")).not.toBeDisabled();
  });

  it("承認の機能が有効で承認待ちの見積は、権限があっても入力欄を止める", () => {
    const { container } = renderForm(
      { editingId: "QT-1-1", canUpdate: true, isQuoteWfEnabled: true },
      { status: "PENDING_APPROVAL" },
    );
    expect(container.querySelector("fieldset")).toBeDisabled();
  });

  it("承認の機能が無効なら、承認待ちの状態でも入力欄は止めない", () => {
    const { container } = renderForm(
      { editingId: "QT-1-1", canUpdate: true, isQuoteWfEnabled: false },
      { status: "PENDING_APPROVAL" },
    );
    expect(container.querySelector("fieldset")).not.toBeDisabled();
  });

  it("失注の見積は、承認の機能の設定にかかわらず入力欄を止める", () => {
    const { container } = renderForm(
      { editingId: "QT-1-1", canUpdate: true, isQuoteWfEnabled: false },
      { status: "LOST" },
    );
    expect(container.querySelector("fieldset")).toBeDisabled();
  });
});
