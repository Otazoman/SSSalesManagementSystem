import { describe, it, expect } from "vitest";
import { bulkActionMessage, runBulkActionOneByOne } from "./bulk-action-one-by-one";

describe("TSK-016: 一括承認・一括差戻しを1件ずつ送る", () => {
  it("1件ずつ順に送る", async () => {
    const sent: string[][] = [];
    await runBulkActionOneByOne("bulk-remand", ["L1", "L2"], async (ids) => {
      sent.push(ids);
      return { success: true };
    });
    expect(sent).toEqual([["L1"], ["L2"]]);
  });

  it("一括承認の件数のメッセージは、サーバーと同じ文言(次の段の承認待ちはロールごとに合計)", () => {
    expect(
      bulkActionMessage("bulk-approve", [
        { success: true, nextStepRoles: [{ roleId: "manager", roleName: "部長", count: 1 }] },
        { success: true, nextStepRoles: [{ roleId: "manager", roleName: "部長", count: 1 }] },
        { success: true, nextStepRoles: [] },
        { success: false, nextStepRoles: [] },
      ]),
    ).toBe("3 件を承認しました(うち2件は次の段「部長」の承認待ちになりました)。(失敗: 1件)");
    expect(bulkActionMessage("bulk-approve", [{ success: true }])).toBe("1 件を承認しました。");
  });

  it("一括差戻しの件数のメッセージは、サーバーと同じ文言", () => {
    expect(bulkActionMessage("bulk-remand", [{ success: true }, { success: false }])).toBe("1 件を差戻しました。(失敗: 1件)");
  });

  it("送信が失敗したら止め、それまでの結果を付ける(1件目なら理由だけ)", async () => {
    await expect(
      runBulkActionOneByOne("bulk-remand", ["L1", "L2", "L3"], async (ids) => {
        if (ids[0] === "L2") throw new Error("権限がありません");
        return { success: true };
      }),
    ).rejects.toThrow("権限がありません(3件のうち2件目で止まりました。それまでの結果: 1 件を差戻しました。)");
    await expect(
      runBulkActionOneByOne("bulk-remand", ["L1"], async () => {
        throw new Error("権限がありません");
      }),
    ).rejects.toThrow(/^権限がありません$/);
  });
});
