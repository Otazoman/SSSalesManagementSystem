import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import * as schema from "../../db/schema";
import { inJsonList } from "./in-json-list";

// BUG-161: inJsonList は ID が何件でもバインド変数1個・問い合わせ1回で、IN と同じ結果になること
const db = drizzle(env.DB, { schema });
const now = new Date();
const dialect = new SQLiteSyncDialect();

const codesOf = (count: number) => Array.from({ length: count }, (_, i) => `U${String(i).padStart(3, "0")}`);

beforeEach(async () => {
  await db.delete(schema.units);
});

async function insertUnits(codes: string[]) {
  // D1 は1文のバインド変数が100個までのため、(1行7列の)10行ずつに分けて入れる
  for (let i = 0; i < codes.length; i += 10) {
    await db.insert(schema.units).values(
      codes.slice(i, i + 10).map((code) => ({ code, name: `単位${code}`, createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now })),
    );
  }
}

describe("inJsonList", () => {
  it.each([0, 1, 150])("%i件のIDでも、バインド変数は1個だけになる", (count) => {
    const query = dialect.sqlToQuery(inJsonList(schema.units.code, codesOf(count)));
    expect(query.params).toHaveLength(1);
    expect(JSON.parse(query.params[0] as string)).toEqual(codesOf(count));
  });

  it("重複したIDは1つにまとめて渡す", () => {
    const query = dialect.sqlToQuery(inJsonList(schema.units.code, ["U001", "U001", "U002"]));
    expect(JSON.parse(query.params[0] as string)).toEqual(["U001", "U002"]);
  });

  it("0件のときは何も一致せず、エラーにもならない", async () => {
    await insertUnits(codesOf(3));
    const rows = await db.select().from(schema.units).where(inJsonList(schema.units.code, []));
    expect(rows).toHaveLength(0);
  });

  it("1件のときは、そのIDの行だけが一致する", async () => {
    await insertUnits(codesOf(3));
    const rows = await db.select().from(schema.units).where(inJsonList(schema.units.code, ["U001"]));
    expect(rows.map((r) => r.code)).toEqual(["U001"]);
  });

  it("150件のIDでも、全ての行が一致する(D1のバインド変数の上限100を超える)", async () => {
    const codes = codesOf(150);
    await insertUnits(codes);
    const rows = await db.select().from(schema.units).where(inJsonList(schema.units.code, codes));
    expect(rows).toHaveLength(150);
  });
});
