import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { SortQuery } from "../../../platform/http/sort";
import { QuoteRepository } from "./quote.repository";
import { SearchQuotesQuery } from "./quote.schema";
import { RESOURCE_KEY } from "./quote-constants";
import type { AppContext } from "../../../platform/http/app-context";

// 見積の検索・詳細取得(書き込みはしない)。quote-crud.service.ts から分けた
export class QuoteQueryService {
  private repo: QuoteRepository;

  constructor(repo: QuoteRepository) {
    this.repo = repo;
  }

  // 1. 一覧検索
  async searchQuotes(c: AppContext, query: SearchQuotesQuery, sort?: SortQuery) {
    const result = await this.repo.findQuotes(query, sort);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SEARCH_QUOTES_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
      matchedQuoteIds: result.map((q) => q.id),
    }),
    );

    return await this.attachFilesToQuotes(result);
  }

  async searchQuotesPage(
    c: AppContext,
    query: SearchQuotesQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [result, total] = await Promise.all([
      this.repo.findQuotesPage(query, params, sort),
      this.repo.countQuotes(query),
    ]);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SEARCH_QUOTES_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
      matchedQuoteIds: result.map((q) => q.id),
    }),
    );

    const data = await this.attachFilesToQuotes(result);

    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  private async attachFilesToQuotes(quotes: Awaited<ReturnType<QuoteRepository["findQuotes"]>>) {
    const quoteIds = quotes.map((q) => q.id);
    if (quoteIds.length === 0) return [];

    const allAttachments = await this.repo.findAttachmentsByQuoteIds(quoteIds);
    return quotes.map((q) => ({
      ...q,
      customerId: q.partnerId,
      attachments: allAttachments.filter((att) => att.quoteId === q.id),
    }));
  }

  // 4. 詳細取得
  async getQuoteDetail(c: AppContext, id: string) {
    const header = await this.repo.findQuoteById(id);
    if (!header) return null;

    const items = await this.repo.findQuoteItems(id);
    const rawAttachments = await this.repo.findQuoteAttachments(id);

    const baseUrl = new URL(c.req.url).origin;
    const attachments = rawAttachments.map((att) => {
      let downloadUrl = att.externalUrl || null;
      if (att.storageType === "R2" && att.attachmentR2Path) {
        downloadUrl = `${baseUrl}/api/quotes/download/${id}/${att.id}`;
      }
      return { ...att, downloadUrl };
    });

    return { ...header, customerId: header.partnerId, items, attachments };
  }
}
