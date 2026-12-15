import { assertBulkSelectLimit, BULK_SELECT_FETCH } from "../../../platform/http/bulk-select";
import type { ApprovalSubmissionOptions } from "../../../workflow-engine/finish-approval-submission";
import { ShipmentsRepository } from "./shipments.repository";
import { CreateShipmentInput, GetShipmentsQuery } from "./shipments.schema";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { NotFoundError } from "../../../platform/http/http-error";
import { SortQuery } from "../../../platform/http/sort";
import { ShipmentsItemResolverService } from "./shipments-item-resolver.service";
import { ShipmentsSubmitService } from "./shipments-submit.service";
import { ShipmentsCsvService } from "./shipments-csv.service";
import type { RequestScope } from "../../../platform/http/request-scope";

// 出庫の機能のまとめ役。一覧・詳細はここで直接行う。
// CSV・登録/再申請・在庫の解決は役割ごとの service に分け、このクラスは同じ public メソッドを
// 同じシグネチャで委譲する(ルーター・他機能からの呼び出し方は変えない)
export class ShipmentsService {
  private resolver: ShipmentsItemResolverService;
  private submit: ShipmentsSubmitService;
  private csv: ShipmentsCsvService;

  constructor(
    private repo: ShipmentsRepository,
    scope: RequestScope,
  ) {
    this.resolver = new ShipmentsItemResolverService(scope);
    this.submit = new ShipmentsSubmitService(repo, this.resolver, scope);
    this.csv = new ShipmentsCsvService(repo, this.submit, scope);
  }

  async listShipments(
    searchParams: GetShipmentsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [data, total] = await Promise.all([
      this.repo.findHeadersPage(searchParams, params, sort),
      this.repo.countHeaders(searchParams),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  // PERF-12: 条件に合う全件(一括選択用)。一覧と同じ検索条件・既定の並び。上限を超えたら 400
  async listAllShipments(searchParams: GetShipmentsQuery) {
    const data = assertBulkSelectLimit(await this.repo.findHeadersPage(searchParams, BULK_SELECT_FETCH));
    return { items: data };
  }

  async getShipmentDetail(id: string) {
    const header = await this.repo.findHeaderById(id);
    if (!header) throw new NotFoundError("対象の出庫が見つかりません");
    const items = await this.repo.findItemsByHeaderId(id);
    return { header, items };
  }
  generateDeliveryScheduleCsv(id: string) {
    return this.csv.generateDeliveryScheduleCsv(id);
  }

  generateCsv(searchParams: GetShipmentsQuery) {
    return this.csv.generateCsv(searchParams);
  }

  bulkImportCsv(csvData: string) {
    return this.csv.bulkImportCsv(csvData);
  }

  createShipment(input: CreateShipmentInput, options?: ApprovalSubmissionOptions) {
    return this.submit.createShipment(input, options);
  }

  resubmitShipment(headerId: string, input: CreateShipmentInput) {
    return this.submit.resubmitShipment(headerId, input);
  }
}
