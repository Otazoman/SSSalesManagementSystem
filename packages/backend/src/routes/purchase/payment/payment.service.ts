import { PaymentRepository } from "./payment.repository";
import { SearchPaymentQuery, CreatePaymentPayload, PaymentDisbursementPayload } from "./payment.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { PaymentCrudService } from "./payment-crud.service";
import { PaymentCsvService } from "./payment-csv.service";
import { PaymentReconciliationService } from "./payment-reconciliation.service";
import { PaymentFirmBankingService } from "./payment-firm-banking.service";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item10 Phase5: billing.service.tsと同じファサード構成。PDF発行は対象外(仕入側に発行書類なし)
export class PaymentService {
  private crud: PaymentCrudService;
  private csv: PaymentCsvService;
  private reconciliation: PaymentReconciliationService;
  private firmBanking: PaymentFirmBankingService;

  constructor(repo: PaymentRepository, scope: RequestScope) {
    this.crud = new PaymentCrudService(repo, scope);
    this.csv = new PaymentCsvService(repo, scope);
    this.reconciliation = new PaymentReconciliationService(repo, scope);
    this.firmBanking = new PaymentFirmBankingService(repo);
  }

  // --- 検索/CRUD ---
  searchHeaders(c: AppContext, query: SearchPaymentQuery, sort?: SortQuery) {
    return this.crud.searchHeaders(c, query, sort);
  }

  searchHeadersPage(c: AppContext, query: SearchPaymentQuery, params: PaginationParams, sort?: SortQuery) {
    return this.crud.searchHeadersPage(c, query, params, sort);
  }

  getPaymentDetail(c: AppContext, id: string) {
    return this.crud.getPaymentDetail(c, id);
  }

  // REQ-030 手順6
  createAdvancePayment(c: AppContext, orderId: string) {
    return this.crud.createAdvancePayment(c, orderId);
  }

  createPayment(c: AppContext, body: CreatePaymentPayload) {
    return this.crud.createPayment(c, body);
  }

  // K-5-1: 支払作成モーダルの「検収から選択」タブ用候補一覧
  listCandidateItemReceipts(c: AppContext, partnerId: string) {
    return this.crud.listCandidateItemReceipts(c, partnerId);
  }

  // K-5-2: 支払作成モーダルの「仕入から選択」タブ用候補一覧(前払実績込み)
  listCandidateRecognitions(c: AppContext, partnerId: string) {
    return this.crud.listCandidateRecognitions(c, partnerId);
  }

  // --- 消込 ---
  recordDisbursement(c: AppContext, paymentHeaderId: string, body: PaymentDisbursementPayload) {
    return this.reconciliation.recordDisbursement(c, paymentHeaderId, body);
  }

  // REQ-030 手順2
  cancelDisbursement(c: AppContext, paymentHeaderId: string, disbursementId: string) {
    return this.reconciliation.cancelDisbursement(c, paymentHeaderId, disbursementId);
  }

  deletePayment(c: AppContext, id: string) {
    return this.crud.deletePayment(c, id);
  }

  // --- CSV入出力 ---
  exportCsv(c: AppContext) {
    return this.csv.exportCsv(c);
  }

  bulkImportCsv(c: AppContext, file: File) {
    return this.csv.bulkImportCsv(c, file);
  }

  exportDisbursementsCsv(c: AppContext) {
    return this.csv.exportDisbursementsCsv(c);
  }

  bulkImportDisbursementsCsv(c: AppContext, file: File) {
    return this.csv.bulkImportDisbursementsCsv(c, file);
  }

  // --- ファームバンキング ---
  previewFirmBankingFile(c: AppContext, paymentHeaderIds: string[], transferDate: string) {
    return this.firmBanking.previewTransferFile(c, paymentHeaderIds, transferDate);
  }

  exportFirmBankingFile(c: AppContext, paymentHeaderIds: string[], transferDate: string) {
    return this.firmBanking.exportTransferFile(c, paymentHeaderIds, transferDate);
  }
}
