import { ReceiptsRepository } from "./receipts.repository";
import { CreateReceiptInput, GetReceiptsQuery } from "./receipts.schema";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { NotFoundError } from "../../../platform/http/http-error";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";
import { ReceiptsItemResolverService } from "./receipts-item-resolver.service";
import { ReceiptsSubmitService } from "./receipts-submit.service";
import { ReceiptsCsvService } from "./receipts-csv.service";
import type { RequestScope } from "../../../platform/http/request-scope";

// 入庫の機能のまとめ役。一覧・詳細はここで直接行う。
// CSV・登録/再申請・明細の検証は役割ごとの service に分け、このクラスは同じ public メソッドを
// 同じシグネチャで委譲する(ルーター・他機能からの呼び出し方は変えない)
export class ReceiptsService {
  private resolver: ReceiptsItemResolverService;
  private submit: ReceiptsSubmitService;
  private csv: ReceiptsCsvService;

  constructor(
    private repo: ReceiptsRepository,
    scope: RequestScope,
  ) {
    this.resolver = new ReceiptsItemResolverService(repo, scope);
    this.submit = new ReceiptsSubmitService(repo, this.resolver, scope);
    this.csv = new ReceiptsCsvService(repo, this.submit, scope);
  }

  async listReceipts(
    searchParams: GetReceiptsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [data, total] = await Promise.all([
      this.repo.findHeadersPage(searchParams, params, sort),
      this.repo.countHeaders(searchParams),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  async getReceiptDetail(id: string) {
    const header = await this.repo.findHeaderById(id);
    if (!header) throw new NotFoundError("対象の入庫が見つかりません");
    const items = await this.repo.findItemsByHeaderId(id);
    // 検収書発行: 発行済みPDF(複数バージョン管理)の一覧もあわせて返す
    const attachments = await this.repo.findAttachmentsByReceiptId(id);
    return { header, items, attachments };
  }
  generateCsv(searchParams: GetReceiptsQuery) {
    return this.csv.generateCsv(searchParams);
  }

  bulkImportCsv(c: AppContext, csvData: string) {
    return this.csv.bulkImportCsv(c, csvData);
  }

  createReceipt(c: AppContext, rawInput: CreateReceiptInput) {
    return this.submit.createReceipt(c, rawInput);
  }

  resubmitReceipt(c: AppContext, headerId: string, input: CreateReceiptInput) {
    return this.submit.resubmitReceipt(c, headerId, input);
  }
}
