// BUG-161: D1 は1クエリあたりのバインド変数が100個までのため、一覧の件数が増えると
// inArray(列, ids) がその上限に当たる。IN の右辺を json_each() にすると、ID 全体を
// JSON 文字列の1個のバインド変数で渡せるため、件数に関係なく問い合わせは1回・変数は1個になる。
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

/** 列の値が ids のいずれかに一致する(ids が件数の多い一覧でも変数は1個のまま) */
export function inJsonList(column: SQLWrapper, ids: readonly string[]): SQL {
  // 重複は除く。空配列は json_each('[]') となり、何も一致しない(false)
  return sql`${column} IN (SELECT value FROM json_each(${JSON.stringify([...new Set(ids)])}))`;
}
