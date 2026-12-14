import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { QuoteRepository } from "./quote.repository";
import { QuoteQueryService } from "./quote-query.service";
import type { SearchQuotesQuery } from "./quote.schema";
import type { RequestScope } from "../../../platform/http/request-scope";

// BUG-161: 見積の一覧を150件で読んでも、添付が正しく各見積に付くこと
// (添付を一覧の件数分だけ絞り込む形から、見積IDごとに1回で振り分ける形に変えたため)
const db = drizzle(env.DB, { schema });
const now = new Date();
const TOTAL = 150;
const quoteId = (i: number) => `Q-${String(i).padStart(3, "0")}`;

// 添付は10件ごとに先頭の見積に2件ずつ付ける(見積によって件数が違う形にする)
const attachmentsOf = (i: number) => (i % 10 === 0 ? [`${quoteId(i)}-A`, `${quoteId(i)}-B`] : []);

// 1文のバインド変数は100個までのため、小分けにして入れる
async function insertInChunks<T>(rows: T[], size: number, insert: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

beforeEach(async () => {
  await db.delete(schema.quoteAttachments);
  await db.delete(schema.quoteItems);
  await db.delete(schema.quotes);
  await db.delete(schema.partners);
  await db.insert(schema.partners).values({ id: "P-LIST", name: "一覧用取引先", creditLimit: 0, createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now });

  const quotes = Array.from({ length: TOTAL }, (_, i) => ({
    id: quoteId(i),
    partnerId: "P-LIST",
    quoteDate: now,
    status: "DRAFT",
    totalAmount: 1100,
    taxAmount: 100,
    createdBy: "EMP001",
    createdAt: now,
    updatedBy: "EMP001",
    updatedAt: now,
  }));
  await insertInChunks(quotes, 9, (chunk) => db.insert(schema.quotes).values(chunk));

  const attachments = Array.from({ length: TOTAL }, (_, i) => attachmentsOf(i).map((id) => ({
    id,
    quoteId: quoteId(i),
    fileName: `${id}.pdf`,
    storageType: "R2",
    fileType: "OTHER",
    uploadedById: "EMP001",
    uploadedAt: now,
  }))).flat();
  await insertInChunks(attachments, 10, (chunk) => db.insert(schema.quoteAttachments).values(chunk));
});

describe("QuoteQueryService.searchQuotes(150件)", () => {
  it("150件の見積を全て返し、各見積には自分の添付だけが付く", async () => {
    const scope = { db, recordAudit: () => {}, requestUrl: "https://example.test/api/quotes" } as unknown as RequestScope;
    const service = new QuoteQueryService(new QuoteRepository(env.DB), scope);

    const result = await service.searchQuotes({} as SearchQuotesQuery);

    expect(result).toHaveLength(TOTAL);
    for (let i = 0; i < TOTAL; i++) {
      const row = result.find((q) => q.id === quoteId(i));
      expect(row, quoteId(i)).toBeDefined();
      expect(row!.attachments.map((a) => a.id).sort(), quoteId(i)).toEqual([...attachmentsOf(i)].sort());
    }
    expect(result.reduce((sum, q) => sum + q.attachments.length, 0)).toBe(30);
  });
});
