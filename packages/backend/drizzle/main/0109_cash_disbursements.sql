CREATE TABLE `cash_disbursements` (
	`id` text PRIMARY KEY NOT NULL,
	`partner_id` text NOT NULL,
	`disbursement_date` integer NOT NULL,
	`amount` integer NOT NULL,
	`method` text DEFAULT 'BANK_TRANSFER' NOT NULL,
	`memo` text,
	`status` text DEFAULT 'UNLINKED' NOT NULL,
	`payment_header_id` text,
	`linked_at` integer,
	`approval_status` text DEFAULT 'APPROVED' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`partner_id`) REFERENCES `partners`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_header_id`) REFERENCES `payment_headers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `payment_disbursements` ADD `cash_disbursement_id` text REFERENCES cash_disbursements(id);