import { PaymentRepository } from "./payment.repository";
import { SearchPaymentQuery, CreatePaymentPayload, PaymentDisbursementPayload } from "./payment.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { PaymentCrudService } from "./payment-crud.service";
import { PaymentCsvService } from "./payment-csv.service";
import { PaymentReconciliationService } from "./payment-reconciliation.service";
import { PaymentFirmBankingService } from "./payment-firm-banking.service";
import { SortQuery } from "../../../platform/http/sort";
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
    this.firmBanking = new PaymentFirmBankingService(repo, scope);
  }

  // --- 検索/CRUD ---
  searchHeaders(query: SearchPaymentQuery, sort?: SortQuery) {
    return this.crud.searchHeaders(query, sort);
  }

  searchHeadersAll(query: SearchPaymentQuery) {
    return this.crud.searchHeadersAll(query);
  }

  searchHeadersPage(query: SearchPaymentQuery, params: PaginationParams, sort?: SortQuery) {
    return this.crud.searchHeadersPage(query, params, sort);
  }

  getPaymentDetail(id: string) {
    return this.crud.getPaymentDetail(id);
  }

  // REQ-030 手順6
  createAdvancePayment(orderId: string) {
    return this.crud.createAdvancePayment(orderId);
  }

  createPayment(body: CreatePaymentPayload) {
    return this.crud.createPayment(body);
  }

  // K-5-1: 支払作成モーダルの「検収から選択」タブ用候補一覧
  listCandidateItemReceipts(partnerId: string) {
    return this.crud.listCandidateItemReceipts(partnerId);
  }

  // K-5-2: 支払作成モーダルの「仕入から選択」タブ用候補一覧(前払実績込み)
  listCandidateRecognitions(partnerId: string) {
    return this.crud.listCandidateRecognitions(partnerId);
  }

  // --- 消込 ---
  recordDisbursement(paymentHeaderId: string, body: PaymentDisbursementPayload) {
    return this.reconciliation.recordDisbursement(paymentHeaderId, body);
  }

  // REQ-030 手順2
  cancelDisbursement(paymentHeaderId: string, disbursementId: string) {
    return this.reconciliation.cancelDisbursement(paymentHeaderId, disbursementId);
  }

  deletePayment(id: string) {
    return this.crud.deletePayment(id);
  }

  // --- CSV入出力 ---
  // PERF-14: 一覧と同じ検索条件で絞る(条件が無ければ全件)
  exportCsv(query?: SearchPaymentQuery) {
    return this.csv.exportCsv(query);
  }

  bulkImportCsv(file: File) {
    return this.csv.bulkImportCsv(file);
  }

  exportDisbursementsCsv() {
    return this.csv.exportDisbursementsCsv();
  }

  bulkImportDisbursementsCsv(file: File) {
    return this.csv.bulkImportDisbursementsCsv(file);
  }

  // --- ファームバンキング ---
  previewFirmBankingFile(paymentHeaderIds: string[], transferDate: string) {
    return this.firmBanking.previewTransferFile(paymentHeaderIds, transferDate);
  }

  exportFirmBankingFile(paymentHeaderIds: string[], transferDate: string) {
    return this.firmBanking.exportTransferFile(paymentHeaderIds, transferDate);
  }
}
