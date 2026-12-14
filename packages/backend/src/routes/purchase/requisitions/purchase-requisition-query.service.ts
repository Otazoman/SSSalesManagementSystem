import { PurchaseRequisitionRepository } from "./purchase-requisition.repository";
import { RESOURCE_KEY } from "./purchase-requisition-constants";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { findPendingUpdateTargetIds } from "../../../platform/documents/pending-approval-request";
import { SearchPurchaseRequisitionsQuery } from "./purchase-requisition.schema";
import { SortQuery } from "../../../platform/http/sort";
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
    // BUG-161: 伝票ごとに全添付を絞り込むと件数の2乗に比例するため、添付を伝票IDごとに1回で振り分ける
    const attachmentsByDocId = new Map<string, typeof allAttachments>();
    for (const att of allAttachments) {
      const list = attachmentsByDocId.get(att.requestId) ?? [];
      list.push(att);
      attachmentsByDocId.set(att.requestId, list);
    }
    // BUG-158: 変更申請が承認待ちの購買申請を、一覧で「変更申請中」と表示するための印(問い合わせは1回)
    const pendingIds = await findPendingUpdateTargetIds(this.scope.db, "purchase_requisitions", ids);
    return requisitions.map((r) => ({
      ...r,
      attachments: attachmentsByDocId.get(r.id) ?? [],
      hasPendingUpdateRequest: pendingIds.has(r.id),
    }));
  }

  async getRequisitionDetail(id: string) {
    const header = await this.repo.findRequisitionById(id);
    if (!header) return null;

    const items = await this.repo.findRequisitionItems(id);
    const rawAttachments = await this.repo.findRequisitionAttachments(id);

    const baseUrl = new URL(this.scope.requestUrl).origin;
    const attachments = rawAttachments.map((att) => ({
      ...att,
      downloadUrl:
        att.externalUrl ||
        (att.storageType === "R2" && att.attachmentR2Path
          ? `${baseUrl}/api/purchase-requisitions/download/${id}/${att.id}`
          : null),
    }));

    // BUG-158: 変更申請が承認待ちか
    const pendingIds = await findPendingUpdateTargetIds(this.scope.db, "purchase_requisitions", [id]);
    return { ...header, items, attachments, hasPendingUpdateRequest: pendingIds.has(id) };
  }
}
