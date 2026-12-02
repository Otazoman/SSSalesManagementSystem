import { describe, it, expect } from "vitest";
import { BadRequestError } from "../http/http-error";
import { assertReconciliationCancellable } from "./reconciliation-cancel-guard";

function messageOf(fn: () => void): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(BadRequestError);
    return (err as Error).message;
  }
  throw new Error("エラーが投げられませんでした");
}

const base = {
  noun: "入金" as const,
  linkedDocumentLabel: "単体入金" as const,
  linkedDocumentId: null,
  approvalStatus: "APPROVED",
  viaLinkedDocument: false,
};

describe("assertReconciliationCancellable", () => {
  it("承認済みで単体の紐づけが無ければ、取り消せる", () => {
    expect(() => assertReconciliationCancellable(base)).not.toThrow();
  });

  it("単体入金の紐づけで作った消込は、紐づけの解除以外からは取り消せない", () => {
    expect(
      messageOf(() => assertReconciliationCancellable({ ...base, linkedDocumentId: "CR-1" })),
    ).toBe("この入金は単体入金[CR-1]の紐づけで作られています。単体入金の一覧で紐づけを解除してください");
  });

  it("紐づけの解除から呼ぶ時は、単体の紐づけで作った消込も取り消せる", () => {
    expect(() =>
      assertReconciliationCancellable({ ...base, linkedDocumentId: "CR-1", viaLinkedDocument: true }),
    ).not.toThrow();
  });

  it("支払消込の文言(単体支払)", () => {
    expect(
      messageOf(() =>
        assertReconciliationCancellable({
          ...base,
          noun: "支払消込",
          linkedDocumentLabel: "単体支払",
          linkedDocumentId: "CD-1",
        }),
      ),
    ).toBe("この支払消込は単体支払[CD-1]の紐づけで作られています。単体支払の一覧で紐づけを解除してください");
  });

  it("承認申請中は取り消せない", () => {
    expect(messageOf(() => assertReconciliationCancellable({ ...base, approvalStatus: "PENDING" }))).toBe(
      "承認申請中の入金は取り消せません。入金の申請を取り下げてください",
    );
    expect(
      messageOf(() => assertReconciliationCancellable({ ...base, noun: "支払消込", approvalStatus: "PENDING" })),
    ).toBe("承認申請中の支払消込は取り消せません。支払消込の申請を取り下げてください");
  });

  it("既に取消を申請中なら、もう一度は申請できない", () => {
    expect(messageOf(() => assertReconciliationCancellable({ ...base, approvalStatus: "PENDING_DELETION" }))).toBe(
      "この入金は既に取消を申請中です",
    );
  });

  it("紐づけの確認が、承認申請中の確認より先になる", () => {
    expect(
      messageOf(() =>
        assertReconciliationCancellable({ ...base, linkedDocumentId: "CR-1", approvalStatus: "PENDING" }),
      ),
    ).toBe("この入金は単体入金[CR-1]の紐づけで作られています。単体入金の一覧で紐づけを解除してください");
  });
});
