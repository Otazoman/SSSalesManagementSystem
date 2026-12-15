import { describe, it, expect } from "vitest";
import { BULK_SELECT_MAX, ZENGIN_BULK_MAX } from "shared/validation/bulk-select";
import { bulkConfirmMessage, bulkSelectLimitError, zenginLimitError } from "./bulk-select-guard";

describe("bulk-select-guard", () => {
  it("確認文は件数を桁区切りで入れる", () => {
    expect(bulkConfirmMessage(1200)).toBe("1,200件を処理します。よろしいですか？");
  });

  it("一括操作の上限(BULK_SELECT_MAX)ちょうどは通し、超えると案内を返す", () => {
    expect(bulkSelectLimitError(BULK_SELECT_MAX)).toBeNull();
    expect(bulkSelectLimitError(BULK_SELECT_MAX + 1)).toBe(
      "一度に処理できるのは 1,000 件までです。選択を減らしてください",
    );
  });

  it("全銀の上限(ZENGIN_BULK_MAX)ちょうどは通し、超えると案内を返す", () => {
    expect(zenginLimitError(ZENGIN_BULK_MAX)).toBeNull();
    expect(zenginLimitError(ZENGIN_BULK_MAX + 1)).toBe(
      "全銀振込データは一度に 100 件までです。選択を減らしてください",
    );
  });
});
