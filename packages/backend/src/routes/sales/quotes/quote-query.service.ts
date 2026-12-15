import { assertBulkSelectLimit, BULK_SELECT_FETCH } from "../../../platform/http/bulk-select";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { SortQuery } from "../../../platform/http/sort";
import { findPendingUpdateTargetIds } from "../../../platform/documents/pending-approval-request";
import { QuoteRepository } from "./quote.repository";
import { SearchQuotesQuery } from "./quote.schema";
import { RESOURCE_KEY } from "./quote-constants";
import type { RequestScope } from "../../../platform/http/request-scope";

// 見積の検索・詳細取得(書き込みはしない)。quote-crud.service.ts から分けた
export class QuoteQueryService {
  private repo: QuoteRepository;
  private scope: RequestScope;

  constructor(repo: QuoteRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // 1. 一覧検索
  async searchQuotes(query: SearchQuotesQuery, sort?: SortQuery) {
    const result = await this.repo.findQuotes(query, sort);

    this.scope.recordAudit("SEARCH_QUOTES_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
      matchedQuoteIds: result.map((q) => q.id),
    });

    return await this.attachFilesToQuotes(result);
  }

  async searchQuotesPage(
    query: SearchQuotesQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [result, total] = await Promise.all([
      this.repo.findQuotesPage(query, params, sort),
      this.repo.countQuotes(query),
    ]);

    this.scope.recordAudit("SEARCH_QUOTES_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
      matchedQuoteIds: result.map((q) => q.id),
    });

    const data = await this.attachFilesToQuotes(result);

    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  // PERF-12: 条件に合う全件(一括選択用)。一覧と同じ検索条件・既定の並び。上限を超えたら 400
  async searchQuotesAll(query: SearchQuotesQuery) {
    const result = assertBulkSelectLimit(await this.repo.findQuotesPage(query, BULK_SELECT_FETCH));

    this.scope.recordAudit("SEARCH_QUOTES_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
      matchedQuoteIds: result.map((q) => q.id),
    });

    return { items: await this.attachFilesToQuotes(result) };
  }

  private async attachFilesToQuotes(quotes: Awaited<ReturnType<QuoteRepository["findQuotes"]>>) {
    const quoteIds = quotes.map((q) => q.id);
    if (quoteIds.length === 0) return [];

    const allAttachments = await this.repo.findAttachmentsByQuoteIds(quoteIds);
    // BUG-161: 伝票ごとに全添付を絞り込むと件数の2乗に比例するため、添付を伝票IDごとに1回で振り分ける
    const attachmentsByDocId = new Map<string, typeof allAttachments>();
    for (const att of allAttachments) {
      const list = attachmentsByDocId.get(att.quoteId) ?? [];
      list.push(att);
      attachmentsByDocId.set(att.quoteId, list);
    }
    // BUG-158: 変更申請が承認待ちの見積を、一覧で「変更申請中」と表示するための印(問い合わせは1回)
    const pendingIds = await findPendingUpdateTargetIds(this.scope.db, "sales_quotes", quoteIds);
    return quotes.map((q) => ({
      ...q,
      customerId: q.partnerId,
      attachments: attachmentsByDocId.get(q.id) ?? [],
      hasPendingUpdateRequest: pendingIds.has(q.id),
    }));
  }

  // 4. 詳細取得
  async getQuoteDetail(id: string) {
    const header = await this.repo.findQuoteById(id);
    if (!header) return null;

    const items = await this.repo.findQuoteItems(id);
    const rawAttachments = await this.repo.findQuoteAttachments(id);

    const baseUrl = new URL(this.scope.requestUrl).origin;
    const attachments = rawAttachments.map((att) => {
      let downloadUrl = att.externalUrl || null;
      if (att.storageType === "R2" && att.attachmentR2Path) {
        downloadUrl = `${baseUrl}/api/quotes/download/${id}/${att.id}`;
      }
      return { ...att, downloadUrl };
    });

    // BUG-158: 変更申請が承認待ちか
    const pendingIds = await findPendingUpdateTargetIds(this.scope.db, "sales_quotes", [id]);
    return { ...header, customerId: header.partnerId, items, attachments, hasPendingUpdateRequest: pendingIds.has(id) };
  }
}
