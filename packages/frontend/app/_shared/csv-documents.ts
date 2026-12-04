/**
 * TSK-016: 在庫の CSV 取込(入庫・出庫・棚卸・廃棄・返品)は、画面で CSV を伝票ごとに分けて、1件ずつ順にサーバーへ送る。
 * サーバーは伝票ごとに、画面から1件登録する時と同じ処理(在庫の増減・消込状況の計算し直しなど)を行うため、
 * 1回の送信に伝票をまとめると、Cloudflare の無料プランの上限(1回の呼び出しで D1 を使えるのは50回まで)を超えてしまう。
 * サーバーは今までも伝票ごとに保存しており(途中の伝票で失敗すると、それより前の伝票は登録されたまま)、分けて送っても結果は同じ。
 */

/** CSV の本文を、レコード(引用符の中の改行は、レコードの区切りにしない)の文字列に分ける。空の行は除く */
function splitRecords(csvText: string): string[] {
  const text = csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText;
  const records: string[] = [];
  let start = 0;
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      records.push(text.slice(start, i));
      if (ch === "\r" && text[i + 1] === "\n") i++;
      start = i + 1;
    }
  }
  records.push(text.slice(start));
  return records.filter((record) => record.trim() !== "");
}

/** 1つのレコードの列の値(引用符を外し、"" を " に戻す) */
function fieldsOf(record: string): string[] {
  const fields: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < record.length; i++) {
    const ch = record[i];
    if (inQuotes) {
      if (ch === '"' && record[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      fields.push(field);
      field = "";
    } else field += ch;
  }
  fields.push(field);
  return fields;
}

/**
 * CSV を伝票ごとの CSV(1行目の見出し + その伝票の行)に分ける。分け方はサーバーの取込と同じ:
 * - keyColumn を指定した時(入庫・出庫の headerId): 同じ値の行を1件にまとめる(最初に出てきた順)。値が空の行は、その行だけで1件。
 *   見出しにその列が無い時は、全ての行で1件
 * - keyColumn が null の時(棚卸・廃棄・返品): 1行で1件
 */
export function splitCsvIntoDocuments(csvText: string, keyColumn: string | null): string[] {
  const [header, ...rows] = splitRecords(csvText);
  if (header === undefined || rows.length === 0) return [];
  const keyIndex = keyColumn === null ? -1 : fieldsOf(header).map((h) => h.trim()).indexOf(keyColumn);
  if (keyColumn !== null && keyIndex === -1) return [[header, ...rows].join("\n")];

  const groups = new Map<string, string[]>();
  rows.forEach((row, index) => {
    const key = keyIndex === -1 ? `__row${index}` : fieldsOf(row)[keyIndex] || `__row${index}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  });
  return [...groups.values()].map((group) => [header, ...group].join("\n"));
}

/**
 * 伝票ごとに分けた CSV を、1件ずつ順に send で送る。全て成功したら登録した件数を返す。
 * 途中で失敗したら、そこで止めて、何件目で止まったか・それより前の件数は登録済みであることを付けたエラーにする
 */
export async function importCsvByDocument(
  csvText: string,
  keyColumn: string | null,
  send: (documentCsv: string) => Promise<unknown>,
): Promise<number> {
  const documents = splitCsvIntoDocuments(csvText, keyColumn);
  if (documents.length === 0) throw new Error("CSVにデータ行が含まれていません");
  for (const [index, documentCsv] of documents.entries()) {
    try {
      await send(documentCsv);
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : "CSVインポートに失敗しました";
      if (index === 0) throw new Error(reason);
      throw new Error(
        `${documents.length}件のうち${index + 1}件目で止まりました(1〜${index}件目の${index}件は登録済みです): ${reason}`,
      );
    }
  }
  return documents.length;
}

/**
 * 伝票ごとの取込結果(サーバーの成功メッセージ)を、画面に出す1つのメッセージにまとめる。
 * - 1件の時: サーバーのメッセージをそのまま使う
 * - 承認申請中の件数(メッセージ中の「N件を承認申請中」の合計)が全件の時: 承認申請中である旨
 * - 一部だけ承認申請中の時: 承認申請中と、承認なしで反映した件数を分けて伝える
 * - 承認申請中が無い時: 従来どおり、件数の後に最後のサーバーメッセージを付ける
 */
export function summarizeInventoryImportMessages(count: number, messages: string[]): string {
  const lastMessage = messages[messages.length - 1] ?? "";
  if (count === 1 && lastMessage) return lastMessage;
  const pending = messages.reduce((sum, message) => {
    const match = /(\d+)件を承認申請中/.exec(message);
    return sum + (match ? Number(match[1]) : 0);
  }, 0);
  const applied = count - pending;
  if (pending > 0 && applied === 0) {
    return `${count}件の伝票を承認申請中で取り込みました。承認されると反映されます。`;
  }
  if (pending > 0 && applied > 0) {
    return `${count}件の伝票を取り込みました。${pending}件は承認申請中、${applied}件は承認なしで反映しました。`;
  }
  return `${count} 件の伝票を処理しました。${lastMessage}`;
}
