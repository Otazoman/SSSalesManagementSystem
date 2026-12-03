CREATE INDEX `idx_audit_logs_performed_at` ON `audit_logs` (`performed_at`);--> statement-breakpoint
CREATE INDEX `idx_mail_delivery_logs_performed_at` ON `mail_delivery_logs` (`performed_at`);