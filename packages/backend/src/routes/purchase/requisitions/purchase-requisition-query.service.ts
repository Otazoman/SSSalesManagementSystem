import { PurchaseRequisitionRepository } from "./purchase-requisition.repository";
import { RESOURCE_KEY } from "./purchase-requisition-constants";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { SearchPurchaseRequisitionsQuery } from "./purchase-requisition.schema";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";

// 役割: 購買申請の一覧・詳細(読み取りのみ)
export class PurchaseRequisitionQueryService {
  private repo: PurchaseRequisitionRepository;

  constructor(repo: PurchaseRequisitionRepository) {
    this.repo = repo;
  }

  async searchRequisitions(
    c: AppContext,
    query: SearchPurchaseRequisitionsQuery,
    sort?: SortQuery,
  ) {
    const result = await this.repo.findRequisitions(query, sort);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SEARCH_PURCHASE_REQUISITIONS_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
        searchConditions: { ...query },
        viewedRecordCount: result.length,
      }),
    );

    return await this.attachFilesToRequisitions(result);
  }

  async searchRequisitionsPage(
    c: AppContext,
    query: SearchPurchaseRequisitionsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [result, total] = await Promise.all([
      this.repo.findRequisitionsPage(query, params, sort),
      this.repo.countRequisitions(query),
    ]);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SEARCH_PURCHASE_REQUISITIONS_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
        searchConditions: { ...query },
        viewedRecordCount: result.length,
      }),
    );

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
