import { describe, it, expect, vi, afterEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import { DealFormModal } from "./DealFormModal";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

// 取引先は候補検索と by-ids で読む(PERF-13)。テストでは fetch をスタブで差し替える
const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui, { wrapper: SwrTestWrapper });
afterEach(() => resetMasterByIdsForTests());

// TSK-019: DealFormModal のテスト(面談者の追加と外す・タスクの編集・紐づける見積・添付・権限による入力の止め方)
// 入力の状態は useDealForm が持つため、ここでは画面に渡される状態と、画面から呼ばれる操作だけを見る

type Overrides = Record<string, unknown>;

function makeF(overrides: Overrides = {}) {
  const f = {
    open: true,
    savedVersion: 0,
    canSave: true,
    saving: false,
    uploading: false,
    message: "",
    error: "",
    form: {
      id: null,
      partnerId: "",
      status: "OPEN",
      title: "",
      dealDate: "2026-09-01",
      startTime: "",
      endTime: "",
      location: "",
      ownerEmployeeNumber: "",
      memo: "",
      groupId: "",
      attendees: [],
      tasks: [],
      quotes: [],
    },
    candidates: { prospectContacts: [], partnerContacts: [] },
    pendingFiles: [],
    uploadProgress: null,
    groups: [{ id: "G-1", name: "新規案件A", dealCount: 2 }],
    createGroup: vi.fn(async () => true),
    detail: null,
    close: vi.fn(),
    save: vi.fn(async () => {}),
    changePartner: vi.fn(),
    change: vi.fn(),
    addAttendee: vi.fn(),
    removeAttendee: vi.fn(),
    addTask: vi.fn(),
    changeTask: vi.fn(),
    removeTask: vi.fn(),
    toggleQuote: vi.fn(),
    createProspectContact: vi.fn(async () => true),
    removeAttachment: vi.fn(async () => {}),
    uploadAttachment: vi.fn(async () => {}),
    addPendingFiles: vi.fn(),
    removePendingFile: vi.fn(),
    retryPendingFiles: vi.fn(async () => {}),
    ...overrides,
  };
  return f;
}

const partners = [{ id: "P-1", name: "見込み客A", type: "PROSPECT" }];

// 社員は全件を読まず、候補検索と by-ids で読む(PERF-15)
const users = [
  { id: "E-1", employeeNumber: "E-1", name: "営業太郎", isActive: true },
  { id: "E-9", employeeNumber: "E-9", name: "退職花子", isActive: false },
];

function renderModal(f: ReturnType<typeof makeF>, canEdit = true, canCreateGroup = true, canAttach = true) {
  stubMasterByIds({ partners, users });
  render(
    <DealFormModal
      f={f as never}
     
      canEdit={canEdit}
      canCreateGroup={canCreateGroup}
      canAttach={canAttach}
    />,
  );
}

describe("DealFormModal: 表示", () => {
  it("開いていない時は何も出さない", () => {
    renderModal(makeF({ open: false }));
    expect(screen.queryByText("🤝 商談を登録")).not.toBeInTheDocument();
  });

  it("新規の時は「商談を登録」と出し、取引先を選べる", () => {
    renderModal(makeF());
    expect(screen.getByText("🤝 商談を登録")).toBeInTheDocument();
    expect(screen.getByLabelText("取引先(見込み客)")).toBeEnabled();
  });

  it("既存の商談は番号を出し、取引先は変えられない", async () => {
    renderModal(makeF({ form: { ...makeF().form, id: "DL-5", partnerId: "P-1" } }));
    expect(screen.getByText("🤝 商談 DL-5")).toBeInTheDocument();
    expect(await screen.findByDisplayValue("P-1 見込み客A(見込み客)")).toBeDisabled();
  });

  it("参照だけの権限では、入力欄を押せず、保存の代わりに閉じるを出す", () => {
    renderModal(makeF(), false);
    expect(screen.getByRole("button", { name: "閉じる" })).toBeInTheDocument();
    expect(screen.getByDisplayValue("2026-09-01")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "登録" })).not.toBeInTheDocument();
  });

  it("保存を押すと保存を呼ぶ。保存できない時は押せない", () => {
    const f = makeF({ canSave: false });
    renderModal(f);
    expect(screen.getByRole("button", { name: "登録" })).toBeDisabled();
  });

  it("保存を押すと、保存を呼ぶ", () => {
    const f = makeF();
    renderModal(f);
    fireEvent.click(screen.getByRole("button", { name: "登録" }));
    expect(f.save).toHaveBeenCalledTimes(1);
  });

  it("商談名の入力を、項目名つきで通知する", () => {
    const f = makeF();
    renderModal(f);
    fireEvent.change(screen.getByRole("textbox", { name: /商談名/ }), { target: { value: "導入相談" } });
    expect(f.change).toHaveBeenCalledWith("title", "導入相談");
  });

  it("状態を変えると、その値を通知する", () => {
    const f = makeF();
    renderModal(f);
    fireEvent.change(screen.getByRole("option", { name: "受注(成約)" }).closest("select")!, {
      target: { value: "WON" },
    });
    expect(f.change).toHaveBeenCalledWith("status", "WON");
  });
});

describe("DealFormModal: 面談者", () => {
  it("面談者がまだいない時は、その旨を出す", () => {
    renderModal(makeF());
    expect(screen.getByText("面談者はまだ追加されていません")).toBeInTheDocument();
  });

  it("取引先を選ぶまでは、面談者の候補を選べない", () => {
    renderModal(makeF());
    // 見込客担当者・取引先担当者の選択は、取引先を選ぶまで押せない
    const [prospectSelect, partnerSelect] = screen
      .getAllByRole("option", { name: "選択して追加" })
      .map((o) => o.closest("select"));
    expect(prospectSelect).toBeDisabled();
    expect(partnerSelect).toBeDisabled();
  });

  it("見込客担当者を選ぶと、部署と役職を添えて追加する", () => {
    const f = makeF({
      form: { ...makeF().form, partnerId: "P-1" },
      candidates: {
        prospectContacts: [{ id: "PC-1", name: "見込 花子", departmentName: "総務", position: "課長" }],
        partnerContacts: [],
      },
    });
    renderModal(f);
    fireEvent.change(screen.getByRole("option", { name: "見込 花子(総務)" }).closest("select")!, {
      target: { value: "PC-1" },
    });
    expect(f.addAttendee).toHaveBeenCalledWith({
      kind: "PROSPECT_CONTACT",
      refId: "PC-1",
      name: "見込 花子",
      note: "総務 課長",
    });
  });

  it("取引先担当者と自社同席者を追加すると、それぞれの種別で追加する", async () => {
    const f = makeF({
      form: { ...makeF().form, partnerId: "P-1" },
      candidates: { prospectContacts: [], partnerContacts: [{ id: "TC-1", name: "取引 次郎", departmentName: null }] },
    });
    renderModal(f);
    fireEvent.change(screen.getByRole("option", { name: "取引 次郎" }).closest("select")!, {
      target: { value: "TC-1" },
    });
    expect(f.addAttendee).toHaveBeenLastCalledWith({
      kind: "PARTNER_CONTACT",
      refId: "TC-1",
      name: "取引 次郎",
      note: null,
    });
    fireEvent.change(screen.getByLabelText("自社同席者"), { target: { value: "営業" } });
    fireEvent.click(await screen.findByRole("option", { name: "営業太郎(E-1)" }));
    expect(f.addAttendee).toHaveBeenLastCalledWith({ kind: "EMPLOYEE", refId: "E-1", name: "営業太郎", note: null });
  });

  it("商談担当は有効な社員を候補から選ぶと社員番号を通知し、無効な社員は候補に出さない", async () => {
    const f = makeF();
    renderModal(f);
    fireEvent.change(screen.getByRole("combobox", { name: "商談担当(自社)" }), { target: { value: "退職" } });
    expect(await screen.findByText("該当なし")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "商談担当(自社)" }), { target: { value: "営業" } });
    fireEvent.click(await screen.findByRole("option", { name: "営業太郎(E-1)" }));
    expect(f.change).toHaveBeenCalledWith("ownerEmployeeNumber", "E-1");
  });

  it("その他(未登録)は、氏名を入れた時だけ追加でき、空白を除いて追加する", () => {
    const f = makeF({ form: { ...makeF().form, partnerId: "P-1" } });
    renderModal(f);
    const button = screen.getByRole("button", { name: "追加" });
    expect(button).toBeDisabled();

    const input = screen.getByPlaceholderText("氏名を入力(担当者未登録の相手)");
    fireEvent.change(input, { target: { value: "  田中  " } });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(f.addAttendee).toHaveBeenCalledWith({ kind: "FREE", refId: null, name: "田中", note: null });
    expect(input).toHaveValue("");
  });

  it("面談者を外すと、その位置で外すを呼ぶ", () => {
    const f = makeF({
      form: {
        ...makeF().form,
        partnerId: "P-1",
        attendees: [{ kind: "FREE", refId: null, name: "田中", note: "営業部" }],
      },
    });
    renderModal(f);
    expect(screen.getByText("営業部")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "外す" }));
    expect(f.removeAttendee).toHaveBeenCalledWith(0);
  });

  it("見込客担当者を新規登録すると、入力した内容で登録を呼ぶ", async () => {
    const f = makeF({ form: { ...makeF().form, partnerId: "P-1" } });
    renderModal(f);
    fireEvent.click(screen.getByRole("button", { name: "▶ 見込客担当者を新規登録して面談者に追加" }));
    fireEvent.change(screen.getByText("氏名 *").parentElement!.querySelector("input")!, {
      target: { value: "見込 太郎" },
    });
    fireEvent.change(screen.getByText("部署").parentElement!.querySelector("input")!, {
      target: { value: "企画部" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登録して面談者に追加" }));
    expect(f.createProspectContact).toHaveBeenCalledWith(
      expect.objectContaining({ name: "見込 太郎", departmentName: "企画部" }),
    );
  });
});

describe("DealFormModal: タスク", () => {
  it("タスクが無い時は、その旨を出す", () => {
    renderModal(makeF());
    expect(screen.getByText("タスクはありません")).toBeInTheDocument();
  });

  it("タスクの完了・名前・期限・担当者の変更を、その行の番号で通知する", async () => {
    const f = makeF({
      form: {
        ...makeF().form,
        tasks: [{ id: "T-1", title: "見積提出", isDone: false, dueDate: "2026-10-01", assigneeEmployeeNumber: null }],
      },
    });
    renderModal(f);
    fireEvent.click(screen.getByRole("checkbox", { name: "完了" }));
    expect(f.changeTask).toHaveBeenCalledWith(0, { isDone: true });
    fireEvent.change(screen.getByPlaceholderText("タスク名"), { target: { value: "見積の確認" } });
    expect(f.changeTask).toHaveBeenCalledWith(0, { title: "見積の確認" });
    fireEvent.change(screen.getByLabelText("期限"), { target: { value: "" } });
    expect(f.changeTask).toHaveBeenCalledWith(0, { dueDate: null });
    fireEvent.change(screen.getByLabelText("担当者"), { target: { value: "営業" } });
    fireEvent.click(await screen.findByRole("option", { name: "営業太郎(E-1)" }));
    expect(f.changeTask).toHaveBeenCalledWith(0, { assigneeEmployeeNumber: "E-1" });
  });

  it("タスクを追加し、タスクを削除できる", () => {
    const f = makeF({
      form: { ...makeF().form, tasks: [{ id: "T-1", title: "見積提出", isDone: false, dueDate: null, assigneeEmployeeNumber: null }] },
    });
    renderModal(f);
    fireEvent.click(screen.getByRole("button", { name: "➕ タスクを追加" }));
    expect(f.addTask).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    expect(f.removeTask).toHaveBeenCalledWith(0);
  });

  it("参照だけの権限では、タスクを追加・削除・変更できない", () => {
    const f = makeF({
      form: { ...makeF().form, tasks: [{ id: "T-1", title: "見積提出", isDone: false, dueDate: null, assigneeEmployeeNumber: null }] },
    });
    renderModal(f, false);
    expect(screen.queryByRole("button", { name: "➕ タスクを追加" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "削除" })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "完了" })).toBeDisabled();
  });
});

describe("DealFormModal: 紐づける見積", () => {
  const quote = { id: "QT-1", title: null, status: "APPROVED", quoteDate: "2026-09-02", totalAmount: 1000 };

  it("取引先を選ぶまでは、その旨を出す", () => {
    renderModal(makeF());
    expect(screen.getByText("取引先を選択すると、その取引先の見積を紐づけできます")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "見積を選ぶ" })).not.toBeInTheDocument();
  });

  it("取引先を選んでも紐づけた見積が無ければ、その旨を出す", () => {
    renderModal(makeF({ form: { ...makeF().form, partnerId: "P-1" } }));
    expect(screen.getByText("紐づけた見積はありません")).toBeInTheDocument();
  });

  it("紐づけた見積だけを並べ、件名が無ければ(件名なし)、状態の日本語名を出す", () => {
    const f = makeF({
      form: { ...makeF().form, partnerId: "P-1", quotes: [quote] },
    });
    renderModal(f);
    expect(screen.getByText("QT-1")).toBeInTheDocument();
    expect(screen.getByText("(件名なし)")).toBeInTheDocument();
    expect(screen.getByText(/2026-09-02 \/ ¥1,000 \/ 🟢 承認済み/)).toBeInTheDocument();
    expect(screen.queryByText("紐づけた見積はありません")).not.toBeInTheDocument();
  });

  it("「外す」を押すと、その見積を toggleQuote に渡す", () => {
    const f = makeF({ form: { ...makeF().form, partnerId: "P-1", quotes: [quote] } });
    renderModal(f);
    fireEvent.click(screen.getByRole("button", { name: "外す" }));
    expect(f.toggleQuote).toHaveBeenCalledWith(quote);
  });

  it("参照だけの権限では、外すも見積を選ぶも出さない", () => {
    renderModal(makeF({ form: { ...makeF().form, partnerId: "P-1", quotes: [quote] } }), false);
    expect(screen.queryByRole("button", { name: "外す" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "見積を選ぶ" })).not.toBeInTheDocument();
  });

  it("「見積を選ぶ」で選択画面を開き、選ぶと toggleQuote を呼ぶ(入力モーダルは閉じない)", async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.startsWith("/api/quotes?")) {
        return new Response(
          JSON.stringify({
            data: [{ id: "QT-9", title: "見積A", status: "DRAFT", quoteDate: "2026-09-05T00:00:00.000Z", totalAmount: 5000, partnerId: "P-1" }],
            pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchSpy);
    const f = makeF({ form: { ...makeF().form, partnerId: "P-1" } });
    render(
      <SwrTestWrapper>
        <DealFormModal f={f as never} canEdit canCreateGroup canAttach />
      </SwrTestWrapper>,
    );
    fireEvent.click(screen.getByRole("button", { name: "見積を選ぶ" }));
    expect(screen.getByRole("heading", { name: "紐づける見積を選ぶ(複数可)" })).toBeInTheDocument();
    const row = await screen.findByRole("button", { name: /QT-9/ });
    fireEvent.click(row);
    expect(f.toggleQuote).toHaveBeenCalledWith(
      expect.objectContaining({ id: "QT-9", status: "DRAFT", quoteDate: "2026-09-05", totalAmount: 5000 }),
    );
    // 入力モーダル(商談の入力)は残ったまま
    expect(screen.getByRole("heading", { name: /商談を登録/ })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});

describe("DealFormModal: 添付ファイル", () => {
  it("新規で更新権限があれば、ファイルを複数選べ、選んだ一覧を渡す(選んだ後は input を空にする)", () => {
    const f = makeF();
    const { container } = render(
      <DealFormModal f={f as never} canEdit canCreateGroup canAttach />,
    );
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toHaveAttribute("multiple");
    expect(screen.getByText("ファイルを追加(1件20MBまで。登録すると送信します)")).toBeInTheDocument();
    const a = new File(["a"], "a.pdf");
    fireEvent.change(input, { target: { files: [a] } });
    expect(f.addPendingFiles).toHaveBeenCalledWith([a]);
    expect(input.value).toBe("");
  });

  it("新規で更新権限が無ければ、ファイルの選択を出さず、権限が必要な旨だけを出す", () => {
    const { container } = render(
      <DealFormModal f={makeF() as never} canEdit canCreateGroup canAttach={false} />,
    );
    expect(screen.getByText("添付ファイルの追加には、商談の更新権限が必要です")).toBeInTheDocument();
    expect(container.querySelector('input[type="file"]')).toBeNull();
  });

  it("預かっているファイルを名前・大きさつきで出し、取り消すと removePendingFile を呼ぶ", () => {
    const file = new File(["x".repeat(2048)], "資料.pdf");
    const f = makeF({ pendingFiles: [{ key: "k1", file, error: null }] });
    renderModal(f);
    expect(screen.getByText("資料.pdf")).toBeInTheDocument();
    expect(screen.getByText("2 KB")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "取り消す" }));
    expect(f.removePendingFile).toHaveBeenCalledWith("k1");
  });

  it("送信中は進み具合を出し、ファイルの選択・取り消しを押せないようにする", () => {
    const file = new File(["x"], "a.pdf");
    renderModal(
      makeF({ saving: true, uploadProgress: { current: 2, total: 5 }, pendingFiles: [{ key: "k1", file, error: null }] }),
    );
    expect(screen.getByText("添付ファイルを送信中(2/5)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "取り消す" })).toBeDisabled();
    expect(document.querySelector('input[type="file"]')).toBeDisabled();
  });

  it("登録後に送れなかったファイルがあれば、その理由と「もう一度送る」「取り消す」を出し、再送を呼ぶ", () => {
    const file = new File(["x"], "議事録.pdf");
    const f = makeF({
      form: { ...makeF().form, id: "DL-5", partnerId: "P-1" },
      detail: { attachments: [] },
      pendingFiles: [{ key: "k1", file, error: "ファイルが大きすぎます" }],
    });
    renderModal(f);
    expect(screen.getByText("ファイルが大きすぎます")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "もう一度送る" }));
    expect(f.retryPendingFiles).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "取り消す" })).toBeInTheDocument();
  });

  it("新規の商談には、登録の前でも添付は選べる旨を出さない(選択欄を出す)", () => {
    renderModal(makeF());
    expect(screen.queryByText("商談を登録すると、添付ファイルを追加できます")).not.toBeInTheDocument();
  });

  it("既存の商談は添付の一覧を出し、ダウンロードのリンクを付ける", () => {
    const f = makeF({
      form: { ...makeF().form, id: "DL-5", partnerId: "P-1" },
      detail: { attachments: [{ id: "A-1", fileName: "議事録.pdf", fileType: "PDF", uploadedAt: "2026-09-03T10:00:00Z" }] },
    });
    renderModal(f);
    expect(screen.getByRole("link", { name: "議事録.pdf" })).toHaveAttribute(
      "href",
      "/api/sales-deals/DL-5/attachments/A-1",
    );
    expect(screen.getByText("2026-09-03")).toBeInTheDocument();
  });

  it("添付を削除し、ファイルを選ぶと追加を呼ぶ", () => {
    const f = makeF({
      form: { ...makeF().form, id: "DL-5", partnerId: "P-1" },
      detail: { attachments: [{ id: "A-1", fileName: "議事録.pdf", fileType: "PDF", uploadedAt: "2026-09-03T10:00:00Z" }] },
    });
    const { container } = render(
      <DealFormModal f={f as never} canEdit canCreateGroup canAttach />,
    );
    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    expect(f.removeAttachment).toHaveBeenCalledWith("A-1");

    const file = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(file, { target: { files: [new File(["x"], "a.pdf")] } });
    expect(f.uploadAttachment).toHaveBeenCalledTimes(1);
  });
});

// REQ-034: 商談グループの選択と、その場での作成
describe("DealFormModal: グループ(REQ-034)", () => {
  it("グループは先頭が「なし」で、既存のグループを選ぶと groupId を変える", () => {
    const f = makeF();
    renderModal(f);
    const select = screen.getByRole("option", { name: "なし" }).closest("select") as HTMLSelectElement;
    expect(select).toBeEnabled();
    fireEvent.change(select, { target: { value: "G-1" } });
    expect(f.change).toHaveBeenCalledWith("groupId", "G-1");
  });

  it("名前を入れて「作成して選択」を押すと createGroup を呼ぶ(作成権限が無い時は作成欄を出さない)", () => {
    const f = makeF();
    renderModal(f);
    const input = screen.getByPlaceholderText("商談グループ名を入力");
    const button = screen.getByRole("button", { name: "作成して選択" });
    expect(button).toBeDisabled();
    fireEvent.change(input, { target: { value: " 新しい案件 " } });
    fireEvent.click(button);
    expect(f.createGroup).toHaveBeenCalledWith(" 新しい案件 ");
  });

  it("作成の権限が無い時は、作成欄を出さない", () => {
    renderModal(makeF(), true, false);
    expect(screen.queryByRole("button", { name: "作成して選択" })).toBeNull();
    expect(screen.queryByPlaceholderText("商談グループ名を入力")).toBeNull();
  });

  it("閲覧だけの時はグループを変えられない", () => {
    renderModal(makeF(), false, false);
    const select = screen.getByRole("option", { name: "なし" }).closest("select");
    expect(select).toBeDisabled();
  });
});

// 入力モーダルの破棄の確認(warnOnDiscard)。選択画面は入力モーダルの外にあるので、検索欄の入力は「未保存の編集」にしない
describe("DealFormModal: 破棄の確認", () => {
  it("入力欄を変えた後に閉じると、破棄の確認を出す(対照)", () => {
    const confirmSpy = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmSpy);
    const f = makeF();
    renderModal(f);
    fireEvent.change(screen.getByRole("textbox", { name: /商談名/ }), { target: { value: "導入相談" } });
    fireEvent.click(screen.getAllByRole("button", { name: "ダイアログを閉じる" })[0]);
    expect(confirmSpy).toHaveBeenCalledWith("保存していない編集を破棄しますか？");
    expect(f.close).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("見積の選択画面で検索欄に入力しても、入力モーダルは未保存の編集ありにならない", async () => {
    const confirmSpy = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmSpy);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const f = makeF({ form: { ...makeF().form, partnerId: "P-1" } });
    render(
      <SwrTestWrapper>
        <DealFormModal f={f as never} canEdit canCreateGroup canAttach />
      </SwrTestWrapper>,
    );
    fireEvent.click(screen.getByRole("button", { name: "見積を選ぶ" }));
    fireEvent.change(screen.getByRole("textbox", { name: "番号または件名で検索" }), { target: { value: "QT" } });
    fireEvent.click(screen.getAllByRole("button", { name: "ダイアログを閉じる" })[0]);
    await waitFor(() => expect(f.close).toHaveBeenCalledTimes(1));
    expect(confirmSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  const quote = { id: "QT-1", title: "見積A", status: "DRAFT", quoteDate: "2026-09-01", totalAmount: 1000 };
  const clickClose = () => fireEvent.click(screen.getAllByRole("button", { name: "ダイアログを閉じる" })[0]);

  it.each([
    ["見積を紐づけた", { form: { ...makeF().form, id: "DL-5", partnerId: "P-1", quotes: [quote] }, detail: { attachments: [], quotes: [] } }],
    ["見積を外した", { form: { ...makeF().form, id: "DL-5", partnerId: "P-1", quotes: [] }, detail: { attachments: [], quotes: [quote] } }],
    ["送っていないファイルがある", { pendingFiles: [{ key: "K-1", file: new File(["a"], "a.txt"), error: "失敗" }] }],
  ])("入力欄を変えていなくても、%sなら破棄の確認を出す", async (_name, overrides) => {
    const confirmSpy = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmSpy);
    const f = makeF(overrides);
    renderModal(f);
    clickClose();
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledWith("保存していない編集を破棄しますか？"));
    expect(f.close).not.toHaveBeenCalled();
    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    await waitFor(() => expect(f.close).toHaveBeenCalledTimes(1));
    vi.unstubAllGlobals();
  });

  it("保存済みの見積のままなら確認を出さない", async () => {
    const confirmSpy = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmSpy);
    const f = makeF({ form: { ...makeF().form, id: "DL-5", partnerId: "P-1", quotes: [quote] }, detail: { attachments: [], quotes: [quote] } });
    renderModal(f);
    clickClose();
    await waitFor(() => expect(f.close).toHaveBeenCalledTimes(1));
    expect(confirmSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("入力欄と見積の両方を変えた時も、確認は1回だけ", async () => {
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmSpy);
    const f = makeF({ form: { ...makeF().form, partnerId: "P-1", quotes: [quote] } });
    renderModal(f);
    fireEvent.change(screen.getByRole("textbox", { name: /商談名/ }), { target: { value: "導入相談" } });
    clickClose();
    await waitFor(() => expect(f.close).toHaveBeenCalledTimes(1));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
