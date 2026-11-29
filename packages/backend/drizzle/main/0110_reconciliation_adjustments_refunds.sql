CREATE TABLE `refunds` (
	`id` text PRIMARY KEY NOT NULL,
	`direction` text NOT NULL,
	`partner_id` text NOT NULL,
	`refund_date` integer NOT NULL,
	`amount` integer NOT NULL,
	`method` text DEFAULT 'BANK_TRANSFER' NOT NULL,
	`memo` text,
	`source_type` text NOT NULL,
	`source_id` text NOT NULL,
	`approval_status` text DEFAULT 'APPROVED' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`partner_id`) REFERENCES `partners`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `journal_posting_patterns` ADD `tax_category_code` text REFERENCES tax_categories(code);--> statement-breakpoint
ALTER TABLE `payment_receipts` ADD `adjustment_amount` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `payment_receipts` ADD `adjustment_reason` text;