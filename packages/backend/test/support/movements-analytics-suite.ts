import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import * as v from "valibot";
import { movementAnalyticsResponseSchema, MOVEMENT_GROUP_BY_VALUES, MOVEMENT_TYPE_VALUES } from "shared/analytics/movements";
import { asUserWithScreenPermissions } from "./screen-permission";
import { createDb, type AppDb } from "../../src/platform/db/create-db";

// 入荷・出荷の分析の API の検査(入荷と出荷で同じ期待値。固定データは各画面の *.test-fixtures.ts で同じ数量になるように作る)。
// 権限・条件の 400・確定の絞り込み・日本時間の境界・集計の単位・条件・前年との比較・応答の形を確かめる。
// 期間 2026-04-01〜2026-06-30 の確定の数量は 37(伝票 8 件)。取引先との入出荷 31(6 件)、倉庫の間の移動 4(1 件)、取引先なし 2(1 件)。
// 担当者は、伝票の受注・発注が無ければ伝票の指示(入荷指示・出荷指示)の受注・発注から取る(伝票の受注・発注を優先)。

const PERIOD = "from=2026-04-01&to=2026-06-30";

interface MovementsApiSuiteOptions {
  /** 画面の名前(describe の見出し) */
  title: string;
  /** 集計の API のルーター(ルートは "/") */
  router: Parameters<typeof asUserWithScreenPermissions>[0];
  /** 画面の権限 ID(例: analytics_receipts) */
  screen: string;
  /** 固定データを入れる */
  seed: (db: AppDb) => Promise<void>;
}

export function movementsApiSuite({ title, router: routerBase, screen, seed }: MovementsApiSuiteOptions): void {
  const router = asUserWithScreenPermissions(routerBase, [screen]);
  const noPermissionRouter = asUserWithScreenPermissions(routerBase, []);
  const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };
  const db = createDb(env.DB);

  async function get(path: string, target = router, testEnv: unknown = env) {
    const ctx = createExecutionContext();
    const res = await target.request(path, { method: "GET" }, testEnv as never, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  }

  async function body(path: string): Promise<any> {
    const res = await get(path);
    expect(res.status).toBe(200);
    return res.json();
  }

  beforeEach(async () => {
    await seed(db);
  });

  describe(`${title}: 権限と条件の検査`, () => {
    it(`${screen} の read が無いユーザーは 403`, async () => {
      expect((await get(`/?${PERIOD}`, noPermissionRouter)).status).toBe(403);
    });

    it("from・to が無い・日付の形式が不正・実在しない日付は 400", async () => {
      expect((await get("/")).status).toBe(400);
      expect((await get("/?from=2026/04/01&to=2026-06-30")).status).toBe(400);
      expect((await get("/?from=2026-02-30&to=2026-06-30")).status).toBe(400);
    });

    it("開始日が終了日より後、groupBy・movementType・compare が不正なら 400", async () => {
      expect((await get("/?from=2026-07-01&to=2026-06-30")).status).toBe(400);
      expect((await get(`/?${PERIOD}&groupBy=city`)).status).toBe(400);
      expect((await get(`/?${PERIOD}&groupBy=salesPerson`)).status).toBe(400);
      expect((await get(`/?${PERIOD}&movementType=other`)).status).toBe(400);
      expect((await get(`/?${PERIOD}&compare=yes`)).status).toBe(400);
    });
  });

  describe(`${title}: 確定の絞り込み・期間・既定値`, () => {
    it("確定(APPROVED)の伝票だけを数える(未承認・差戻し・取消は入らない)。既定は groupBy=month・movementType=all", async () => {
      const res = await body(`/?${PERIOD}`);
      expect(res.groupBy).toBe("month");
      expect(res.compare).toBe(false);
      expect(res.previousFrom).toBeNull();
      expect(res.totals).toEqual({ quantity: 37, count: 8, previousQuantity: null, changeRate: null });
    });

    it("期間は日本時間の日付で判定する(開始日の 0 時は含み、前日の 23 時台は含まない)", async () => {
      const day = await body("/?from=2026-04-01&to=2026-04-01");
      expect(day.totals).toMatchObject({ quantity: 1, count: 1 });
      const before = await body("/?from=2026-03-31&to=2026-03-31");
      expect(before.totals).toMatchObject({ quantity: 100, count: 1 });
    });

    it("終了日の 23 時台(6/30 23:59:59)は含み、翌日(7/1 0 時)は含まない", async () => {
      const lastDay = await body("/?from=2026-06-30&to=2026-06-30");
      expect(lastDay.totals).toMatchObject({ quantity: 5, count: 1 });
      const nextDay = await body("/?from=2026-07-01&to=2026-07-01");
      expect(nextDay.totals).toMatchObject({ quantity: 100, count: 1 });
    });
  });

  describe(`${title}: 集計の単位`, () => {
    it("月別: 日付(日本時間)の年月でまとめ、時系列に並べる", async () => {
      const res = await body(`/?${PERIOD}&groupBy=month`);
      expect(res.rows.map((r: any) => r.key)).toEqual(["2026-04", "2026-05", "2026-06"]);
      expect(res.rows.map((r: any) => r.quantity)).toEqual([1, 31, 5]);
      expect(res.rows.map((r: any) => r.count)).toEqual([1, 6, 1]);
    });

    it("取引先別: 取引先の名前を付け、取引先の無い移動は(取引先なし)", async () => {
      const res = await body(`/?${PERIOD}&groupBy=partner`);
      const p1 = res.rows.find((r: any) => r.key === "P-1");
      expect(p1).toMatchObject({ name: "得意先A", quantity: 28, count: 5 });
      expect(res.rows.find((r: any) => r.key === "P-2")).toMatchObject({ name: "得意先B", quantity: 3, count: 1 });
      expect(res.rows.find((r: any) => r.key === null)).toMatchObject({ name: "(取引先なし)", quantity: 6, count: 2 });
      expect(res.totals.quantity).toBe(37);
    });

    it("品目別: 品目の名前を付け、数量・伝票の数を品目ごとに数える", async () => {
      const res = await body(`/?${PERIOD}&groupBy=item`);
      expect(res.rows.find((r: any) => r.key === "ITEM-A")).toMatchObject({ name: "品目A", quantity: 31, count: 7 });
      expect(res.rows.find((r: any) => r.key === "ITEM-B")).toMatchObject({ name: "品目B", quantity: 6, count: 2 });
    });

    it("品目の分類: 分類が1つも無ければ、全部が未分類の1行。合計は全体と同じ", async () => {
      const res = await body(`/?${PERIOD}&groupBy=itemCategory`);
      expect(res.rows).toHaveLength(1);
      expect(res.rows[0]).toMatchObject({ key: null, name: "未分類", quantity: 37, count: 8 });
      expect(res.totals).toMatchObject({ quantity: 37, count: 8 });
    });

    it("倉庫別: 明細の倉庫ごとに、倉庫の名前を付けて集計する", async () => {
      const res = await body(`/?${PERIOD}&groupBy=warehouse`);
      expect(res.rows.find((r: any) => r.key === "WH-A")).toMatchObject({ name: "本社倉庫", quantity: 34, count: 7 });
      expect(res.rows.find((r: any) => r.key === "WH-B")).toMatchObject({ name: "第2倉庫", quantity: 3, count: 1 });
      expect(res.totals.quantity).toBe(37);
    });

    it("区分別: 移動の相手の倉庫が無ければ取引先との入出荷、あれば倉庫の間の移動", async () => {
      const res = await body(`/?${PERIOD}&groupBy=movementType`);
      expect(res.rows.find((r: any) => r.key === "partner")).toMatchObject({ name: "取引先との入出荷", quantity: 31, count: 6 });
      expect(res.rows.find((r: any) => r.key === "transfer")).toMatchObject({ name: "倉庫の間の移動", quantity: 4, count: 1 });
      expect(res.rows.find((r: any) => r.key === "noPartner")).toMatchObject({ name: "取引先なし", quantity: 2, count: 1 });
    });

    it("受注・発注の担当者別: 紐づく受注・発注の担当者で分ける。紐づく伝票が無ければ(担当者なし)", async () => {
      const res = await body(`/?${PERIOD}&groupBy=orderPerson`);
      expect(res.rows.find((r: any) => r.key === "EMP001")).toMatchObject({ name: "田中", quantity: 16, count: 2 });
      expect(res.rows.find((r: any) => r.key === "EMP002")).toMatchObject({ name: "佐藤", quantity: 11, count: 2 });
      expect(res.rows.find((r: any) => r.key === null)).toMatchObject({ name: "担当者なし", quantity: 10, count: 4 });
    });

    it("受注・発注の担当者の部門別: 担当者の所属部門で分ける。部門の無い・担当者の無い伝票は(未設定)", async () => {
      const res = await body(`/?${PERIOD}&groupBy=orderPersonDepartment`);
      expect(res.rows.find((r: any) => r.key === "DEP1")).toMatchObject({ name: "営業1部", quantity: 16, count: 2 });
      expect(res.rows.find((r: any) => r.key === null)).toMatchObject({ name: "(未設定)", quantity: 21, count: 6 });
    });

    it("登録した人別: 伝票の登録者(created_by)で分ける", async () => {
      const res = await body(`/?${PERIOD}&groupBy=registeredBy`);
      expect(res.rows.find((r: any) => r.key === "EMP001")).toMatchObject({ name: "田中", quantity: 25, count: 7 });
      expect(res.rows.find((r: any) => r.key === "EMP002")).toMatchObject({ name: "佐藤", quantity: 12, count: 1 });
    });

    it("登録した人の部門別: 登録者の所属部門で分ける。部門の無い人は(未設定)", async () => {
      const res = await body(`/?${PERIOD}&groupBy=registeredByDepartment`);
      expect(res.rows.find((r: any) => r.key === "DEP1")).toMatchObject({ name: "営業1部", quantity: 25, count: 7 });
      expect(res.rows.find((r: any) => r.key === null)).toMatchObject({ name: "(未設定)", quantity: 12, count: 1 });
    });
  });

  describe(`${title}: 区分・取引先・品目・倉庫の条件`, () => {
    it("区分(movementType)で取引先との入出荷・倉庫の間の移動だけに絞れる", async () => {
      const partner = await body(`/?${PERIOD}&movementType=partner`);
      expect(partner.totals).toMatchObject({ quantity: 31, count: 6 });
      const transfer = await body(`/?${PERIOD}&movementType=transfer&groupBy=partner`);
      expect(transfer.totals).toMatchObject({ quantity: 4, count: 1 });
      expect(transfer.rows.map((r: any) => r.key)).toEqual([null]);
    });

    it("区分(movementType)で取引先なし(noPartner)だけに絞れる。取引先なしの移動は取引先の行の(取引先なし)に入る", async () => {
      const noPartner = await body(`/?${PERIOD}&movementType=noPartner`);
      expect(noPartner.totals).toMatchObject({ quantity: 2, count: 1 });
      const byPartner = await body(`/?${PERIOD}&movementType=noPartner&groupBy=partner`);
      expect(byPartner.rows).toHaveLength(1);
      expect(byPartner.rows[0]).toMatchObject({ key: null, name: "(取引先なし)", quantity: 2, count: 1 });
    });

    it("伝票の受注・発注が無ければ伝票の指示の受注・発注の担当者で数える(伝票の受注・発注があればそちらを優先)", async () => {
      const res = await body(`/?${PERIOD}&groupBy=orderPerson&movementType=partner`);
      // 指示の担当者の伝票(入荷は RX1、出荷は SX1)の 6 は EMP002、伝票の担当者の伝票(RX2・SX2)の 4 は EMP001
      expect(res.rows.find((r: any) => r.key === "EMP002")).toMatchObject({ name: "佐藤", quantity: 11, count: 2 });
      expect(res.rows.find((r: any) => r.key === "EMP001")).toMatchObject({ name: "田中", quantity: 16, count: 2 });
    });

    it("取引先(partnerId)で絞れる。移動は取引先が無いので、取引先を指定すると入らない", async () => {
      const res = await body(`/?${PERIOD}&groupBy=month&partnerId=P-1`);
      expect(res.totals).toMatchObject({ quantity: 28, count: 5 });
      const transferOnly = await body(`/?${PERIOD}&partnerId=P-2&movementType=transfer`);
      expect(transferOnly.totals).toMatchObject({ quantity: 0, count: 0 });
    });

    it("品目(itemId)で絞れる", async () => {
      const res = await body(`/?${PERIOD}&groupBy=partner&itemId=ITEM-B`);
      expect(res.totals).toMatchObject({ quantity: 6, count: 2 });
    });

    it("倉庫(warehouseId)で絞れる。明細の倉庫で判定する", async () => {
      const res = await body(`/?${PERIOD}&warehouseId=WH-B`);
      expect(res.totals).toMatchObject({ quantity: 3, count: 1 });
    });
  });

  describe(`${title}: 前年との比較`, () => {
    it("compare=true では前年の同じ期間の数量と増減率を付ける(取引先別)", async () => {
      const res = await body(`/?${PERIOD}&groupBy=partner&compare=true`);
      expect(res.compare).toBe(true);
      expect(res.previousFrom).toBe("2025-04-01");
      expect(res.previousTo).toBe("2025-06-30");
      const p1 = res.rows.find((r: any) => r.key === "P-1");
      expect(p1.previousQuantity).toBe(7);
      expect(p1.changeRate).toBeCloseTo((28 - 7) / 7, 6);
      const p2 = res.rows.find((r: any) => r.key === "P-2");
      expect(p2.previousQuantity).toBe(0);
      expect(p2.changeRate).toBeNull();
      expect(res.totals.previousQuantity).toBe(7);
      expect(res.totals.changeRate).toBeCloseTo((37 - 7) / 7, 6);
    });

    it("月別の比較では、前年の同じ月を今年の行に付ける(前年の行が無い月は前年を 0 として付ける)", async () => {
      const res = await body(`/?${PERIOD}&groupBy=month&compare=true`);
      const may = res.rows.find((r: any) => r.key === "2026-05");
      expect(may.previousQuantity).toBe(7);
      const april = res.rows.find((r: any) => r.key === "2026-04");
      expect(april.previousQuantity).toBe(0);
      expect(april.changeRate).toBeNull();
    });
  });

  describe(`${title}: 応答の形(検査フラグ on)`, () => {
    it.each(MOVEMENT_GROUP_BY_VALUES.map((groupBy) => `groupBy=${groupBy}`))(
      "%s の応答は movementAnalyticsResponseSchema に合う(比較あり)",
      async (query) => {
        const res = await get(`/?${PERIOD}&${query}&compare=true&movementType=all`, router, validatingEnv);
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(v.safeParse(movementAnalyticsResponseSchema, json).success).toBe(true);
      },
    );

    it.each(MOVEMENT_TYPE_VALUES.map((movementType) => `movementType=${movementType}`))(
      "区分 %s の応答は movementAnalyticsResponseSchema に合う",
      async (query) => {
        const res = await get(`/?${PERIOD}&groupBy=movementType&compare=true&${query}`, router, validatingEnv);
        expect(res.status).toBe(200);
        expect(v.safeParse(movementAnalyticsResponseSchema, await res.json()).success).toBe(true);
      },
    );

    it("条件を付けた応答も shared の定義に合う", async () => {
      const res = await get(`/?${PERIOD}&groupBy=warehouse&partnerId=P-1&movementType=partner`, router, validatingEnv);
      expect(res.status).toBe(200);
      expect(v.safeParse(movementAnalyticsResponseSchema, await res.json()).success).toBe(true);
    });
  });
}
