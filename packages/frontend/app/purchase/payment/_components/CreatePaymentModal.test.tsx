import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CreatePaymentModal } from "./CreatePaymentModal";
import type { ComponentProps } from "react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

type ModalProps = ComponentProps<typeof CreatePaymentModal>;

const baseForm = {
  partnerId: "P-1",
  mode: "PERIODIC" as const,
  paymentDate: "2026-09-21",
  periodStart: "2026-09-01",
  periodEnd: "2026-09-30",
  title: "",
  memo: "",
  purchaseRecognitionIds: [] as string[],
  itemReceiptSelections: [] as ModalProps["createForm"]["itemReceiptSelections"],
  manualItems: [] as ModalProps["createForm"]["manualItems"],
};

const recognition = {
  id: "SR-1",
  title: null,
  partnerId: "P-1",
  recognitionDate: "2026-09-10T00:00:00.000Z",
  totalAmount: 11000,
  taxAmount: 1000,
  isAdvancePrepaid: false,
  advanceOrderId: null,
  advancePaidAt: null,
};

const receipt = {
  id: "RCPT-1",
  partnerId: "P-1",
  receivedDate: "2026-09-09T00:00:00.000Z",
  supplierInvoiceNumber: null,
  computedAmount: 11000,
  computedTaxAmount: 1000,
  requiresManualAmount: false,
};

function renderModal(overrides: Partial<ModalProps> = {}) {
  const props: ModalProps = {
    isOpen: true,
    createForm: baseForm,
    setCreateForm: vi.fn(),
    candidateRecognitions: [recognition],
    candidateItemReceipts: [receipt],
    onPartnerChange: vi.fn(),
    onToggleRecognition: vi.fn(),
    onToggleItemReceipt: vi.fn(),
    onItemReceiptAmountChange: vi.fn(),
    onAddManualItem: vi.fn(),
    onRemoveManualItem: vi.fn(),
    onManualItemChange: vi.fn(),
    onClose: vi.fn(),
    onSubmit: vi.fn(),
    ...overrides,
  };
  return render(<CreatePaymentModal {...props} />);
}

describe("CreatePaymentModal: L-1-b 二重支払の警告", () => {
  it("紐づく検収が支払対象済みの仕入には警告バッジを表示する", () => {
    renderModal({
      candidateRecognitions: [{ ...recognition, linkedReceiptIds: ["RCPT-1"], linkedReceiptPaid: true }],
    });

    expect(screen.getByText("⚠ 同じ納品の検収が支払対象済み")).toBeInTheDocument();
  });

  it("警告のない仕入にはバッジを表示しない", () => {
    renderModal();

    expect(screen.queryByText(/同じ納品の検収が支払対象済み/)).not.toBeInTheDocument();
  });

  it("紐づく仕入が支払済みの検収には警告バッジを表示する(検収タブ)", () => {
    renderModal({
      candidateItemReceipts: [{ ...receipt, linkedRecognitionIds: ["SR-9"], linkedRecognitionPaid: true }],
    });
    fireEvent.click(screen.getByText("📦 検収から選択"));

    expect(screen.getByText("⚠ 同じ納品の仕入が支払済み")).toBeInTheDocument();
  });

  it("紐づく仕入と検収を同じ支払に両方選ぶと、警告バナーを表示する", () => {
    renderModal({
      candidateRecognitions: [{ ...recognition, linkedReceiptIds: ["RCPT-1"], linkedReceiptPaid: false }],
      createForm: {
        ...baseForm,
        purchaseRecognitionIds: ["SR-1"],
        itemReceiptSelections: [{ id: "RCPT-1", amount: "11000", taxAmount: "1000", requiresManualAmount: false }],
      },
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("二重支払の可能性");
    expect(alert).toHaveTextContent("仕入[SR-1] と 検収[RCPT-1]");
  });

  it("片方だけ選んでいる場合はバナーを表示しない", () => {
    renderModal({
      candidateRecognitions: [{ ...recognition, linkedReceiptIds: ["RCPT-1"], linkedReceiptPaid: false }],
      createForm: { ...baseForm, purchaseRecognitionIds: ["SR-1"] },
    });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("CreatePaymentModal: BUG-057 赤伝(返品など)の表示と選択合計", () => {
  it("赤伝は△付きで表示し、選択合計から差し引く", () => {
    renderModal({
      createForm: { ...baseForm, purchaseRecognitionIds: ["SR-1", "SR-RED"] },
      candidateRecognitions: [
        { ...recognition, totalAmount: 253000 },
        { ...recognition, id: "SR-RED", totalAmount: 12650, documentType: "RETURN" },
      ],
    });

    expect(screen.getByText("△¥12,650")).toBeInTheDocument();
    expect(screen.getByText("¥240,350")).toBeInTheDocument();
  });
});

describe("CreatePaymentModal: BUG-063 取引停止の仕入先", () => {
  // PERF-13: 支払先は候補検索。候補は有効・仮登録の仕入先・兼用だけ(取引停止は候補に出さない)
  it("支払先は候補検索で選ぶ。候補は仕入先・兼用で、有効・仮登録だけを検索する", async () => {
    const spy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/partners") return jsonResponse({ data: [{ id: "P-1", name: "仕入先1", type: "SUPPLIER", status: "active" }], pagination: { total: 1 } });
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", spy);
    const user = userEvent.setup();
    render(
      <SwrTestWrapper>
        <CreatePaymentModal
          {...({
            isOpen: true,
            createForm: { ...baseForm, partnerId: "" },
            setCreateForm: vi.fn(),
            candidateRecognitions: [],
            candidateItemReceipts: [],
            onPartnerChange: vi.fn(),
            onToggleRecognition: vi.fn(),
            onToggleItemReceipt: vi.fn(),
            onItemReceiptAmountChange: vi.fn(),
            onAddManualItem: vi.fn(),
            onRemoveManualItem: vi.fn(),
            onManualItemChange: vi.fn(),
            onClose: vi.fn(),
            onSubmit: vi.fn(),
          } as unknown as ModalProps)}
        />
      </SwrTestWrapper>,
    );

    await user.type(screen.getByRole("combobox", { name: "支払先" }), "仕入");
    expect(await screen.findByRole("option", { name: "P-1 仕入先1" })).toBeInTheDocument();
    const search = spy.mock.calls.map((c) => new URL(String(c[0]), "http://localhost")).find((u) => u.pathname === "/api/partners");
    expect(search?.searchParams.get("types")).toBe("SUPPLIER,BOTH");
    expect(search?.searchParams.get("statuses")).toBe("active,temporary");
  });
});

describe("CreatePaymentModal: BUG-162 未払仕入の件名", () => {
  it("件名を出し、無ければ「(件名なし)」と出す", () => {
    renderModal({ candidateRecognitions: [{ ...recognition, title: "部品 仕入" }, { ...recognition, id: "SR-2" }] });
    expect(screen.getByText("部品 仕入")).toBeInTheDocument();
    expect(screen.getByText("(件名なし)")).toBeInTheDocument();
  });
});
