export interface AuditLogRecord {
  id: string;
  userId: string;
  action: string;
  tableName: string;
  screenName: string;
  recordId: string;
  oldValues: string | null;
  newValues: string | null;
  performedAt: string;
  // リクエストの情報(古い行・リクエストが無い処理では null)
  ipAddress?: string | null;
  userAgent?: string | null;
  requestMethod?: string | null;
  requestPath?: string | null;
}

export interface ResourceOption {
  key: string;
  label: string;
}
