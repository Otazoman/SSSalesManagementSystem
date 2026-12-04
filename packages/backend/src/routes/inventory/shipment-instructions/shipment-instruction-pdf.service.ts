import { formatJstDate } from "shared/date/jst-date";
import { ShipmentInstructionsRepository } from "./shipment-instructions.repository";
import { WarehousesRepository } from "../../master/warehouses/warehouses.repository";
import { PartnersRepository } from "../../master/partners/partners.repository";
import { ProductsRepository } from "../../master/products/products.repository";
import { UnitsRepository } from "../../master/units/units.repository";
import { UserRepository } from "../../admin/users/user.repository";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { getCompanySettings } from "../../../platform/kv/company-settings-cache";
import { generateAttachmentKey } from "../../../platform/r2/generate-attachment-key";
import { type ReportPdfSource, type InstructionPdfData } from "report-renderer";
import { loadCustomLayoutSource } from "../../../platform/report-templates/load-custom-layout";
import { resolveInstructionPlaceholders } from "../../../platform/report-templates/resolve-instruction-placeholders";
import { resolveDocumentFileName } from "../../../platform/documents/document-file-name";
import { todayJst } from "shared/date/jst-date";
import type { RequestScope } from "../../../platform/http/request-scope";
import type { UpdateCompanySettingsInput } from "shared/admin/company-settings";

// KV の会社設定のうち、帳票の会社情報に使う項目(保存値は文字列。古い設定では欠けることがあるため Partial)
type CompanyPdfSettings = Partial<
  Pick<UpdateCompanySettingsInput, "company_name" | "company_zip" | "company_address" | "company_tel" | "company_fax">
>;

const RESOURCE_KEY = "inventory_instructions";
const REPORT_TEMPLATE_CATEGORY = "shipping_instruction";

// Item6 Phase6-4: 出荷指示書PDFの生成。quote-pdf.service.tsと同じくオンデマンドAPI
// (承認確定後、画面から明示的に叩く方式)。承認機能OFF時はUNAPPROVED→APPROVED即時遷移直後から
// 発行可能、ON時は承認確定後(status==="APPROVED")にのみ発行可能とする
export class ShipmentInstructionPdfService {
  constructor(
    private repo: ShipmentInstructionsRepository,
    private scope: RequestScope,
  ) {}

  // PERF-07 B-3: PDF を作るためのデータ(GET /:id/pdf-source)。対象が無い・発行できない状態ならエラー。
  // withLayout が false の時(受け取った PDF の保存の時)は、Excel テンプレートのレイアウトを読まない
  async buildPdfSource(instructionId: string, withLayout = true) {
    const header = await this.repo.findHeaderById(instructionId);
    if (!header) throw new NotFoundError("対象の出荷指示が見つかりません");
    if (header.status === "UNAPPROVED" || header.status === "REMANDED") {
      throw new BadRequestError(
        "指示書PDFは発行済み(承認確定後)の出荷指示のみ生成できます",
      );
    }

    const items = await this.repo.findItemsByHeaderId(instructionId);
    const warehousesRepo = new WarehousesRepository(this.scope.env.DB);
    const partnersRepo = new PartnersRepository(this.scope.env.DB);
    const productsRepo = new ProductsRepository(this.scope.env.DB);
    const unitsRepo = new UnitsRepository(this.scope.env.DB);
    const usersRepo = new UserRepository(this.scope.env.DB);

    const [warehouse, partner, staffUser] = await Promise.all([
      warehousesRepo.findById(header.warehouseId),
      partnersRepo.findById(header.partnerId),
      usersRepo.findByEmployeeNumber(header.createdBy),
    ]);
    if (!warehouse) throw new NotFoundError(`倉庫が見つかりません: ${header.warehouseId}`);
    if (!partner) throw new NotFoundError(`取引先が見つかりません: ${header.partnerId}`);

    const itemsWithNames = await Promise.all(
      items.map(async (item) => {
        const product = await productsRepo.findProductById(item.itemId);
        const unit = product?.baseUnitCode
          ? await unitsRepo.findUnitByCode(product.baseUnitCode)
          : null;
        return {
          itemId: item.itemId,
          itemName: product?.name || item.itemId,
          // ロット未指定時の既定値"NONE"はそのまま表示すると紛らわしいため、帳票上は空欄にする
          lotNumber: item.lotNumber === "NONE" ? "" : item.lotNumber,
          quantity: item.instructedQuantity,
          unit: unit?.name || product?.baseUnitCode || "",
          remark: item.memo || "",
        };
      }),
    );

    const systemConfig: CompanyPdfSettings = (await getCompanySettings(this.scope.env.COMPANY_SETTINGS)) ?? {};

    const instructionData: InstructionPdfData = {
      documentTitle: "出荷指示書",
      code: instructionId,
      date: todayJst(),
      recipientLabel: "出荷先(外部倉庫)",
      recipientName: warehouse.name,
      recipientAddress: warehouse.address,
      recipientTel: warehouse.phoneNumber,
      partnerLabel: "得意先",
      partnerName: partner.name,
      scheduledDateLabel: "出荷予定日",
      scheduledDate: formatJstDate(new Date(header.instructedShipDate)),
      companyName: systemConfig.company_name || "",
      companyZip: systemConfig.company_zip || "",
      companyAddress: systemConfig.company_address || "",
      companyTel: systemConfig.company_tel || "",
      companyFax: systemConfig.company_fax || "",
      memo: header.memo,
      staffName: staffUser?.name || header.createdBy,
      items: itemsWithNames,
      // Item6 Phase6-4追加: 「どこに対して出荷するか」(納品先=得意先)を明示する
      deliveryAddressee: `${partner.name} 御中`,
      deliveryLocation: partner.address || null,
      deliveryPhone: partner.phone || null,
    };

    const customLayout = !withLayout
      ? null
      : await loadCustomLayoutSource(this.scope.env, REPORT_TEMPLATE_CATEGORY, () => resolveInstructionPlaceholders(instructionData));
    const source: ReportPdfSource = {
      documentType: REPORT_TEMPLATE_CATEGORY,
      customLayout,
      fallback: { kind: "instruction", data: instructionData },
    };
    return { source, header, systemConfig, warehouse };
  }

  // PERF-07 B-4: できた PDF を保存し、記録・監査ログを残す(REQ-012: 案内メールは送らない)(generate-pdf と、ブラウザから受け取った PDF の両方)
  async storePdf(
    instructionId: string,
    pdfBinary: Uint8Array,
    built: Omit<Awaited<ReturnType<ShipmentInstructionPdfService["buildPdfSource"]>>, "source">,
    uploadedBy?: { userId: string; size: number },
  ) {
    const { header } = built;

    const r2Path = generateAttachmentKey(
      `shipment-instructions/${instructionId}`,
      "generated_instruction.pdf",
    );
    await this.scope.env.SHIPMENT_INSTRUCTIONS_BUCKET.put(r2Path, pdfBinary, {
      httpMetadata: { contentType: "application/pdf" },
    });

    const db = this.scope.db;
    const operatorId = await this.scope.operatorId();
    const attachmentId = crypto.randomUUID();

    await this.repo.insertAttachment({
      id: attachmentId,
      instructionId,
      fileName: await resolveDocumentFileName(this.scope.env.DB, "shipping_instruction", instructionId),
      storageType: "R2",
      attachmentR2Path: r2Path,
      fileType: "PDF",
      uploadedById: operatorId,
      uploadedAt: new Date(),
    });
    await this.repo.updateInstructionDocumentPath(instructionId, r2Path);

    // REQ-012: 以前はここで倉庫の登録済み連絡先へ案内メールを自動で送っていた。今は画面の「メール送信」(POST /:id/send-email)で送る

    this.scope.recordAudit("GENERATE_SHIPMENT_INSTRUCTION_PDF", RESOURCE_KEY, instructionId, null, {
      attachmentId,
      warehouseId: header.warehouseId,
      partnerId: header.partnerId,
      ...(uploadedBy ? { generatedIn: "browser", uploadedBy: uploadedBy.userId, pdfBytes: uploadedBy.size } : {}),
    });

    return { success: true, message: "出荷指示書PDFを生成しました", attachmentId };
  }
}
