import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq, inArray } from "drizzle-orm";
import * as schema from "../../db/schema";
import {
  collectCsvOverwriteErrors,
  csvApprovalImportMessage,
  findApprovalHistoryBlockedTargetIds,
  findPendingApprovalTargetIds,
} from "./csv-approval-import";

const rows = [
  { rowNo: 2, key: "A-001" },
  { rowNo: 3, key: "A-002" },
  { rowNo: 4, key: "A-003" },
];

describe("collectCsvOverwriteErrors", () => {
  it("既存の行が無ければ誤りなし(新規として取り込む)", () => {
    expect(
      collectCsvOverwriteErrors({
        rows,
        existingStatusByKey: new Map(),
        overwritableStatuses: ["DRAFT"],
        label: "伝票",
      }),
    ).toEqual([]);
  });

  it("上書きできるステータスで、承認申請中でなければ誤りなし", () => {
    expect(
      collectCsvOverwriteErrors({
        rows,
        existingStatusByKey: new Map([["A-001", "DRAFT"]]),
        overwritableStatuses: ["DRAFT"],
        label: "伝票",
      }),
    ).toEqual([]);
  });

  it("上書きできないステータスは、行番号・ラベル・既定の表示名を含む誤りにする", () => {
    expect(
      collectCsvOverwriteErrors({
        rows,
        existingStatusByKey: new Map([["A-002", "APPROVED"]]),
        overwritableStatuses: ["DRAFT"],
        label: "伝票",
      }),
    ).toEqual(["3行目: 伝票「A-002」は承認済みのため、承認機能が有効な間は CSV で上書きできません"]);
  });

  it("承認申請中の行は、ステータスが上書き可能でも誤りにする", () => {
    expect(
      collectCsvOverwriteErrors({
        rows,
        existingStatusByKey: new Map([["A-001", "temporary"]]),
        overwritableStatuses: ["temporary"],
        pendingKeys: new Set(["A-001"]),
        label: "取引先",
      }),
    ).toEqual(["2行目: 取引先「A-001」は承認申請中のため、CSV で上書きできません"]);
  });

  it("ステータスの誤りを優先し、申請中の誤りは重ねて出さない", () => {
    expect(
      collectCsvOverwriteErrors({
        rows,
        existingStatusByKey: new Map([["A-003", "PENDING_APPROVAL"]]),
        overwritableStatuses: ["DRAFT"],
        pendingKeys: new Set(["A-003"]),
        label: "伝票",
      }),
    ).toEqual(["4行目: 伝票「A-003」は承認申請中のため、承認機能が有効な間は CSV で上書きできません"]);
  });

  it("行の順番どおりに全ての誤りを返す", () => {
    const errors = collectCsvOverwriteErrors({
      rows,
      existingStatusByKey: new Map([
        ["A-001", "active"],
        ["A-003", "temporary"],
      ]),
      overwritableStatuses: ["temporary"],
      pendingKeys: new Set(["A-003"]),
      label: "商品",
    });
    expect(errors).toEqual([
      "2行目: 商品「A-001」は有効のため、承認機能が有効な間は CSV で上書きできません",
      "4行目: 商品「A-003」は承認申請中のため、CSV で上書きできません",
    ]);
  });

  it("statusLabel を指定すると、その表示名を使う", () => {
    expect(
      collectCsvOverwriteErrors({
        rows,
        existingStatusByKey: new Map([["A-001", "X"]]),
        overwritableStatuses: [],
        label: "担当者",
        statusLabel: (s) => `特別(${s})`,
      }),
    ).toEqual(["2行目: 担当者「A-001」は特別(X)のため、承認機能が有効な間は CSV で上書きできません"]);
  });

  it("既定の表示名: 未知の値はそのまま、null は不明", () => {
    const errors = collectCsvOverwriteErrors({
      rows,
      existingStatusByKey: new Map([
        ["A-001", "WEIRD"],
        ["A-002", null],
      ]),
      overwritableStatuses: ["DRAFT"],
      label: "伝票",
    });
    expect(errors).toEqual([
      "2行目: 伝票「A-001」はWEIRDのため、承認機能が有効な間は CSV で上書きできません",
      "3行目: 伝票「A-002」は不明のため、承認機能が有効な間は CSV で上書きできません",
    ]);
  });
});

describe("collectCsvOverwriteErrors(承認の履歴)", () => {
  it("承認の履歴がある行は、ステータスが上書き可能でも誤りにする(行番号・ラベル・文言を含む)", () => {
    expect(
      collectCsvOverwriteErrors({
        rows,
        existingStatusByKey: new Map([["A-002", "temporary"]]),
        overwritableStatuses: ["temporary"],
        approvedHistoryKeys: new Set(["A-002"]),
        label: "取引先コード",
      }),
    ).toEqual([
      "3行目: 取引先コード「A-002」は承認されたこと(または変更・停止の申請)があるため、CSV で上書きできません",
    ]);
  });

  it("承認の履歴が無い仮登録の行は誤りなし(申請中でもなければ上書きできる)", () => {
    expect(
      collectCsvOverwriteErrors({
        rows,
        existingStatusByKey: new Map([["A-002", "temporary"]]),
        overwritableStatuses: ["temporary"],
        approvedHistoryKeys: new Set(["A-001"]),
        pendingKeys: new Set(),
        label: "取引先コード",
      }),
    ).toEqual([]);
  });

  it("申請中の誤りを優先し、承認の履歴の誤りは重ねて出さない", () => {
    expect(
      collectCsvOverwriteErrors({
        rows,
        existingStatusByKey: new Map([["A-001", "temporary"]]),
        overwritableStatuses: ["temporary"],
        pendingKeys: new Set(["A-001"]),
        approvedHistoryKeys: new Set(["A-001"]),
        label: "取引先",
      }),
    ).toEqual(["2行目: 取引先「A-001」は承認申請中のため、CSV で上書きできません"]);
  });

  it("ステータスの誤りを優先する", () => {
    expect(
      collectCsvOverwriteErrors({
        rows,
        existingStatusByKey: new Map([["A-001", "active"]]),
        overwritableStatuses: ["temporary"],
        approvedHistoryKeys: new Set(["A-001"]),
        label: "取引先",
      }),
    ).toEqual(["2行目: 取引先「A-001」は有効のため、承認機能が有効な間は CSV で上書きできません"]);
  });
});

describe("csvApprovalImportMessage", () => {
  it("下書き・仮登録・承認申請中の文言", () => {
    expect(csvApprovalImportMessage(3, "draft")).toBe(
      "承認機能が有効なため、3件を下書きで取り込みました。画面から承認を申請してください。",
    );
    expect(csvApprovalImportMessage(1, "temporary")).toBe(
      "承認機能が有効なため、1件を仮登録で取り込みました。画面から承認を申請してください。",
    );
    expect(csvApprovalImportMessage(2, "pending")).toBe(
      "承認機能が有効なため、2件を承認申請中で取り込みました。承認されると反映されます。",
    );
  });
});

describe("findPendingApprovalTargetIds", () => {
  const db = drizzle(env.DB, { schema });
  const TYPE = "csv-approval-import-test";

  beforeEach(async () => {
    // テスト用の対象種別だけを消す
    await db.delete(schema.masterApprovalRequests).where(eq(schema.masterApprovalRequests.targetType, TYPE));
  });

  it("空の入力は問い合わせずに空の集合を返す", async () => {
    expect(await findPendingApprovalTargetIds(db, TYPE, [])).toEqual(new Set());
  });

  it("申請中(PENDING)の対象IDだけを返す(対象種別が違うものは含めない)", async () => {
    const now = new Date();
    await db.insert(schema.masterApprovalRequests).values([
      { id: "t-req-1", targetType: TYPE, targetId: "T-1", requestType: "CREATE", status: "PENDING", applicantId: "E001", createdAt: now, updatedAt: now },
      { id: "t-req-2", targetType: TYPE, targetId: "T-2", requestType: "CREATE", status: "APPROVED", applicantId: "E001", createdAt: now, updatedAt: now },
      { id: "t-req-3", targetType: "other-type", targetId: "T-3", requestType: "CREATE", status: "PENDING", applicantId: "E001", createdAt: now, updatedAt: now },
    ]);
    const result = await findPendingApprovalTargetIds(db, TYPE, ["T-1", "T-2", "T-3", "T-4"]);
    expect(result).toEqual(new Set(["T-1"]));
    await db.delete(schema.masterApprovalRequests).where(
      inArray(schema.masterApprovalRequests.id, ["t-req-1", "t-req-2", "t-req-3"]),
    );
  });

  it("承認の履歴(承認済み・REGISTER以外の申請)がある対象IDだけを返す(REGISTER の申請中・取消・差戻しだけは含めない)", async () => {
    const now = new Date();
    const base = { targetType: TYPE, applicantId: "E001", createdAt: now, updatedAt: now };
    await db.insert(schema.masterApprovalRequests).values([
      { ...base, id: "h-req-1", targetId: "H-1", requestType: "REGISTER", status: "APPROVED" },
      { ...base, id: "h-req-2", targetId: "H-2", requestType: "UPDATE", status: "REMANDED" },
      { ...base, id: "h-req-3", targetId: "H-3", requestType: "REGISTER", status: "REMANDED" },
      { ...base, id: "h-req-4", targetId: "H-4", requestType: "REGISTER", status: "PENDING" },
      { ...base, id: "h-req-5", targetId: "H-5", requestType: "SUSPEND", status: "CANCELED" },
      { ...base, id: "h-req-6", targetId: "H-6", requestType: "DELETE", status: "PENDING" },
      { ...base, id: "h-req-7", targetId: "H-7", requestType: "REGISTER", status: "APPROVED", targetType: "other-type" },
    ]);
    const ids = ["H-1", "H-2", "H-3", "H-4", "H-5", "H-6", "H-7", "H-8"];
    const result = await findApprovalHistoryBlockedTargetIds(db, TYPE, ids);
    expect(result).toEqual(new Set(["H-1", "H-2", "H-5", "H-6"]));
    expect(await findApprovalHistoryBlockedTargetIds(db, TYPE, [])).toEqual(new Set());
    await db.delete(schema.masterApprovalRequests).where(
      inArray(schema.masterApprovalRequests.id, ["h-req-1", "h-req-2", "h-req-3", "h-req-4", "h-req-5", "h-req-6", "h-req-7"]),
    );
  });
});
