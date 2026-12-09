import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import * as schema from "../../db/schema";
import { respondError } from "./error-handler";
import { findDuplicatePrimaryKey, isForeignKeyConstraintError } from "./http-error";

// BUG-133: 番号(ID)の同時採番で主キー(id)が重なった時の判定と、409 の応答を確かめる

const db = drizzle(env.DB, { schema });

// D1 の実際のエラー文(テスト用のローカルD1で確認済み。下の「実際のD1」のテストで毎回確かめる)
const REAL_PK_MESSAGE =
  "D1_ERROR: UNIQUE constraint failed: users.id: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_PRIMARYKEY)";

describe("findDuplicatePrimaryKey(判定の単体)", () => {
  it("主キーの1列の UNIQUE 制約違反は、テーブル名と列名を返す", () => {
    expect(findDuplicatePrimaryKey(new Error(REAL_PK_MESSAGE))).toEqual({ table: "users", column: "id" });
    expect(
      findDuplicatePrimaryKey(
        new Error("UNIQUE constraint failed: quotes.id: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_PRIMARYKEY)"),
      ),
    ).toEqual({ table: "quotes", column: "id" });
  });

  it("Drizzle の .cause に包まれた主キーの違反も検出する", () => {
    const wrapped = new Error("Failed query: insert into \"users\" ... params: dup-id,P1", {
      cause: new Error(REAL_PK_MESSAGE),
    });
    expect(findDuplicatePrimaryKey(wrapped)).toEqual({ table: "users", column: "id" });
  });

  it("Error でない値(文字列)でも判定する", () => {
    expect(findDuplicatePrimaryKey(REAL_PK_MESSAGE)).toEqual({ table: "users", column: "id" });
  });

  it("email など id 以外の UNIQUE 制約違反は対象外(null)", () => {
    expect(
      findDuplicatePrimaryKey(new Error("D1_ERROR: UNIQUE constraint failed: users.email: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_UNIQUE)")),
    ).toBeNull();
    expect(
      findDuplicatePrimaryKey(new Error("UNIQUE constraint failed: users.employee_number: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_UNIQUE)")),
    ).toBeNull();
  });

  it("複合の一意キー(item_structures の親・子・改訂)は対象外(null)", () => {
    expect(
      findDuplicatePrimaryKey(
        new Error("UNIQUE constraint failed: item_structures.parent_item_id, item_structures.child_item_id, item_structures.revision: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_UNIQUE)"),
      ),
    ).toBeNull();
  });

  it("複合の主キーで先頭が id の場合も、id の1列だけの違反ではないため対象外(null)", () => {
    expect(
      findDuplicatePrimaryKey(new Error("UNIQUE constraint failed: t.id, t.rev: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_PRIMARYKEY)")),
    ).toBeNull();
  });

  it("複合の主キー(列が複数)は、主キーでも1列の違反ではないため対象外(null)", () => {
    expect(
      findDuplicatePrimaryKey(new Error("UNIQUE constraint failed: t.a, t.b: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_PRIMARYKEY)")),
    ).toBeNull();
  });

  it("主キーが id 以外の列(products.item_id など)も、列名を返す", () => {
    expect(
      findDuplicatePrimaryKey(new Error("UNIQUE constraint failed: products.item_id: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_PRIMARYKEY)")),
    ).toEqual({ table: "products", column: "item_id" });
  });

  it("列名が id で始まるだけ(items.id_x)は対象外(null)", () => {
    expect(
      findDuplicatePrimaryKey(new Error("UNIQUE constraint failed: items.id_x: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_UNIQUE)")),
    ).toBeNull();
  });

  it("id 列の通常の UNIQUE 索引(主キーではない)は対象外(null)", () => {
    expect(
      findDuplicatePrimaryKey(new Error("UNIQUE constraint failed: t.id: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_UNIQUE)")),
    ).toBeNull();
  });

  it("FOREIGN KEY 制約違反は対象外(null)。isForeignKeyConstraintError の判定は変わらない", () => {
    const fk = new Error("SQLITE_CONSTRAINT: FOREIGN KEY constraint failed");
    expect(findDuplicatePrimaryKey(fk)).toBeNull();
    expect(isForeignKeyConstraintError(fk)).toBe(true);
  });

  it("無関係なエラーは null", () => {
    expect(findDuplicatePrimaryKey(new Error("network timeout"))).toBeNull();
    expect(findDuplicatePrimaryKey(null)).toBeNull();
  });
});

describe("isForeignKeyConstraintError(BUG-133 の追補: 主キーの重複は外部キー違反ではない)", () => {
  it("主キーの1列の重複は false(呼び出し側の外部キー違反の文言に入れず、respondError の 409 へ流す)", () => {
    expect(isForeignKeyConstraintError(new Error(REAL_PK_MESSAGE))).toBe(false);
    expect(isForeignKeyConstraintError(new Error("UNIQUE constraint failed: units.code: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_PRIMARYKEY)"))).toBe(false);
  });

  it("Drizzle の .cause に包まれた主キーの重複も false", () => {
    const wrapped = new Error("Failed query: insert into \"users\" ... params: dup-id,P1", {
      cause: new Error(REAL_PK_MESSAGE),
    });
    expect(isForeignKeyConstraintError(wrapped)).toBe(false);
  });

  it("email など通常の UNIQUE 違反は従来どおり(constraint を含むので true)", () => {
    expect(
      isForeignKeyConstraintError(new Error("D1_ERROR: UNIQUE constraint failed: users.email: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_UNIQUE)")),
    ).toBe(true);
  });
});

describe("実際のD1で、主キーの重複を起こす", () => {
  beforeEach(async () => {
    await db.delete(schema.users);
    await db.delete(schema.units);
  });

  it("同じ id の登録は UNIQUE 制約違反になり、判定でテーブル名 users を得られる", async () => {
    const now = new Date("2026-12-09T00:00:00Z");
    await db.insert(schema.users).values({ id: "dup-id", employeeNumber: "D1", email: "d1@example.com", name: "一人目", createdAt: now, updatedAt: now });

    let actual: unknown;
    try {
      await db.insert(schema.users).values({ id: "dup-id", employeeNumber: "D2", email: "d2@example.com", name: "二人目", createdAt: now, updatedAt: now });
    } catch (e) {
      actual = e;
    }
    expect(actual).toBeInstanceOf(Error);
    // 実際のエラー文(cause の中)に、主キーの違反の文言が含まれていること
    const causeText = String((actual as Error).cause);
    expect(causeText).toContain("UNIQUE constraint failed: users.id");
    expect(causeText).toContain("SQLITE_CONSTRAINT_PRIMARYKEY");
    expect(findDuplicatePrimaryKey(actual)).toEqual({ table: "users", column: "id" });
  });

  it("主キーが id 以外の列(units.code)の重複も、テーブル名と列名を得られる", async () => {
    const now = new Date("2026-12-09T00:00:00Z");
    const unit = { code: "DUP-UNIT", name: "箱", status: "temporary", createdBy: "t", createdAt: now, updatedBy: "t", updatedAt: now };
    await db.insert(schema.units).values(unit);

    let actual: unknown;
    try {
      await db.insert(schema.units).values({ ...unit, name: "別の箱" });
    } catch (e) {
      actual = e;
    }
    expect(actual).toBeInstanceOf(Error);
    expect(String((actual as Error).cause)).toContain("UNIQUE constraint failed: units.code");
    expect(String((actual as Error).cause)).toContain("SQLITE_CONSTRAINT_PRIMARYKEY");
    expect(findDuplicatePrimaryKey(actual)).toEqual({ table: "units", column: "code" });
  });
});

describe("respondError(主キーの重複は 409 の業務エラーとして返す)", () => {
  beforeEach(async () => {
    await db.delete(schema.users);
  });

  function buildApp() {
    const app = new Hono();
    app.onError((err, c) => respondError(c, err));
    // 保存の処理の中で、同じ id を登録する(採番の競合で起きる状況を、実際のD1の違反で再現する)
    app.post("/dup-id", async (c) => {
      const now = new Date();
      await db.insert(schema.users).values({ id: "dup-id", employeeNumber: "R2", email: "r2@example.com", name: "x", createdAt: now, updatedAt: now });
      return c.json({ success: true });
    });
    // 同じ経路で、email の重複(対象外)を起こす
    app.post("/dup-email", async (c) => {
      const now = new Date();
      await db.insert(schema.users).values({ id: "other-id", employeeNumber: "R3", email: "dup@example.com", name: "x", createdAt: now, updatedAt: now });
      return c.json({ success: true });
    });
    return app;
  }

  it("主キー id の重複は 409 と固定の文言を返し、既存の形式(success:false, message)にそろう", async () => {
    const now = new Date();
    await db.insert(schema.users).values({ id: "dup-id", employeeNumber: "R1", email: "r1@example.com", name: "一人目", createdAt: now, updatedAt: now });

    const res = await buildApp().request("/dup-id", { method: "POST" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      success: false,
      message: "番号が他の保存と重なりました。もう一度保存してください",
    });
  });

  it("email など対象外の UNIQUE 違反は 409 にせず、従来どおり 500(問い合わせ番号付き)", async () => {
    const now = new Date();
    await db.insert(schema.users).values({ id: "first", employeeNumber: "R0", email: "dup@example.com", name: "一人目", createdAt: now, updatedAt: now });

    const res = await buildApp().request("/dup-email", { method: "POST" });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { success: boolean; message: string; errorId: string };
    expect(body.success).toBe(false);
    expect(body.message).toBe(`内部サーバーエラーが発生しました(問い合わせ番号: ${body.errorId})`);
    expect(JSON.stringify(body)).not.toContain("dup@example.com");
  });
});
