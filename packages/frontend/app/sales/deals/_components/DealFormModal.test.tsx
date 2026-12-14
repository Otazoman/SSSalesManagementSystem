import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DealFormModal } from "./DealFormModal";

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
      quoteIds: [],
    },
    candidates: { prospectContacts: [], partnerContacts: [] },
    quoteCandidates: [],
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
    ...overrides,
  };
  return f;
}

const employees = [{ employeeNumber: "E-1", name: "営業太郎" }];
const partners = [{ id: "P-1", name: "見込み客A", type: "PROSPECT" }];

function renderModal(f: ReturnType<typeof makeF>, canEdit = true, canCreateGroup = true) {
  render(
    <DealFormModal
      f={f as never}
      partners={partners}
      employees={employees}
      canEdit={canEdit}
      canCreateGroup={canCreateGroup}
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
    expect(screen.getByRole("option", { name: "[P-1] 見込み客A(見込み客)" }).closest("select")).toBeEnabled();
  });

  it("既存の商談は番号を出し、取引先は変えられない", () => {
    renderModal(makeF({ form: { ...makeF().form, id: "DL-5", partnerId: "P-1" } }));
    expect(screen.getByText("🤝 商談 DL-5")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "[P-1] 見込み客A(見込み客)" }).closest("select")).toBeDisabled();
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

  it("取引先担当者と自社同席者を追加すると、それぞれの種別で追加する", () => {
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
    fireEvent.change(screen.getByText("自社同席者").parentElement!.querySelector("select")!, {
      target: { value: "E-1" },
    });
    expect(f.addAttendee).toHaveBeenLastCalledWith({ kind: "EMPLOYEE", refId: "E-1", name: "営業太郎", note: null });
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

  it("タスクの完了・名前・期限・担当者の変更を、その行の番号で通知する", () => {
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
    fireEvent.change(screen.getByLabelText("担当者"), { target: { value: "E-1" } });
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
  it("取引先を選ぶまでは、その旨を出す", () => {
    renderModal(makeF());
    expect(screen.getByText("取引先を選択すると、その取引先の見積を紐づけできます")).toBeInTheDocument();
  });

  it("その取引先の見積が無い時は、その旨を出す", () => {
    renderModal(makeF({ form: { ...makeF().form, partnerId: "P-1" } }));
    expect(screen.getByText(/この取引先の見積はまだありません/)).toBeInTheDocument();
  });

  it("見積を選ぶと、その見積の紐づけを切り替える", () => {
    const f = makeF({
      form: { ...makeF().form, partnerId: "P-1", quoteIds: ["QT-1"] },
      quoteCandidates: [{ id: "QT-1", title: null, status: "APPROVED", quoteDate: "2026-09-02", totalAmount: 1000 }],
    });
    renderModal(f);
    expect(screen.getByText("(件名なし)")).toBeInTheDocument();
    const checkbox = screen.getByRole("checkbox", { name: /QT-1/ });
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    expect(f.toggleQuote).toHaveBeenCalledWith("QT-1");
  });
});

describe("DealFormModal: 添付ファイル", () => {
  it("新規の商談には、登録してから添付できる旨を出す", () => {
    renderModal(makeF());
    expect(screen.getByText("商談を登録すると、添付ファイルを追加できます")).toBeInTheDocument();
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
      <DealFormModal f={f as never} partners={partners} employees={employees} canEdit canCreateGroup />,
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
    const input = screen.getByPlaceholderText("グループ名を入力");
    const button = screen.getByRole("button", { name: "作成して選択" });
    expect(button).toBeDisabled();
    fireEvent.change(input, { target: { value: " 新しい案件 " } });
    fireEvent.click(button);
    expect(f.createGroup).toHaveBeenCalledWith(" 新しい案件 ");
  });

  it("作成の権限が無い時は、作成欄を出さない", () => {
    renderModal(makeF(), true, false);
    expect(screen.queryByRole("button", { name: "作成して選択" })).toBeNull();
    expect(screen.queryByPlaceholderText("グループ名を入力")).toBeNull();
  });

  it("閲覧だけの時はグループを変えられない", () => {
    renderModal(makeF(), false, false);
    const select = screen.getByRole("option", { name: "なし" }).closest("select");
    expect(select).toBeDisabled();
  });
});
