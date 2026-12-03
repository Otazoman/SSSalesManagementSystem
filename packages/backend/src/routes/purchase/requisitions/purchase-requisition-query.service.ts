import { PurchaseRequisitionRepository } from "./purchase-requisition.repository";
import { RESOURCE_KEY } from "./purchase-requisition-constants";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { SearchPurchaseRequisitionsQuery } from "./purchase-requisition.schema";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 購買申請の一覧・詳細(読み取りのみ)
export class PurchaseRequisitionQueryService {
  private repo: PurchaseRequisitionRepository;

  private scope: RequestScope;

  constructor(repo: PurchaseRequisitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async searchRequisitions(
    query: SearchPurchaseRequisitionsQuery,
    sort?: SortQuery,
  ) {
    const result = await this.repo.findRequisitions(query, sort);

    this.scope.recordAudit("SEARCH_PURCHASE_REQUISITIONS_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
    });

    return await this.attachFilesToRequisitions(result);
  }

  async searchRequisitionsPage(
    query: SearchPurchaseRequisitionsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [result, total] = await Promise.all([
      this.repo.findRequisitionsPage(query, params, sort),
      this.repo.countRequisitions(query),
    ]);

    this.scope.recordAudit("SEARCH_PURCHASE_REQUISITIONS_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
    });

    const data = await this.attachFilesToRequisitions(result);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  private async attachFilesToRequisitions(
    requisitions: Awaited<ReturnType<PurchaseRequisitionRepository["findRequisitions"]>>,
  ) {
    const ids = requisitions.map((r) => r.id);
    if (ids.length === 0) return [];

    const allAttachments = await this.repo.findAttachmentsByRequisitionIds(ids);
    return requisitions.map((r) => ({
      ...r,
      attachments: allAttachments.filter((att) => att.requestId === r.id),
    }));
  }

  async getRequisitionDetail(c: AppContext, id: string) {
    const header = await this.repo.findRequisitionById(id);
    if (!header) return null;

    const items = await this.repo.findRequisitionItems(id);
    const rawAttachments = await this.repo.findRequisitionAttachments(id);

    const baseUrl = new URL(c.req.url).origin;
    const attachments = rawAttachments.map((att) => ({
      ...att,
      downloadUrl:
        att.externalUrl ||
        (att.storageType === "R2" && att.attachmentR2Path
          ? `${baseUrl}/api/purchase-requisitions/download/${id}/${att.id}`
          : null),
    }));

    return { ...header, items, attachments };
  }
}
