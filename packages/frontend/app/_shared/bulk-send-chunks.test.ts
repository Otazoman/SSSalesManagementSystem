import { describe, it, expect } from "vitest";
import { sendIdsInChunks, BULK_SEND_CHUNK_SIZE, type BulkSendResult } from "./bulk-send-chunks";
import { ApiFetchError } from "./hooks/use-api-fetch";

const ok = (ids: string[]) => ({ message: "1回分", results: ids.map((id) => ({ id, status: "PENDING" })) });

describe("TSK-016: sendIdsInChunks", () => {
  it(`${BULK_SEND_CHUNK_SIZE}件以下なら1回で送り、応答をそのまま返す`, async () => {
    const sent: string[][] = [];
    const result = await sendIdsInChunks(["A", "B"], async (ids) => {
      sent.push(ids);
      return ok(ids);
    });
    expect(sent).toEqual([["A", "B"]]);
    expect(result.message).toBe("1回分");
  });

  it("数件ずつに分けて順に送り、結果と件数のメッセージを1回分の形にまとめる", async () => {
    const sent: string[][] = [];
    const result = await sendIdsInChunks<BulkSendResult>(["A", "B", "C", "D", "E"], async (ids) => {
      sent.push(ids);
      return { results: ids.map((id) => ({ id, status: id === "E" ? "FAILED" : "PENDING", error: id === "E" ? "宛先なし" : undefined })) };
    }, undefined, 2);
    expect(sent).toEqual([["A", "B"], ["C", "D"], ["E"]]);
    expect(result.results?.map((r) => r.id)).toEqual(["A", "B", "C", "D", "E"]);
    expect(result.message).toBe("メールの一括送信を予約しました。(予約: 4件 / 失敗: 1件)");
  });

  it("対象が無い(404)まとまりは飛ばす。全て 404 なら 404 のエラーにする", async () => {
    const result = await sendIdsInChunks(["A", "B", "C"], async (ids) => {
      if (ids.includes("A")) throw new ApiFetchError("承認済みの伝票がありません", 404);
      return ok(ids);
    }, undefined, 2);
    expect(result.results?.map((r) => r.id)).toEqual(["C"]);

    await expect(
      sendIdsInChunks(["A", "B", "C"], async () => {
        throw new ApiFetchError("承認済みの伝票がありません", 404);
      }, undefined, 2),
    ).rejects.toThrow("承認済みの伝票がありません");
  });

  it("それ以外のエラーはそこで止め、それより前に予約した件数を付ける", async () => {
    const sent: string[][] = [];
    await expect(
      sendIdsInChunks(["A", "B", "C", "D", "E"], async (ids) => {
        sent.push(ids);
        if (ids.includes("C")) throw new ApiFetchError("サーバーエラー", 500);
        return ok(ids);
      }, undefined, 2),
    ).rejects.toThrow("サーバーエラー(それより前の2件は送信を予約済みです)");
    expect(sent).toEqual([["A", "B"], ["C", "D"]]);
  });

  it("件数のメッセージを作る関数を渡せる(指示書の案内メール)", async () => {
    const result = await sendIdsInChunks(["A", "B", "C"], async (ids) => ok(ids), (results) => `${results.length} 件の入荷指示書`, 2);
    expect(result.message).toBe("3 件の入荷指示書");
  });
});
