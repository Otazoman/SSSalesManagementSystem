ALTER TABLE `billing_headers` ADD `billing_type` text DEFAULT 'NORMAL' NOT NULL;--> statement-breakpoint
ALTER TABLE `billing_headers` ADD `sales_order_id` text REFERENCES sales_orders(id);--> statement-breakpoint
ALTER TABLE `payment_headers` ADD `payment_type` text DEFAULT 'NORMAL' NOT NULL;--> statement-breakpoint
ALTER TABLE `payment_headers` ADD `order_id` text REFERENCES orders(id);--> statement-breakpoint
-- REQ-030 手順7: 前受済・前払済は前受請求・前払の支払の消込で自動で付けるため、手で付けた印を外す(2026-11-29 ユーザー確認済み)
UPDATE `sales_orders` SET `is_prepaid` = 0, `prepaid_at` = NULL WHERE `is_prepaid` = 1;--> statement-breakpoint
UPDATE `orders` SET `is_paid` = 0, `paid_at` = NULL WHERE `is_paid` = 1;
