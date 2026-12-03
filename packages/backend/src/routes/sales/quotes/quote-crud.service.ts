import { QuoteRepository } from "./quote.repository";
import { assertQuoteNotLost } from "./quote-lost.service";
import { QuotePayload } from "./quote.schema";
import { RESOURCE_KEY } from "./quote-constants";
import { buildQuoteItemInsertRow, QuoteItemInput } from "./quote-item-mapper";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { syncAttachments } from "../../../platform/r2/sync-attachments";
import { deleteOrphanedR2Attachments } from "../../../platform/r2/delete-orphaned-attachments";
import { generateAttachmentKey } from "../../../platform/r2/generate-attachment-key";
import { BadRequestError } from "../../../platform/http/http-error";
import { getDocumentNumberFormatConfig } from "../../../platform/id/resolve-document-id";
import { generateFormattedCode } from "../../../platform/id/generate-short-code";
import { isQuoteWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { recalculateDocumentTotals } from "../../../platform/tax/recalculate-document-totals";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { assertPartnerNotSuspended } from "../../../platform/partners/suspended-partner";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item4-f: quote.service.tsから分割。見積の作成・更新(保存)を担当。
// 検索は quote-query、削除は quote-delete、承認申請は quote-approval に分けている
export class QuoteCrudService {
  private repo: QuoteRepository;
  private scope: RequestScope;

  constructor(repo: QuoteRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // 5. 新規登録
  async createQuote(c: AppContext, formData: FormData, body: QuotePayload) {
    await assertPartnerNotSuspended(c.env.DB, body.partnerId || (body as any).customerId || null);
    // BUG-042: 保存する合計・消費税は、明細から計算し直す(会社設定の端数処理。画面の計算は表示用)
    body = await recalculateDocumentTotals(c.env.COMPANY_SETTINGS, body, await this.repo.findTaxCategoryRates());
    const opId = await this.repo.getFallbackOperatorId(c);
    let quoteId = body.id;

    // 伝票番号フォーマット統一化: 新規作成時(候補IDが無い場合)は、会社設定を反映した
    // ベース番号を生成したうえで、末尾に版数"-1"を付与する(1版から開始、ユーザー確認済み)。
    // 下のexists判定+再試行ループが、Ver.UP(改訂)時に自動で"-2","-3"...と採番する
    if (!quoteId) {
      const config = await getDocumentNumberFormatConfig(c, "quote");
      quoteId = `${generateFormattedCode(config)}-1`;
    }

    if (quoteId) {
      const exists = await this.repo.existsQuote(quoteId);
      if (exists) {
        let isUnique = false;
        let revNumber = 1;
        let baseId = quoteId;
        const lastHyphenIndex = quoteId.lastIndexOf("-");
        if (lastHyphenIndex !== -1) {
          const trailingPart = quoteId.substring(lastHyphenIndex + 1);
          if (/^\d+$/.test(trailingPart)) {
            baseId = quoteId.substring(0, lastHyphenIndex);
          }
        }
        while (!isUnique) {
          const checkId = `${baseId}-${revNumber}`;
          const dupCheck = await this.repo.existsQuote(checkId);
          if (!dupCheck) {
            quoteId = checkId;
            isUnique = true;
          } else {
            revNumber++;
          }
        }
      }
    }

    const targetPartnerId = body.partnerId || (body as any).customerId || null;
    const fallbackId = await this.repo.getFallbackOperatorId(c);
    const targetDepartment =
      body.companyDepartment || body.company_department || null;
    // Item4-d: 自社担当者(employeeNumber)は監査用のcreatedBy/updatedByとは別の専用列へ保存する
    const targetSalesPersonEmployeeNumber =
      (body as any).salesPersonEmployeeNumber || null;
    // Item7残課題(見積へも展開): 未指定時はログイン操作者(fallbackId)を入力担当者の既定値とする
    const targetInputPersonEmployeeNumber =
      (body as any).inputPersonEmployeeNumber || fallbackId;

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.insertQuote({
      id: quoteId,
      title: body.title || null,
      partnerId: targetPartnerId, // customerId -> partnerId
      quoteDate: new Date(body.quoteDate),
      validUntil: body.validUntil ? new Date(body.validUntil) : null,
      status: "DRAFT",
      totalAmount: body.totalAmount || 0,
      taxAmount: body.taxAmount || 0,
      memo: body.memo || null,
      terms: body.terms || null,
      salesPersonEmployeeNumber: targetSalesPersonEmployeeNumber,
      inputPersonEmployeeNumber: targetInputPersonEmployeeNumber,
      companyName: body.companyName || null,
      companyDepartment: targetDepartment || null,
      companyAddress: body.companyAddress || null,
      companyTel: body.companyTel || null,
      companyFax: body.companyFax || null,
      deliveryDate: body.deliveryDate || null,
      deliveryPlace: body.deliveryPlace || null,
      paymentTerms: body.paymentTerms || null,
      projectId: body.projectId || null,
      // Item4-d: createdBy/updatedByは常にセッションの実操作者(Item1の全社統一方針)。
      // 以前はbody.updatedBy(実態は自社担当者のuserId)を優先していたため、
      // 監査ログとしての意味が崩れていた
      createdBy: fallbackId,
      updatedBy: fallbackId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    if (body.items && Array.isArray(body.items)) {
      for (const [index, item] of body.items.entries()) {
        await tx.repo.insertQuoteItem(
          buildQuoteItemInsertRow(item, quoteId, index),
        );
      }
    }

    if (body.attachments && Array.isArray(body.attachments)) {
      for (const att of body.attachments) {
        let r2Path = null;
        let extUrl = null;

        if (att.storageType === "R2") {
          const fileObj = formData.get(`files[${att.fileName}]`) as File;
          if (fileObj) {
            r2Path = generateAttachmentKey(`quotes/${quoteId}`, fileObj.name);
            await c.env.QUATES_BUCKET.put(r2Path, fileObj.stream(), {
              httpMetadata: { contentType: fileObj.type },
            });
          }
        } else {
          extUrl = att.externalUrl || null;
        }

        await tx.repo.insertQuoteAttachment({
          id: crypto.randomUUID(),
          quoteId,
          fileName: att.fileName,
          storageType: att.storageType,
          attachmentR2Path: r2Path,
          externalUrl: extUrl,
          fileType: att.fileType || "OTHER",
          uploadedById: opId,
          uploadedAt: new Date(),
        });
      }
    }
    await tx.commit();

    c.executionCtx.waitUntil(
      logAuditEvent(c, "CREATE_QUOTE", RESOURCE_KEY, quoteId, null, {
      id: quoteId,
      partnerId: body.partnerId, // customerId -> partnerId
      totalAmount: body.totalAmount,
    }),
    );

    return {
      success: true,
      message: "見積情報を新規保存しました",
      id: quoteId,
    };
  }

  // 6. 見積更新
  async updateQuote(
    c: AppContext,
    id: string,
    formData: FormData,
    body: QuotePayload,
  ) {
    // BUG-042: 保存する合計・消費税は、明細から計算し直す(会社設定の端数処理。画面の計算は表示用)
    body = await recalculateDocumentTotals(c.env.COMPANY_SETTINGS, body, await this.repo.findTaxCategoryRates());
    const opId = await this.repo.getFallbackOperatorId(c);
    const oldSnapshot = await this.repo.findQuoteById(id);

    // REQ-015: 失注の見積は、承認の有無にかかわらず編集できない
    assertQuoteNotLost(oldSnapshot, "編集");

    if (oldSnapshot) {
      // 承認機能が無効な場合はpartners(取引先マスタ)と同様、ステータスに関わらず直接編集できる
      // (会社設定で無効化した時点で、審査待ち状態自体の意味が無くなるため)
      const wfEnabled = await isQuoteWorkflowGloballyEnabled(
        c.env.COMPANY_SETTINGS,
      );
      if (wfEnabled) {
        if (
          oldSnapshot.status === "PENDING_APPROVAL" ||
          oldSnapshot.status === "PENDING_DELETION"
        ) {
          throw new BadRequestError("承認処理中の見積は編集できません");
        }
        if (oldSnapshot.status === "APPROVED") {
          throw new BadRequestError(
            "承認済みの見積を編集するには変更申請(/api/approvals/request-update)が必要です",
          );
        }
      }
    }

    const fallbackId = await this.repo.getFallbackOperatorId(c);
    const targetPartnerId = body.partnerId || (body as any).customerId || null;

    const targetDepartment =
      body.companyDepartment || body.company_department || null;
    // Item4-d: 自社担当者(employeeNumber)は監査用のupdatedByとは別の専用列へ保存する
    const targetSalesPersonEmployeeNumber =
      (body as any).salesPersonEmployeeNumber || null;
    // Item7残課題(見積へも展開): 未指定時は既存値を維持し、それも無ければログイン操作者を既定値とする
    const targetInputPersonEmployeeNumber =
      (body as any).inputPersonEmployeeNumber ||
      oldSnapshot?.inputPersonEmployeeNumber ||
      fallbackId;

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.updateQuote(id, {
      title: body.title || null,
      partnerId: targetPartnerId, // customerId -> partnerId
      quoteDate: new Date(body.quoteDate),
      validUntil: body.validUntil ? new Date(body.validUntil) : null,
      status: body.status || oldSnapshot?.status || "DRAFT",
      totalAmount: body.totalAmount || 0,
      taxAmount: body.taxAmount || 0,
      memo: body.memo || null,
      terms: body.terms || null,
      salesPersonEmployeeNumber: targetSalesPersonEmployeeNumber,
      inputPersonEmployeeNumber: targetInputPersonEmployeeNumber,
      companyName: body.companyName || null,
      companyDepartment: targetDepartment,
      companyAddress: body.companyAddress || null,
      companyTel: body.companyTel || null,
      companyFax: body.companyFax || null,
      deliveryDate: body.deliveryDate || null,
      deliveryPlace: body.deliveryPlace || null,
      paymentTerms: body.paymentTerms || null,
      projectId: body.projectId || null,
      // Item4-d: updatedByは常にセッションの実操作者(Item1の全社統一方針)
      updatedBy: fallbackId,
      updatedAt: new Date(),
    });

    // 明細IDを保ったまま、保存内容に合わせて明細を更新・追加・削除する(受注明細とのつながりを保つ。
    // 受注から参照されている明細を削除しようとした場合は400で、commit() しないので何も書き込まれない)
    const syncItems = Array.isArray(body.items) ? (body.items as Array<QuoteItemInput & { id?: string | null }>) : [];
    for (const write of await tx.repo.buildItemSyncWrites(id, syncItems)) {
      await write;
    }

    const existingAttachments = await this.repo.findQuoteAttachments(id);

    // 2026-10-18(BUG-068): 添付は全件削除して入れ直さず、既存の行(ID・種類・登録者)を保ったまま保存内容に合わせる
    // (保存のたびに添付IDが変わり、取引先へ送ったダウンロードリンクが無効になっていた)
    let keptR2Paths: Array<string | null> = [];
    if (body.attachments && Array.isArray(body.attachments)) {
      ({ keptR2Paths } = await syncAttachments({
        existing: existingAttachments,
        incoming: body.attachments,
        formData,
        bucket: c.env.QUATES_BUCKET,
        keyPrefix: `quotes/${id}`,
        operatorId: opId,
        hasFileType: true,
        update: (attachmentId, data) => tx.repo.updateQuoteAttachment(attachmentId, data),
        insert: (data) => tx.repo.insertQuoteAttachment({ ...data, quoteId: id }),
        deleteByIds: (attachmentIds) => tx.repo.deleteQuoteAttachmentsByIds(attachmentIds),
      }));
    }
    await tx.repo.insertHistoryLog({
      id: crypto.randomUUID(),
      quoteId: id,
      version: 1,
      action: "UPDATE",
      snapshotData: JSON.stringify({
        header: {
          ...oldSnapshot,
          quoteDate: oldSnapshot?.quoteDate
            ? new Date(oldSnapshot.quoteDate).toISOString()
            : null,
          validUntil: oldSnapshot?.validUntil
            ? new Date(oldSnapshot.validUntil).toISOString()
            : null,
        },
        items: body.items,
      }),
      changedById: opId,
      changedAt: new Date(),
      comment: body.historyComment || "画面編集による更新",
    });
    await tx.commit();

    if (body.attachments && Array.isArray(body.attachments)) {
      await deleteOrphanedR2Attachments(
        c.env.QUATES_BUCKET,
        existingAttachments,
        keptR2Paths,
      );
    }

    c.executionCtx.waitUntil(
      logAuditEvent(c, "UPDATE_QUOTE", RESOURCE_KEY, id, oldSnapshot, {
      id,
      partnerId: body.partnerId, // customerId -> partnerId
      totalAmount: body.totalAmount,
    }),
    );

    return { success: true, message: "見積情報を更新しました" };
  }
}
