ALTER TABLE `orders` ADD `transaction_type` text DEFAULT 'NORMAL' NOT NULL;--> statement-breakpoint
ALTER TABLE `sales_orders` ADD `transaction_type` text DEFAULT 'NORMAL' NOT NULL;